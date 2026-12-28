/**
 * POST /api/billing/webhook — Stripe webhook receiver.
 *
 * Verifies the `Stripe-Signature` header via Web Crypto HMAC-SHA256,
 * checks idempotency against `webhook_events` (recording `stripe:<event.id>`
 * ONLY AFTER the plan update succeeds so transient DB failures remain safely
 * retryable by Stripe), verifies `payment_status`, upgrades `organizations.plan`
 * monotonically on `checkout.session.completed`, and downgrades to `FREE` on
 * `customer.subscription.deleted`.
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

interface StripeWebhookEvent {
  id?: string;
  type?: string;
  data?: {
    object?: {
      client_reference_id?: string | null;
      payment_status?: string | null;
      metadata?: Record<string, string | undefined>;
    };
  };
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

    // Skip already-completed events (read-only check; claim is written ONLY after
    // the mutation succeeds so a transient DB error never swallows a paid upgrade).
    const existing = await sql`
      SELECT event_id FROM webhook_events WHERE event_id = ${eventKey} LIMIT 1
    `;
    if (existing.length > 0) {
      return NextResponse.json({ received: true, duplicate: true }, { status: 200 });
    }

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
      if (orgId) {
        await sql`
          UPDATE organizations
          SET plan = 'FREE'::"OrgPlan"
          WHERE id = ${orgId}
        `;
        await recordAudit({
          action: 'billing.subscription_canceled',
          orgId,
          targetType: 'organization',
          targetId: orgId,
          metadata: {
            provider: 'stripe',
            eventId: event.id,
          },
        });
      }
    }

    // Record idempotency marker ONLY after side effects succeed.
    await sql`
      INSERT INTO webhook_events (event_id, seen_at)
      VALUES (${eventKey}, NOW())
      ON CONFLICT (event_id) DO NOTHING
    `;

    return NextResponse.json({ received: true }, { status: 200 });
  } catch (error) {
    const requestId = requestIdFrom(request.headers);
    log('error', 'billing.webhook_failed', { requestId, ...errorFields(error) });
    return NextResponse.json({ error: 'Failed to process Stripe webhook' }, { status: 500 });
  }
}
