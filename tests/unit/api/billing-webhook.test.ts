import { describe, it, expect, vi, beforeEach } from 'vitest';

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

describe('POST /api/billing/webhook (Law 7 money hardening)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getRuntimeEnvMock.mockImplementation((k: string) =>
      k === 'STRIPE_WEBHOOK_SECRET' ? SECRET : undefined
    );
    sqlMock.mockResolvedValue([]);
    recordAuditMock.mockResolvedValue(undefined);
  });

  it('rejects invalid signature with 401', async () => {
    const body = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' });
    const res = await POST(makeReq(body, 't=12345,v1=deadbeef'));
    expect(res.status).toBe(401);
    expect(sqlMock).not.toHaveBeenCalled();
  });

  it('ignores unpaid checkout.session.completed without upgrading plan', async () => {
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
    // Only the initial SELECT check should run — no UPDATE organizations, no INSERT webhook_events.
    expect(sqlMock).toHaveBeenCalledTimes(1);
    expect(recordAuditMock).not.toHaveBeenCalled();
  });

  it('upgrades plan monotonically and writes webhook_events AFTER update succeeds', async () => {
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
    // 1: SELECT webhook_events, 2: UPDATE organizations, 3: INSERT webhook_events
    expect(sqlMock).toHaveBeenCalledTimes(3);
    const updateQuery = (sqlMock.mock.calls[1][0] as TemplateStringsArray).join(' ');
    expect(updateQuery).toContain('::"OrgPlan"');
    expect(updateQuery).toContain("WHEN plan = 'ENTERPRISE'::\"OrgPlan\" THEN 'ENTERPRISE'::\"OrgPlan\"");
    const insertQuery = (sqlMock.mock.calls[2][0] as TemplateStringsArray).join(' ');
    expect(insertQuery).toContain('INSERT INTO webhook_events');
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'billing.plan_updated', orgId: 'org-1' })
    );
  });

  it('returns 500 without recording webhook_events if UPDATE throws (retry-safe)', async () => {
    sqlMock
      .mockResolvedValueOnce([]) // SELECT webhook_events -> not seen
      .mockRejectedValueOnce(new Error('transient db blip')); // UPDATE organizations throws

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
    // Never reached INSERT INTO webhook_events, so Stripe retry will recover!
    expect(sqlMock).toHaveBeenCalledTimes(2);
  });

  it('downgrades to FREE and audits on customer.subscription.deleted', async () => {
    const body = JSON.stringify({
      id: 'evt_cancel',
      type: 'customer.subscription.deleted',
      data: { object: { metadata: { orgId: 'org-9' } } },
    });
    const sig = await signStripeBody(body, SECRET);
    const res = await POST(makeReq(body, sig));
    expect(res.status).toBe(200);
    expect(sqlMock).toHaveBeenCalledTimes(3);
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'billing.subscription_canceled', orgId: 'org-9' })
    );
  });
});
