/**
 * POST /api/billing/webhook — Stripe webhook receiver.
 *
 * Verifies the `Stripe-Signature` header via Web Crypto HMAC-SHA256,
 * verifies `payment_status`, and executes the `webhook_events` idempotency
 * claim + `organizations.plan` mutation in a SINGLE atomic Postgres CTE
 * (implicit transaction — zero concurrent race and zero stuck claims on crash
 * or transient DB failure). On `customer.subscription.deleted`, verifies via
 * Stripe API that no replacement active subscription exists (throwing on
 * transient Stripe errors so Stripe retries, and failing closed if customer
 * or STRIPE_SECRET_KEY is missing).
 */
import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { getRuntimeEnv } from '@/lib/runtime-env';
import { getSeatTier } from '@/lib/plans';
import { planForTierId, verifyStripeWebhookSignature } from '@/lib/stripe';
import { errorFields, log, requestIdFrom } from '@/lib/log';
import { dispatchEvent } from '@/lib/posthog';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const STRIPE_API_BASE = 'https://api.stripe.com/v1';

interface StripeWebhookEvent {
  id?: string;
  type?: string;
  data?: {
    object?: {
      id?: string;
      customer?: string | null;
      client_reference_id?: string | null;
      payment_status?: string | null;
      metadata?: Record<string, string | undefined>;
    };
  };
}

/**
 * Verify via Stripe API whether the customer has another active subscription.
 * - Missing `stripeSecretKey` or `customerId` -> fails CLOSED (returns `true`,
 *   skipping downgrade so a valid paid org is never revoked blindly).
 * - Transient network or non-OK Stripe API error -> throws so the webhook
 *   returns 500 without claiming `webhook_events` and Stripe retries cleanly.
 */
