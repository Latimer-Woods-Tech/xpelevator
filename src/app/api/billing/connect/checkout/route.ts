/**
 * POST /api/billing/connect/checkout — create a Stripe Connect reseller
 * destination-charge Checkout Session for a client organization.
 */
import { NextResponse } from 'next/server';
import { requireAuth, AuthError } from '@/lib/auth-api';
import { getOrgGovernanceTarget } from '@/lib/org-guard';
import { canAccessOrg } from '@/lib/org-hierarchy';
import { getSeatTier } from '@/lib/plans';
import { getRuntimeEnv } from '@/lib/runtime-env';
import { sql } from '@/lib/db';
import {
  calculateResellerSplitCents,
  createResellerCheckoutSession,
  type ResellerSplit,
} from '@/lib/stripe-connect';
import { recordAudit } from '@/lib/audit';
import { errorFields, log, requestIdFrom } from '@/lib/log';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function POST(request: Request) {
  try {
    const { session } = await requireAuth(request, 'ADMIN');

    let parsed: unknown;
    try {
      parsed = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const body = parsed as {
      clientOrgId?: unknown;
      operatorOrgId?: unknown;
      tierId?: unknown;
      seats?: unknown;
      retailCents?: unknown;
    };

    const clientOrgId =
      typeof body.clientOrgId === 'string' ? body.clientOrgId.trim() : '';
    if (!clientOrgId) {
      return NextResponse.json({ error: 'clientOrgId is required' }, { status: 400 });
    }

    const operatorOrgId =
      typeof body.operatorOrgId === 'string' && body.operatorOrgId.trim()
        ? body.operatorOrgId.trim()
        : session.user.orgId;
    if (!operatorOrgId) {
      return NextResponse.json({ error: 'operatorOrgId is required' }, { status: 400 });
    }

    const operatorTarget = await getOrgGovernanceTarget(operatorOrgId);
    if (!operatorTarget) {
      return NextResponse.json({ error: 'Operator organization not found' }, { status: 404 });
    }
    if (!canAccessOrg(operatorTarget, session.user)) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    const clientTarget = await getOrgGovernanceTarget(clientOrgId);
    if (!clientTarget) {
      return NextResponse.json({ error: 'Client organization not found' }, { status: 404 });
    }
    if (!canAccessOrg(clientTarget, session.user)) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    // Enforce direct operator -> client hierarchy linkage (or self-checkout) so an
    // admin governing multiple branches cannot mix one branch's Connect account with
    // another branch's client organization.
    if (clientOrgId !== operatorOrgId && clientTarget.parentOrgId !== operatorOrgId) {
      return NextResponse.json(
        { error: 'Client organization does not belong to this operator' },
        { status: 403 }
      );
    }

    const tierId = typeof body.tierId === 'string' ? body.tierId.trim() : '';
    const tier = getSeatTier(tierId);
    if (!tier) {
      return NextResponse.json({ error: 'Invalid seat tier' }, { status: 400 });
    }

    const seats = body.seats;
    const retailCents = body.retailCents;
    let split: ResellerSplit;
    try {
      split = calculateResellerSplitCents(
        tier.wholesaleCents,
        retailCents as number,
        seats as number
      );
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Invalid pricing parameters' },
        { status: 400 }
      );
    }

    const stripeSecretKey = getRuntimeEnv('STRIPE_SECRET_KEY');
    if (!stripeSecretKey) {
      return NextResponse.json(
        { error: 'Stripe Connect checkout is not configured (STRIPE_SECRET_KEY missing)' },
        { status: 503 }
      );
    }

    const rows = await sql`
      SELECT stripe_connect_account_id as "stripeConnectAccountId"
      FROM organizations
      WHERE id = ${operatorOrgId}
    `;
    const connectAccountId: string | null = rows[0]?.stripeConnectAccountId ?? null;
    if (!connectAccountId) {
      return NextResponse.json(
        { error: 'Operator has not completed Stripe Connect onboarding' },
        { status: 409 }
      );
    }

    const origin = new URL(request.url).origin;
    const checkout = await createResellerCheckoutSession(stripeSecretKey, {
      clientOrgId,
      operatorOrgId,
      connectAccountId,
      tierId: tier.id,
      seats: seats as number,
      retailCents: retailCents as number,
      successUrl: `${origin}/operator?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${origin}/operator?checkout=cancelled`,
      customerEmail: session.user.email ?? undefined,
    });

    await recordAudit({
      action: 'billing.connect_checkout_created',
      actorUserId: session.user.dbUserId,
      actorEmail: session.user.email,
      orgId: clientOrgId,
      targetType: 'organization',
      targetId: clientOrgId,
      metadata: {
        operatorOrgId,
        tierId: tier.id,
        seats,
        retailCents,
        sessionId: checkout.id,
        applicationFeePercent: split.applicationFeePercent,
      },
    });

    return NextResponse.json(
      { sessionId: checkout.id, url: checkout.url, split },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const requestId = requestIdFrom(request.headers);
    log('error', 'billing.connect_checkout_failed', { requestId, ...errorFields(error) });
    return NextResponse.json(
      { error: 'Failed to create reseller checkout session' },
      { status: 500 }
    );
  }
}
