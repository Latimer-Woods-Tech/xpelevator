/**
 * POST /api/billing/connect/onboard — create (or reuse) a Stripe Connect
 * Express account for an operator organization and return an onboarding link.
 */
import { NextResponse } from 'next/server';
import { requireAuth, AuthError } from '@/lib/auth-api';
import { getOrgGovernanceTarget } from '@/lib/org-guard';
import { canAccessOrg } from '@/lib/org-hierarchy';
import { getRuntimeEnv } from '@/lib/runtime-env';
import { sql } from '@/lib/db';
import {
  createConnectExpressAccount,
  createConnectAccountLink,
} from '@/lib/stripe-connect';
import { recordAudit } from '@/lib/audit';
import { errorFields, log, requestIdFrom } from '@/lib/log';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function POST(request: Request) {
  try {
    const { session } = await requireAuth(request, 'ADMIN');

    let body: { orgId?: unknown } = {};
    const rawText = await request.text();
    if (rawText.trim().length > 0) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
      }
      body = parsed as { orgId?: unknown };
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
        { error: 'Stripe Connect is not configured (STRIPE_SECRET_KEY missing)' },
        { status: 503 }
      );
    }

    const rows = await sql`
      SELECT stripe_connect_account_id as "stripeConnectAccountId"
      FROM organizations
      WHERE id = ${orgId}
    `;
    let accountId: string | null = rows[0]?.stripeConnectAccountId ?? null;

    if (!accountId) {
      const account = await createConnectExpressAccount(stripeSecretKey, {
        orgId,
        email: session.user.email ?? undefined,
      });
      // Atomic conditional claim so concurrent onboard requests never overwrite.
      const claimed = await sql`
        UPDATE organizations
        SET stripe_connect_account_id = ${account.id}
        WHERE id = ${orgId} AND stripe_connect_account_id IS NULL
        RETURNING stripe_connect_account_id as "stripeConnectAccountId"
      `;
      if (claimed.length > 0 && claimed[0].stripeConnectAccountId) {
        accountId = String(claimed[0].stripeConnectAccountId);
      } else {
        const winner = await sql`
          SELECT stripe_connect_account_id as "stripeConnectAccountId"
          FROM organizations
          WHERE id = ${orgId}
          LIMIT 1
        `;
        accountId = String(winner[0]?.stripeConnectAccountId ?? account.id);
      }
    }

    const origin = new URL(request.url).origin;
    const link = await createConnectAccountLink(stripeSecretKey, {
      accountId,
      refreshUrl: `${origin}/operator?connect=refresh`,
      returnUrl: `${origin}/operator?connect=complete`,
    });

    await recordAudit({
      action: 'billing.connect_onboarded',
      actorUserId: session.user.dbUserId,
      actorEmail: session.user.email,
      orgId,
      targetType: 'organization',
      targetId: orgId,
      metadata: { accountId },
    });

    return NextResponse.json(
      { accountId, onboardingUrl: link.url },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const requestId = requestIdFrom(request.headers);
    log('error', 'billing.connect_onboard_failed', { requestId, ...errorFields(error) });
    return NextResponse.json(
      { error: 'Failed to create Stripe Connect onboarding link' },
      { status: 500 }
    );
  }
}