async function hasOtherActiveSubscription(
  stripeSecretKey: string | undefined,
  customerId: string | null | undefined,
  deletedSubId: string | undefined
): Promise<boolean> {
  if (!stripeSecretKey || !customerId) {
    return true;
  }
  const url = `${STRIPE_API_BASE}/subscriptions?customer=${encodeURIComponent(customerId)}&status=active&limit=5`;
  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${stripeSecretKey}` },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`Stripe subscription lookup failed with HTTP ${res.status}`);
  }
  const body = (await res.json()) as { data?: Array<{ id?: string }> };
  const others = (body.data ?? []).filter((s) => s.id && s.id !== deletedSubId);
  return others.length > 0;
}

export async function POST(request: Request) {
  try {
    const webhookSecret = getRuntimeEnv('STRIPE_WEBHOOK_SECRET');
    if (!webhookSecret) {
      return NextResponse.json(
        { error: 'Stripe webhook secret is not configured' },
        { status: 503 }
      );
    }

    const rawBody = await request.text();
    const sigHeader = request.headers.get('stripe-signature');
    const valid = await verifyStripeWebhookSignature(rawBody, sigHeader, webhookSecret);
    if (!valid) {
      return NextResponse.json({ error: 'Invalid Stripe webhook signature' }, { status: 401 });
    }

    let event: StripeWebhookEvent;
    try {
      event = JSON.parse(rawBody) as StripeWebhookEvent;
    } catch {
      return NextResponse.json({ error: 'Invalid Stripe webhook payload' }, { status: 400 });
    }

    if (!event.id || !event.type) {
      return NextResponse.json({ error: 'Missing Stripe event id or type' }, { status: 400 });
    }

    const eventKey = `stripe:${event.id}`;

    if (
      event.type === 'checkout.session.completed' ||
      event.type === 'checkout.session.async_payment_succeeded'
    ) {
      const obj = event.data?.object;
      const paymentStatus = obj?.payment_status ?? null;
      if (
        event.type === 'checkout.session.completed' &&
        paymentStatus !== 'paid' &&
        paymentStatus !== 'no_payment_required'
      ) {
        log('warn', 'billing.webhook_unpaid_checkout', {
          eventId: event.id,
          paymentStatus,
        });
        return NextResponse.json({ received: true, ignored: 'unpaid' }, { status: 200 });
      }

      const orgId = obj?.metadata?.orgId ?? obj?.client_reference_id ?? null;
      const tierId = obj?.metadata?.tierId ?? null;

      if (!orgId || !tierId || !getSeatTier(tierId)) {
        log('warn', 'billing.webhook_missing_metadata', {
          eventId: event.id,
          orgId,
          tierId,
        });
        return NextResponse.json({ received: true, ignored: 'missing_metadata' }, { status: 200 });
      }

      const nextPlan = planForTierId(tierId);
      const metadataJson = JSON.stringify({
        provider: 'stripe',
        eventId: event.id,
        tierId,
        plan: nextPlan,
        paymentStatus,
        seats: obj?.metadata?.seats ?? null,
      });

      // Single atomic CTE: claims `webhook_events`, updates `organizations.plan`
      // monotonically with explicit `"OrgPlan"` casts, and appends `audit_log`
      // in one implicit Postgres transaction. On any DB failure all three roll
      // back together so Stripe's retry recovers cleanly with zero lost audit rows.
      const updated = await sql`
        WITH claimed AS (
          INSERT INTO webhook_events (event_id, seen_at)
          VALUES (${eventKey}, NOW())
          ON CONFLICT (event_id) DO NOTHING
          RETURNING event_id
        ),
        updated AS (
          UPDATE organizations
          SET plan = CASE
            WHEN plan = 'ENTERPRISE'::"OrgPlan" THEN 'ENTERPRISE'::"OrgPlan"
            WHEN plan = 'PRO'::"OrgPlan" AND ${nextPlan}::"OrgPlan" = 'FREE'::"OrgPlan" THEN 'PRO'::"OrgPlan"
            ELSE ${nextPlan}::"OrgPlan"
          END
          WHERE id = ${orgId} AND EXISTS (SELECT 1 FROM claimed)
          RETURNING id
        ),
        audited AS (
          INSERT INTO audit_log (
            id, action, actor_user_id, actor_email, org_id,
            target_type, target_id, metadata, created_at
          )
          SELECT
            gen_random_uuid()::text,
            'billing.plan_updated',
            NULL,
            NULL,
            id,
            'organization',
            id,
            ${metadataJson}::jsonb,
            NOW()
          FROM updated
          RETURNING id
        )
        SELECT id FROM updated
      `;

      if (updated.length === 0) {
        return NextResponse.json({ received: true, duplicate: true }, { status: 200 });
      }

      dispatchEvent('paid_seat_activated', `org:${orgId}`, {
        orgId,
        tierId,
        plan: nextPlan,
        seats: obj?.metadata?.seats ?? null,
      });

      return NextResponse.json({ received: true }, { status: 200 });
    }

    if (event.type === 'customer.subscription.deleted') {
      const obj = event.data?.object;
      const orgId = obj?.metadata?.orgId ?? null;
      const tierId = obj?.metadata?.tierId ?? null;

      if (!orgId || !tierId || !getSeatTier(tierId)) {
        return NextResponse.json({ received: true, ignored: 'missing_metadata' }, { status: 200 });
      }

      const stripeSecretKey = getRuntimeEnv('STRIPE_SECRET_KEY');
      const stillActive = await hasOtherActiveSubscription(
        stripeSecretKey,
        obj?.customer,
        obj?.id
      );
      if (stillActive) {
        log('info', 'billing.subscription_deleted_superseded', {
          eventId: event.id,
          orgId,
          tierId,
        });
        return NextResponse.json({ received: true, ignored: 'active_or_unverified' }, { status: 200 });
      }

      const canceledPlan = planForTierId(tierId);
      const cancelMetaJson = JSON.stringify({
        provider: 'stripe',
        eventId: event.id,
        tierId,
        canceledPlan,
      });

      // Single atomic CTE: claims event, downgrades ONLY if org still holds the
      // canceled subscription's plan tier, and writes `audit_log` atomically.
      await sql`
        WITH claimed AS (
          INSERT INTO webhook_events (event_id, seen_at)
          VALUES (${eventKey}, NOW())
          ON CONFLICT (event_id) DO NOTHING
          RETURNING event_id
        ),
        updated AS (
          UPDATE organizations
          SET plan = 'FREE'::"OrgPlan"
          WHERE id = ${orgId}
            AND plan = ${canceledPlan}::"OrgPlan"
            AND EXISTS (SELECT 1 FROM claimed)
          RETURNING id
        ),
        audited AS (
          INSERT INTO audit_log (
            id, action, actor_user_id, actor_email, org_id,
            target_type, target_id, metadata, created_at
          )
          SELECT
            gen_random_uuid()::text,
            'billing.subscription_canceled',
            NULL,
            NULL,
            id,
            'organization',
            id,
            ${cancelMetaJson}::jsonb,
            NOW()
          FROM updated
          RETURNING id
        )
        SELECT id FROM updated
      `;

      return NextResponse.json({ received: true }, { status: 200 });
    }

    return NextResponse.json({ received: true }, { status: 200 });
  } catch (error) {
    const requestId = requestIdFrom(request.headers);
    log('error', 'billing.webhook_failed', { requestId, ...errorFields(error) });
    return NextResponse.json({ error: 'Failed to process Stripe webhook' }, { status: 500 });
  }
}
