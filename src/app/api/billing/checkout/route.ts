/**
 * POST /api/billing/checkout — create a Stripe Checkout Session for wholesale seats.
 */
import { NextResponse } from 'next/server';
import { requireAuth, AuthError } from '@/lib/auth-api';
import { getOrgGovernanceTarget } from '@/lib/org-guard';
import { canAccessOrg } from '@/lib/org-hierarchy';
import { getSeatTier } from '@/lib/plans';
import { getRuntimeEnv } from '@/lib/runtime-env';
import { createWholesaleCheckoutSession } from '@/lib/stripe';
import { recordAudit } from '@/lib/audit';
import { errorFields, log, requestIdFrom } from '@/lib/log';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function POST(request: Request) {
  try {
    const { session } = await requireAuth(request, 'ADMIN');

    let body: { tierId?: unknown; seats?: unknown; orgId?: unknown };
    try {
      body = (await request.json()) as { tierId?: unknown; seats?: unknown; orgId?: unknown };
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const tierId = typeof body.tierId === 'string' ? body.tierId.trim() : '';
    const tier = getSeatTier(tierId);
    if (!tier) {
      return NextResponse.json({ error: 'Invalid seat tier' }, { status: 400 });
    }

    const seats = body.seats;
    if (typeof seats !== 'number' || !Number.isInteger(seats) || seats < 1 || seats > 500) {
      return NextResponse.json(
        { error: 'seats must be an integer between 1 and 500' },
        { status: 400 }
      );
    }

    const orgId =
      typeof body.orgId === 'string' && body.orgId.trim()
        ? body.orgId.trim()
        : session.user.orgId;
    if (!orgId) {
      return NextResponse.json({ error: 'orgId is required' }, { status: 400 });
    }

    const target = await getOrgGovernanceTarget(orgId);
    if (!target) {
      return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
    }
    if (!canAccessOrg(target, session.user)) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    const stripeSecretKey = getRuntimeEnv('STRIPE_SECRET_KEY');
    if (!stripeSecretKey) {
      return NextResponse.json(
        { error: 'Billing checkout is not configured (STRIPE_SECRET_KEY missing)' },
        { status: 503 }
      );
    }

    const origin = new URL(request.url).origin;
    const checkout = await createWholesaleCheckoutSession(stripeSecretKey, {
      orgId,
      tierId: tier.id,
      seats,
      successUrl: `${origin}/settings/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${origin}/settings/billing?checkout=cancelled`,
      customerEmail: session.user.email ?? undefined,
    });

    await recordAudit({
      action: 'billing.checkout_created',
      actorUserId: session.user.dbUserId,
      actorEmail: session.user.email,
      orgId,
      targetType: 'organization',
      targetId: orgId,
      metadata: {
        tierId: tier.id,
        seats,
        sessionId: checkout.id,
      },
    });

    return NextResponse.json({ sessionId: checkout.id, url: checkout.url }, { status: 200 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const requestId = requestIdFrom(request.headers);
    log('error', 'billing.checkout_failed', { requestId, ...errorFields(error) });
    return NextResponse.json({ error: 'Failed to create billing checkout session' }, { status: 500 });
  }
}
