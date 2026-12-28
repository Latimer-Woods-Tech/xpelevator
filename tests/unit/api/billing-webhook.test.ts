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
    // Default: atomic claim succeeds
    sqlMock.mockResolvedValue([{ event_id: 'stripe:evt' }]);
    recordAuditMock.mockResolvedValue(undefined);
  });

  it('rejects invalid signature with 401', async () => {
    const body = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' });
    const res = await POST(makeReq(body, 't=12345,v1=deadbeef'));
    expect(res.status).toBe(401);
    expect(sqlMock).not.toHaveBeenCalled();
  });

  it('skips duplicate delivery atomically when INSERT ... ON CONFLICT returns 0 rows', async () => {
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
    // Only the atomic claim ran — no UPDATE organizations.
    expect(sqlMock).toHaveBeenCalledTimes(1);
    expect(recordAuditMock).not.toHaveBeenCalled();
  });

  it('upgrades plan monotonically with explicit OrgPlan casts', async () => {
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
    expect(sqlMock).toHaveBeenCalledTimes(2);
    const claimQuery = (sqlMock.mock.calls[0][0] as TemplateStringsArray).join(' ');
    expect(claimQuery).toContain('INSERT INTO webhook_events');
    expect(claimQuery).toContain('RETURNING event_id');
    const updateQuery = (sqlMock.mock.calls[1][0] as TemplateStringsArray).join(' ');
    expect(updateQuery).toContain('::"OrgPlan"');
    expect(updateQuery).toContain("WHEN plan = 'ENTERPRISE'::\"OrgPlan\" THEN 'ENTERPRISE'::\"OrgPlan\"");
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'billing.plan_updated', orgId: 'org-1' })
    );
  });

  it('releases webhook_events claim and returns 500 if UPDATE throws (retry-safe)', async () => {
    sqlMock
      .mockResolvedValueOnce([{ event_id: 'stripe:evt_blip' }]) // atomic claim succeeds
      .mockRejectedValueOnce(new Error('transient db blip')) // UPDATE throws
      .mockResolvedValueOnce([]); // DELETE releases claim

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
    expect(sqlMock).toHaveBeenCalledTimes(3);
    const deleteQuery = (sqlMock.mock.calls[2][0] as TemplateStringsArray).join(' ');
    expect(deleteQuery).toContain('DELETE FROM webhook_events');
  });

  it('downgrades only matching tier on customer.subscription.deleted', async () => {
    const body = JSON.stringify({
      id: 'evt_cancel',
      type: 'customer.subscription.deleted',
      data: { object: { id: 'sub_old', metadata: { orgId: 'org-9', tierId: 'voice' } } },
    });
    const sig = await signStripeBody(body, SECRET);
    const res = await POST(makeReq(body, sig));
    expect(res.status).toBe(200);
    expect(sqlMock).toHaveBeenCalledTimes(2);
    const updateQuery = (sqlMock.mock.calls[1][0] as TemplateStringsArray).join(' ');
    expect(updateQuery).toContain('AND plan =');
    expect(updateQuery).toContain('::"OrgPlan"');
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'billing.subscription_canceled', orgId: 'org-9' })
    );
  });
});
