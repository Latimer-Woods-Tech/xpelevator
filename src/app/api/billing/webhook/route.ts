/**
 * POST /api/billing/webhook — Stripe webhook receiver.
 *
 * Verifies the `Stripe-Signature` header via Web Crypto HMAC-SHA256,
 * claims `stripe:<event.id>` atomically in `webhook_events` (releasing the
 * claim on error so transient DB failures remain retry-safe for Stripe),
 * verifies `payment_status`, upgrades `organizations.plan` monotonically with
 * explicit `"OrgPlan"` enum casts, and safely downgrades on
 * `customer.subscription.deleted` only when the canceled tier matches the
 * org's current plan and no active replacement subscription exists.
 */
import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { getRuntimeEnv } from '@/lib/runtime-env';
import { getSeatTier } from '@/lib/plans';
import { planForTierId, verifyStripeWebhookSignature } from '@/lib/stripe';
import { recordAudit } from '@/lib/audit';
import { errorFields, log, requestIdFrom } from '@/lib/log';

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
 * When STRIPE_SECRET_KEY and a Stripe customer id are available, check whether
 * the customer still has another active subscription before revoking a paid plan.
 * Returns `true` if another active subscription exists (or cannot be ruled out).
 */
async function hasOtherActiveSubscription(
  stripeSecretKey: string | undefined,
  customerId: string | null | undefined,
  deletedSubId: string | undefined
): Promise<boolean> {
  if (!stripeSecretKey || !customerId) return false;
  try {
    const url = `${STRIPE_API_BASE}/subscriptions?customer=${encodeURIComponent(customerId)}&status=active&limit=5`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${stripeSecretKey}` },
    });
    if (!res.ok) return true; // Fail safe: do not revoke paid entitlement on transient Stripe API error
    const body = (await res.json()) as { data?: Array<{ id?: string }> };
    const others = (body.data ?? []).filter((s) => s.id && s.id !== deletedSubId);
    return others.length > 0;
  } catch {
    return true; // Fail safe on network blip
  }
}

export async function POST(request: Request) {
  let claimedEventKey: string | null = null;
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

    // Atomic concurrency-safe claim: only one concurrent delivery can proceed.
    // Released in the catch block if side effects fail so Stripe retries recover.
    const claimed = await sql`
      INSERT INTO webhook_events (event_id, seen_at)
      VALUES (${eventKey}, NOW())
      ON CONFLICT (event_id) DO NOTHING
      RETURNING event_id
    `;
    if (claimed.length === 0) {
      return NextResponse.json({ received: true, duplicate: true }, { status: 200 });
    }
    claimedEventKey = eventKey;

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

      // Monotonic upgrade with explicit Postgres "OrgPlan" enum casts on every
      // CASE branch so Postgres never resolves the expression to `text`.
      await sql`
        UPDATE organizations
        SET plan = CASE
          WHEN plan = 'ENTERPRISE'::"OrgPlan" THEN 'ENTERPRISE'::"OrgPlan"
          WHEN plan = 'PRO'::"OrgPlan" AND ${nextPlan}::"OrgPlan" = 'FREE'::"OrgPlan" THEN 'PRO'::"OrgPlan"
          ELSE ${nextPlan}::"OrgPlan"
        END
        WHERE id = ${orgId}
      `;

      await recordAudit({
        action: 'billing.plan_updated',
        orgId,
        targetType: 'organization',
        targetId: orgId,
        metadata: {
          provider: 'stripe',
          eventId: event.id,
          tierId,
          plan: nextPlan,
          paymentStatus,
          seats: obj?.metadata?.seats ?? null,
        },
      });
    } else if (event.type === 'customer.subscription.deleted') {
      const obj = event.data?.object;
      const orgId = obj?.metadata?.orgId ?? null;
      const tierId = obj?.metadata?.tierId ?? null;

      if (orgId && tierId && getSeatTier(tierId)) {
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
        } else {
          // Only downgrade if the org is still on the plan matching the canceled
          // subscription's tier — prevents an older canceled sub from revoking
          // a newer higher-tier plan (e.g., old PRO sub vs active ENTERPRISE).
          const canceledPlan = planForTierId(tierId);
          await sql`
            UPDATE organizations
            SET plan = 'FREE'::"OrgPlan"
            WHERE id = ${orgId} AND plan = ${canceledPlan}::"OrgPlan"
          `;
          await recordAudit({
            action: 'billing.subscription_canceled',
            orgId,
            targetType: 'organization',
            targetId: orgId,
            metadata: {
              provider: 'stripe',
              eventId: event.id,
              tierId,
              canceledPlan,
            },
          });
        }
      }
    }

    return NextResponse.json({ received: true }, { status: 200 });
  } catch (error) {
    // Release the idempotency claim on failure so Stripe retries can recover.
    if (claimedEventKey) {
      try {
        await sql`DELETE FROM webhook_events WHERE event_id = ${claimedEventKey}`;
      } catch {
        // Best-effort cleanup; original error still returns 500
      }
    }
    const requestId = requestIdFrom(request.headers);
    log('error', 'billing.webhook_failed', { requestId, ...errorFields(error) });
    return NextResponse.json({ error: 'Failed to process Stripe webhook' }, { status: 500 });
  }
}
