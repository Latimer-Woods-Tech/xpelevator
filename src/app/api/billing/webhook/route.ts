/**
 * POST /api/billing/webhook — Stripe webhook receiver.
 *
 * Verifies the `Stripe-Signature` header via Web Crypto HMAC-SHA256,
 * deduplicates events through `webhook_events` (keyed as `stripe:<event.id>`),
 * and upgrades `organizations.plan` on `checkout.session.completed`.
 */
import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { getRuntimeEnv } from '@/lib/runtime-env';
import { withIdempotency } from '@/lib/idempotency';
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
    await withIdempotency(eventKey, async () => {
      if (event.type !== 'checkout.session.completed') {
        return;
      }

      const obj = event.data?.object;
      const orgId = obj?.metadata?.orgId ?? obj?.client_reference_id ?? null;
      const tierId = obj?.metadata?.tierId ?? null;

      if (!orgId || !tierId || !getSeatTier(tierId)) {
        log('warn', 'billing.webhook_missing_metadata', {
          eventId: event.id,
          orgId,
          tierId,
        });
        return;
      }

      const nextPlan = planForTierId(tierId);
      await sql`
        UPDATE organizations
        SET plan = ${nextPlan}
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
          seats: obj?.metadata?.seats ?? null,
        },
      });
    });

    return NextResponse.json({ received: true }, { status: 200 });
  } catch (error) {
    const requestId = requestIdFrom(request.headers);
    log('error', 'billing.webhook_failed', { requestId, ...errorFields(error) });
    return NextResponse.json({ error: 'Failed to process Stripe webhook' }, { status: 500 });
  }
}
