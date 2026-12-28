import { describe, it, expect, vi, beforeEach } from 'vitest';

const requireAuthMock = vi.fn();
vi.mock('@/lib/auth-api', () => {
  class AuthError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
      this.name = 'AuthError';
    }
  }
  return {
    AuthError,
    requireAuth: (...args: unknown[]) => requireAuthMock(...args),
  };
});

const getOrgGovernanceTargetMock = vi.fn();
vi.mock('@/lib/org-guard', () => ({
  getOrgGovernanceTarget: (...args: unknown[]) => getOrgGovernanceTargetMock(...args),
}));

const getRuntimeEnvMock = vi.fn();
vi.mock('@/lib/runtime-env', () => ({
  getRuntimeEnv: (...args: unknown[]) => getRuntimeEnvMock(...args),
}));

const sqlMock = vi.fn();
vi.mock('@/lib/db', () => ({
  sql: (...args: unknown[]) => sqlMock(...args),
}));

const createConnectExpressAccountMock = vi.fn();
const createConnectAccountLinkMock = vi.fn();
const createResellerCheckoutSessionMock = vi.fn();
vi.mock('@/lib/stripe-connect', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/stripe-connect')>();
  return {
    ...actual,
    createConnectExpressAccount: (...args: unknown[]) =>
      createConnectExpressAccountMock(...args),
    createConnectAccountLink: (...args: unknown[]) => createConnectAccountLinkMock(...args),
    createResellerCheckoutSession: (...args: unknown[]) =>
      createResellerCheckoutSessionMock(...args),
  };
});

const recordAuditMock = vi.fn();
vi.mock('@/lib/audit', () => ({
  recordAudit: (...args: unknown[]) => recordAuditMock(...args),
}));

import { POST as onboardPost } from '@/app/api/billing/connect/onboard/route';
import { POST as checkoutPost } from '@/app/api/billing/connect/checkout/route';
import { AuthError } from '@/lib/auth-api';

