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

const createWholesaleCheckoutSessionMock = vi.fn();
vi.mock('@/lib/stripe', () => ({
  createWholesaleCheckoutSession: (...args: unknown[]) =>
    createWholesaleCheckoutSessionMock(...args),
}));

const recordAuditMock = vi.fn();
vi.mock('@/lib/audit', () => ({
  recordAudit: (...args: unknown[]) => recordAuditMock(...args),
}));

import { POST } from '@/app/api/billing/checkout/route';
import { AuthError } from '@/lib/auth-api';

function postReq(body?: unknown): Request {
  return new Request('https://app.xpelevator.com/api/billing/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function asAdmin(orgId: string | null = 'org-1') {
  requireAuthMock.mockResolvedValue({
    session: {
      user: {
        id: 'u1',
        dbUserId: 'db-u1',
        email: 'admin@acme.com',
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
  createWholesaleCheckoutSessionMock.mockReset();
  recordAuditMock.mockReset();
});

describe('POST /api/billing/checkout', () => {
  it('returns 401 when unauthenticated', async () => {
    requireAuthMock.mockRejectedValue(new AuthError('Authentication required', 401));
    const res = await POST(postReq({ tierId: 'voice', seats: 10 }));
    expect(res.status).toBe(401);
  });

  it('returns 400 for invalid tierId or seats', async () => {
    asAdmin('org-1');

    const badTier = await POST(postReq({ tierId: 'platinum', seats: 10 }));
    expect(badTier.status).toBe(400);

    const zeroSeats = await POST(postReq({ tierId: 'voice', seats: 0 }));
    expect(zeroSeats.status).toBe(400);

    const tooManySeats = await POST(postReq({ tierId: 'voice', seats: 501 }));
    expect(tooManySeats.status).toBe(400);

    const floatSeats = await POST(postReq({ tierId: 'voice', seats: 2.5 }));
    expect(floatSeats.status).toBe(400);
  });

  it('returns 503 when STRIPE_SECRET_KEY is not configured', async () => {
    asAdmin('org-1');
    getOrgGovernanceTargetMock.mockResolvedValue({ id: 'org-1', parentOrgId: null });
    getRuntimeEnvMock.mockReturnValue(undefined);

    const res = await POST(postReq({ tierId: 'voice', seats: 10 }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/STRIPE_SECRET_KEY|not configured/i);
  });

  it('returns 200 with sessionId & url and records audit on valid checkout', async () => {
    asAdmin('org-1');
    getOrgGovernanceTargetMock.mockResolvedValue({ id: 'org-1', parentOrgId: null });
    getRuntimeEnvMock.mockImplementation((key: string) =>
      key === 'STRIPE_SECRET_KEY' ? 'sk_test_999' : undefined
    );
    createWholesaleCheckoutSessionMock.mockResolvedValue({
      id: 'cs_test_123',
      url: 'https://checkout.stripe.com/c/pay/cs_test_123',
    });

    const res = await POST(postReq({ tierId: 'voice', seats: 12 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      sessionId: 'cs_test_123',
      url: 'https://checkout.stripe.com/c/pay/cs_test_123',
    });

    expect(createWholesaleCheckoutSessionMock).toHaveBeenCalledWith(
      'sk_test_999',
      expect.objectContaining({
        orgId: 'org-1',
        tierId: 'voice',
        seats: 12,
      })
    );
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'billing.checkout_created',
        orgId: 'org-1',
        targetId: 'org-1',
      })
    );
  });
});
