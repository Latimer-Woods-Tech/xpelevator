import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const sqlMock = vi.fn();
const recordAuditMock = vi.fn();
const getRuntimeEnvMock = vi.fn();

vi.mock('@/lib/db', () => ({ sql: (...args: unknown[]) => sqlMock(...args) }));
vi.mock('@/lib/audit', () => ({ recordAudit: (...args: unknown[]) => recordAuditMock(...args) }));
vi.mock('@/lib/runtime-env', () => ({
  getRuntimeEnv: (...args: unknown[]) => getRuntimeEnvMock(...args),
}));

import { POST } from '@/app/api/billing/webhook/route';

const SECRET = 'whsec_test_billing_webhook_secret';
const STRIPE_KEY = 'sk_test_webhook_check';
const originalFetch = globalThis.fetch;

async function signStripeBody(rawBody: string, secret: string, tsSec?: number): Promise<string> {
  const t = tsSec ?? Math.floor(Date.now() / 1000);
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${t}.${rawBody}`)));
  const hex = Array.from(sig)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `t=${t},v1=${hex}`;
}

function makeReq(rawBody: string, sig?: string) {
  return new Request('https://xpelevator.com/api/billing/webhook', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(sig ? { 'stripe-signature': sig } : {}),
    },
    body: rawBody,
  });
}

describe('POST /api/billing/webhook (Law 7 atomic CTE + fail-closed)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getRuntimeEnvMock.mockImplementation((k: string) => {
      if (k === 'STRIPE_WEBHOOK_SECRET') return SECRET;
      if (k === 'STRIPE_SECRET_KEY') return STRIPE_KEY;
      return undefined;
    });
    sqlMock.mockResolvedValue([{ id: 'org-1' }]);
    recordAuditMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('rejects invalid signature with 401', async () => {
    const body = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' });
    const res = await POST(makeReq(body, 't=12345,v1=deadbeef'));
    expect(res.status).toBe(401);
    expect(sqlMock).not.toHaveBeenCalled();
  });

  it('skips duplicate delivery atomically when CTE returns 0 rows', async () => {
    sqlMock.mockResolvedValueOnce([]);
    const body = JSON.stringify({
      id: 'evt_dup',
      type: 'checkout.session.completed',
      data: { object: { payment_status: 'paid', metadata: { orgId: 'org-1', tierId: 'voice' } } },
    });
    const sig = await signStripeBody(body, SECRET);
    const res = await POST(makeReq(body, sig));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, duplicate: true });
    expect(sqlMock).toHaveBeenCalledTimes(1);
    expect(recordAuditMock).not.toHaveBeenCalled();
  });

  it('ignores unpaid checkout.session.completed without touching DB', async () => {
    const body = JSON.stringify({
      id: 'evt_unpaid',
      type: 'checkout.session.completed',
      data: {
        object: {
          payment_status: 'unpaid',
          metadata: { orgId: 'org-1', tierId: 'phone', seats: '5' },
        },
      },
    });
    const sig = await signStripeBody(body, SECRET);
    const res = await POST(makeReq(body, sig));
    expect(res.status).toBe(200);
    expect(sqlMock).not.toHaveBeenCalled();
    expect(recordAuditMock).not.toHaveBeenCalled();
  });

  it('claims and upgrades monotonically in a single atomic CTE with OrgPlan casts', async () => {
    const body = JSON.stringify({
      id: 'evt_paid',
      type: 'checkout.session.completed',
      data: {
        object: {
          payment_status: 'paid',
          metadata: { orgId: 'org-1', tierId: 'voice', seats: '10' },
        },
      },
    });
    const sig = await signStripeBody(body, SECRET);
    const res = await POST(makeReq(body, sig));
    expect(res.status).toBe(200);
    expect(sqlMock).toHaveBeenCalledTimes(1);
    const cteQuery = (sqlMock.mock.calls[0][0] as TemplateStringsArray).join(' ');
    expect(cteQuery).toContain('WITH claimed AS');
    expect(cteQuery).toContain('INSERT INTO webhook_events');
    expect(cteQuery).toContain('::"OrgPlan"');
    expect(cteQuery).toContain("WHEN plan = 'ENTERPRISE'::\"OrgPlan\" THEN 'ENTERPRISE'::\"OrgPlan\"");
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'billing.plan_updated', orgId: 'org-1' })
    );
  });

  it('returns 500 on transient DB error with no separate stuck claim', async () => {
    sqlMock.mockRejectedValueOnce(new Error('transient db blip'));
    const body = JSON.stringify({
      id: 'evt_blip',
      type: 'checkout.session.completed',
      data: {
        object: {
          payment_status: 'paid',
          metadata: { orgId: 'org-1', tierId: 'phone', seats: '5' },
        },
      },
    });
    const sig = await signStripeBody(body, SECRET);
    const res = await POST(makeReq(body, sig));
    expect(res.status).toBe(500);
    expect(sqlMock).toHaveBeenCalledTimes(1);
  });

  it('fails closed on subscription.deleted when customer or STRIPE_SECRET_KEY is missing', async () => {
    const body = JSON.stringify({
      id: 'evt_cancel_nocust',
      type: 'customer.subscription.deleted',
      data: { object: { id: 'sub_old', metadata: { orgId: 'org-9', tierId: 'voice' } } },
    });
    const sig = await signStripeBody(body, SECRET);
    const res = await POST(makeReq(body, sig));
    expect(res.status).toBe(200);
    expect(sqlMock).not.toHaveBeenCalled();
    expect(recordAuditMock).not.toHaveBeenCalled();
  });

  it('returns 500 on transient Stripe lookup failure during subscription.deleted so Stripe retries', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('err', { status: 503 })) as unknown as typeof fetch;
    const body = JSON.stringify({
      id: 'evt_cancel_stripe503',
      type: 'customer.subscription.deleted',
      data: {
        object: {
          id: 'sub_old',
          customer: 'cus_123',
          metadata: { orgId: 'org-9', tierId: 'voice' },
        },
      },
    });
    const sig = await signStripeBody(body, SECRET);
    const res = await POST(makeReq(body, sig));
    expect(res.status).toBe(500);
    expect(sqlMock).not.toHaveBeenCalled();
  });

  it('downgrades atomically when Stripe confirms no other active subscription', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ data: [] }), { status: 200 })) as unknown as typeof fetch;
    const body = JSON.stringify({
      id: 'evt_cancel_ok',
      type: 'customer.subscription.deleted',
      data: {
        object: {
          id: 'sub_old',
          customer: 'cus_123',
          metadata: { orgId: 'org-9', tierId: 'voice' },
        },
      },
    });
    const sig = await signStripeBody(body, SECRET);
    const res = await POST(makeReq(body, sig));
    expect(res.status).toBe(200);
    expect(sqlMock).toHaveBeenCalledTimes(1);
    const cteQuery = (sqlMock.mock.calls[0][0] as TemplateStringsArray).join(' ');
    expect(cteQuery).toContain('WITH claimed AS');
    expect(cteQuery).toContain('AND plan =');
    expect(cteQuery).toContain('::"OrgPlan"');
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'billing.subscription_canceled', orgId: 'org-9' })
    );
  });
});