function postReq(path: string, body?: unknown): Request {
  return new Request(`https://app.xpelevator.com${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function asAdmin(orgId: string | null = 'org-op-1') {
  requireAuthMock.mockResolvedValue({
    session: {
      user: {
        id: 'u1',
        dbUserId: 'db-u1',
        email: 'admin@operator.com',
        role: 'ADMIN',
        orgId,
      },
    },
  });
}

beforeEach(() => {
  requireAuthMock.mockReset();
  getOrgGovernanceTargetMock.mockReset();
  getRuntimeEnvMock.mockReset();
  sqlMock.mockReset();
  createConnectExpressAccountMock.mockReset();
  createConnectAccountLinkMock.mockReset();
  createResellerCheckoutSessionMock.mockReset();
  recordAuditMock.mockReset();
});

describe('POST /api/billing/connect/onboard', () => {
  it('returns 401 when unauthenticated', async () => {
    requireAuthMock.mockRejectedValue(new AuthError('Authentication required', 401));
    const res = await onboardPost(postReq('/api/billing/connect/onboard', {}));
    expect(res.status).toBe(401);
  });

  it('returns 403 on cross-tenant orgId', async () => {
    asAdmin('org-op-1');
    getOrgGovernanceTargetMock.mockResolvedValue({ id: 'org-other', parentOrgId: null });

    const res = await onboardPost(postReq('/api/billing/connect/onboard', { orgId: 'org-other' }));
    expect(res.status).toBe(403);
  });

  it('returns 503 when STRIPE_SECRET_KEY is missing', async () => {
    asAdmin('org-op-1');
    getOrgGovernanceTargetMock.mockResolvedValue({ id: 'org-op-1', parentOrgId: null });
    getRuntimeEnvMock.mockReturnValue(undefined);

    const res = await onboardPost(postReq('/api/billing/connect/onboard', {}));
    expect(res.status).toBe(503);
  });

  it('creates Express account, persists it, generates onboarding link, records audit, and sets Cache-Control: no-store', async () => {
    asAdmin('org-op-1');
    getOrgGovernanceTargetMock.mockResolvedValue({ id: 'org-op-1', parentOrgId: null });
    getRuntimeEnvMock.mockImplementation((key: string) =>
      key === 'STRIPE_SECRET_KEY' ? 'sk_test_connect' : undefined
    );
    sqlMock
      .mockResolvedValueOnce([{ stripeConnectAccountId: null }]) // SELECT
      .mockResolvedValueOnce([{ stripeConnectAccountId: 'acct_new_1' }]); // atomic UPDATE RETURNING
    createConnectExpressAccountMock.mockResolvedValue({ id: 'acct_new_1' });
    createConnectAccountLinkMock.mockResolvedValue({
      url: 'https://connect.stripe.com/setup/e/acct_new_1',
    });

    const res = await onboardPost(postReq('/api/billing/connect/onboard', {}));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({
      accountId: 'acct_new_1',
      onboardingUrl: 'https://connect.stripe.com/setup/e/acct_new_1',
    });

    expect(createConnectExpressAccountMock).toHaveBeenCalledWith('sk_test_connect', {
      orgId: 'org-op-1',
      email: 'admin@operator.com',
    });
    expect(createConnectAccountLinkMock).toHaveBeenCalledWith('sk_test_connect', {
      accountId: 'acct_new_1',
      refreshUrl: 'https://app.xpelevator.com/operator?connect=refresh',
      returnUrl: 'https://app.xpelevator.com/operator?connect=complete',
    });
    expect(sqlMock).toHaveBeenCalledTimes(2);
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'billing.connect_onboarded',
        orgId: 'org-op-1',
        targetId: 'org-op-1',
      })
    );
  });

  it('reuses existing stripe_connect_account_id without creating a duplicate Express account', async () => {
    asAdmin('org-op-1');
    getOrgGovernanceTargetMock.mockResolvedValue({ id: 'org-op-1', parentOrgId: null });
    getRuntimeEnvMock.mockImplementation((key: string) =>
      key === 'STRIPE_SECRET_KEY' ? 'sk_test_connect' : undefined
    );
    sqlMock.mockResolvedValueOnce([{ stripeConnectAccountId: 'acct_existing_9' }]);
    createConnectAccountLinkMock.mockResolvedValue({
      url: 'https://connect.stripe.com/setup/e/acct_existing_9',
    });

    const res = await onboardPost(postReq('/api/billing/connect/onboard', {}));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      accountId: 'acct_existing_9',
      onboardingUrl: 'https://connect.stripe.com/setup/e/acct_existing_9',
    });
    expect(createConnectExpressAccountMock).not.toHaveBeenCalled();
    expect(sqlMock).toHaveBeenCalledTimes(1);
  });
});

describe('POST /api/billing/connect/checkout', () => {
  it('returns 401 when unauthenticated', async () => {
    requireAuthMock.mockRejectedValue(new AuthError('Authentication required', 401));
    const res = await checkoutPost(
      postReq('/api/billing/connect/checkout', {
        clientOrgId: 'org-client-1',
        tierId: 'voice',
        seats: 5,
        retailCents: 3000,
      })
    );
    expect(res.status).toBe(401);
  });

  it('returns 400 for null or non-object JSON body', async () => {
    asAdmin('org-op-1');
    const nullRes = await checkoutPost(postReq('/api/billing/connect/checkout', null));
    expect(nullRes.status).toBe(400);

    const arrRes = await checkoutPost(postReq('/api/billing/connect/checkout', []));
    expect(arrRes.status).toBe(400);
  });

  it('returns 403 on cross-tenant operatorOrgId or clientOrgId', async () => {
    asAdmin('org-op-1');

    // Cross-tenant operator
    getOrgGovernanceTargetMock.mockResolvedValueOnce({ id: 'org-other-op', parentOrgId: null });
    const badOp = await checkoutPost(
      postReq('/api/billing/connect/checkout', {
        operatorOrgId: 'org-other-op',
        clientOrgId: 'org-client-1',
        tierId: 'voice',
        seats: 5,
        retailCents: 3000,
      })
    );
    expect(badOp.status).toBe(403);

    // Valid operator, cross-tenant client
    getOrgGovernanceTargetMock
      .mockResolvedValueOnce({ id: 'org-op-1', parentOrgId: null })
      .mockResolvedValueOnce({ id: 'org-other-client', parentOrgId: 'org-other-op' });
    const badClient = await checkoutPost(
      postReq('/api/billing/connect/checkout', {
        clientOrgId: 'org-other-client',
        tierId: 'voice',
        seats: 5,
        retailCents: 3000,
      })
    );
    expect(badClient.status).toBe(403);
  });

  it('returns 400 when retailCents is below the minimum margin floor', async () => {
    asAdmin('org-op-1');
    getOrgGovernanceTargetMock
      .mockResolvedValueOnce({ id: 'org-op-1', parentOrgId: null })
      .mockResolvedValueOnce({ id: 'org-client-1', parentOrgId: 'org-op-1' });

    const res = await checkoutPost(
      postReq('/api/billing/connect/checkout', {
        clientOrgId: 'org-client-1',
        tierId: 'voice', // wholesale 1900, min retail 2100
        seats: 5,
        retailCents: 2050,
      })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/margin|markup|retail/i);
  });

  it('returns 503 when STRIPE_SECRET_KEY is missing', async () => {
    asAdmin('org-op-1');
    getOrgGovernanceTargetMock
      .mockResolvedValueOnce({ id: 'org-op-1', parentOrgId: null })
      .mockResolvedValueOnce({ id: 'org-client-1', parentOrgId: 'org-op-1' });
    getRuntimeEnvMock.mockReturnValue(undefined);

    const res = await checkoutPost(
      postReq('/api/billing/connect/checkout', {
        clientOrgId: 'org-client-1',
        tierId: 'voice',
        seats: 5,
        retailCents: 3000,
      })
    );
    expect(res.status).toBe(503);
  });

  it('returns 409 when operator has not completed Connect onboarding', async () => {
    asAdmin('org-op-1');
    getOrgGovernanceTargetMock
      .mockResolvedValueOnce({ id: 'org-op-1', parentOrgId: null })
      .mockResolvedValueOnce({ id: 'org-client-1', parentOrgId: 'org-op-1' });
    getRuntimeEnvMock.mockImplementation((key: string) =>
      key === 'STRIPE_SECRET_KEY' ? 'sk_test_connect' : undefined
    );
    sqlMock.mockResolvedValueOnce([{ stripeConnectAccountId: null }]);

    const res = await checkoutPost(
      postReq('/api/billing/connect/checkout', {
        clientOrgId: 'org-client-1',
        tierId: 'voice',
        seats: 5,
        retailCents: 3000,
      })
    );
    expect(res.status).toBe(409);
  });

  it('returns 200 with sessionId, url, split, records audit, and sets Cache-Control: no-store', async () => {
    asAdmin('org-op-1');
    getOrgGovernanceTargetMock
      .mockResolvedValueOnce({ id: 'org-op-1', parentOrgId: null })
      .mockResolvedValueOnce({ id: 'org-client-1', parentOrgId: 'org-op-1' });
    getRuntimeEnvMock.mockImplementation((key: string) =>
      key === 'STRIPE_SECRET_KEY' ? 'sk_test_connect' : undefined
    );
    sqlMock.mockResolvedValueOnce([{ stripeConnectAccountId: 'acct_op_1' }]);
    const expectedSplit = {
      totalChargeCents: 38000,
      wholesaleTotalCents: 19000,
      applicationFeePercent: 50,
      operatorGrossMarginCents: 19000,
    };
    createResellerCheckoutSessionMock.mockResolvedValue({
      id: 'cs_reseller_99',
      url: 'https://checkout.stripe.com/c/pay/cs_reseller_99',
      split: expectedSplit,
    });

    const res = await checkoutPost(
      postReq('/api/billing/connect/checkout', {
        clientOrgId: 'org-client-1',
        tierId: 'voice',
        seats: 10,
        retailCents: 3800,
      })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const json = await res.json();
    expect(json.sessionId).toBe('cs_reseller_99');
    expect(json.url).toBe('https://checkout.stripe.com/c/pay/cs_reseller_99');
    expect(json.split).toMatchObject({
      totalChargeCents: 38000,
      wholesaleTotalCents: 19000,
      applicationFeePercent: 53.72,
    });

    expect(createResellerCheckoutSessionMock).toHaveBeenCalledWith(
      'sk_test_connect',
      expect.objectContaining({
        clientOrgId: 'org-client-1',
        operatorOrgId: 'org-op-1',
        connectAccountId: 'acct_op_1',
        tierId: 'voice',
        seats: 10,
        retailCents: 3800,
      })
    );
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'billing.connect_checkout_created',
        orgId: 'org-client-1',
        targetId: 'org-client-1',
      })
    );
  });
});
