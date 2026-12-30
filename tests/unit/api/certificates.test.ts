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

const sqlMock = vi.fn();
vi.mock('@/lib/db', () => ({
  sql: (...args: unknown[]) => sqlMock(...args),
}));

const recordAuditMock = vi.fn();
vi.mock('@/lib/audit', () => ({
  recordAudit: (...args: unknown[]) => recordAuditMock(...args),
}));

const enforceRateLimitMock = vi.fn();
vi.mock('@/lib/rate-limit', () => ({
  enforceRateLimit: (...args: unknown[]) => enforceRateLimitMock(...args),
}));

const dispatchOrgWebhookEventMock = vi.fn();
vi.mock('@/lib/webhook-dispatch', () => ({
  dispatchOrgWebhookEvent: (...args: unknown[]) => dispatchOrgWebhookEventMock(...args),
}));

import { GET as listCertificates, POST as issueCertificate } from '@/app/api/certificates/route';
import { GET as verifyCertificate } from '@/app/api/verify/[certCode]/route';
import { AuthError } from '@/lib/auth-api';

function asUser(user: Record<string, unknown>) {
  requireAuthMock.mockResolvedValue({ session: { user } });
}

beforeEach(() => {
  requireAuthMock.mockReset();
  sqlMock.mockReset();
  recordAuditMock.mockReset();
  enforceRateLimitMock.mockReset();
  enforceRateLimitMock.mockResolvedValue(null);
  recordAuditMock.mockResolvedValue(undefined);
  dispatchOrgWebhookEventMock.mockReset();
  dispatchOrgWebhookEventMock.mockResolvedValue({ attempted: 0, delivered: 0, failed: 0 });
});

describe('/api/certificates — auth', () => {
  it('GET unauthenticated → 401 and never touches DB', async () => {
    requireAuthMock.mockRejectedValue(new AuthError('Authentication required', 401));
    const res = await listCertificates(new Request('http://localhost/api/certificates'));
    expect(res.status).toBe(401);
    expect(sqlMock).not.toHaveBeenCalled();
  });

  it('POST unauthenticated → 401 and never touches DB', async () => {
    requireAuthMock.mockRejectedValue(new AuthError('Authentication required', 401));
    const res = await issueCertificate(
      new Request('http://localhost/api/certificates', { method: 'POST' })
    );
    expect(res.status).toBe(401);
    expect(sqlMock).not.toHaveBeenCalled();
  });
});

describe('POST /api/certificates — eligibility & issuance', () => {
  it('returns 422 with progress when user has not passed 2 distinct scenarios >= 8.0', async () => {
    asUser({
      id: 'user-1',
      email: 'alice@example.com',
      name: 'Alice Rivera',
      role: 'MEMBER',
      orgId: 'org-1',
    });
    // Same scenario passed twice — not transfer-tested
    sqlMock.mockResolvedValueOnce([
      { sessionId: 's1', scenarioId: 'sc-1', avgScore: 8.5 },
      { sessionId: 's2', scenarioId: 'sc-1', avgScore: 9.0 },
    ]);

    const res = await issueCertificate(
      new Request('http://localhost/api/certificates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trackName: 'Sales Discovery' }),
      })
    );

    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error).toContain('at least 2 distinct scenarios');
    expect(body.progress.eligible).toBe(false);
    expect(body.progress.passedDistinctScenarios).toBe(1);
    expect(recordAuditMock).not.toHaveBeenCalled();
  });

  it('returns 201, persists certificate, and audits when eligible', async () => {
    asUser({
      id: 'user-1',
      dbUserId: 'db-user-1',
      email: 'alice@example.com',
      name: 'Alice Rivera',
      role: 'MEMBER',
      orgId: 'org-1',
    });
    // 1. Completed sessions with weighted scores
    sqlMock.mockResolvedValueOnce([
      { sessionId: 's1', scenarioId: 'sc-1', avgScore: 8.4 },
      { sessionId: 's2', scenarioId: 'sc-2', avgScore: 9.0 },
    ]);
    // 2. Org display name lookup
    sqlMock.mockResolvedValueOnce([{ orgDisplayName: 'Acme Academy' }]);
    // 3. Insert certificate returning public row
    sqlMock.mockImplementationOnce((_strings: TemplateStringsArray, ...values: unknown[]) => {
      const certCode = String(values[0]);
      return Promise.resolve([
        {
          certCode,
          holderName: 'Alice Rivera',
          orgDisplayName: 'Acme Academy',
          trackName: 'Sales Discovery',
          avgScore: 8.7,
          issuedAt: new Date('2026-12-28T04:00:00.000Z'),
        },
      ]);
    });

    const res = await issueCertificate(
      new Request('http://localhost/api/certificates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trackName: 'Sales Discovery' }),
      })
    );

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.certificate.certCode).toMatch(/^XPE-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(body.certificate.holderName).toBe('Alice Rivera');
    expect(body.certificate.orgDisplayName).toBe('Acme Academy');
    expect(body.certificate.trackName).toBe('Sales Discovery');
    expect(body.certificate.avgScore).toBe(8.7);
    expect(body.certificate.userId).toBeUndefined();
    expect(body.certificate.orgId).toBeUndefined();
    expect(body.verifyUrl).toBe(`/verify/${body.certificate.certCode}`);
    expect(recordAuditMock).toHaveBeenCalledTimes(1);
    expect(recordAuditMock.mock.calls[0][0]).toMatchObject({
      action: 'certificate.issued',
      actorUserId: 'db-user-1',
      actorEmail: 'alice@example.com',
      orgId: 'org-1',
    });
    expect(dispatchOrgWebhookEventMock).toHaveBeenCalledWith(
      'org-1',
      'certificate.earned',
      expect.objectContaining({
        certCode: body.certificate.certCode,
        holderName: 'Alice Rivera',
        trackName: 'Sales Discovery',
        avgScore: 8.7,
      }),
    );
  });
});

describe('GET /api/verify/[certCode] — public verification', () => {
  it('returns 200 public view with Cache-Control for a valid certificate', async () => {
    sqlMock.mockResolvedValueOnce([
      {
        certCode: 'XPE-A2B3-C4D5',
        holderName: 'Alice Rivera',
        orgDisplayName: 'Acme Academy',
        trackName: 'Sales Discovery',
        avgScore: 8.7,
        issuedAt: new Date('2026-12-28T04:00:00.000Z'),
        userId: 'should-not-leak',
        orgId: 'should-not-leak',
      },
    ]);

    const res = await verifyCertificate(
      new Request('http://localhost/api/verify/XPE-A2B3-C4D5'),
      { params: Promise.resolve({ certCode: 'XPE-A2B3-C4D5' }) }
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=300');
    expect(enforceRateLimitMock).toHaveBeenCalledWith(
      expect.any(Request),
      'cert-verify',
      { limit: 60, windowMs: 60_000 }
    );
    const body = await res.json();
    expect(body).toEqual({
      certCode: 'XPE-A2B3-C4D5',
      holderName: 'Alice Rivera',
      orgDisplayName: 'Acme Academy',
      trackName: 'Sales Discovery',
      avgScore: 8.7,
      issuedAt: '2026-12-28T04:00:00.000Z',
    });
  });

  it('returns 404 when certificate code is unknown', async () => {
    sqlMock.mockResolvedValueOnce([]);

    const res = await verifyCertificate(
      new Request('http://localhost/api/verify/XPE-ZZZZ-9999'),
      { params: Promise.resolve({ certCode: 'XPE-ZZZZ-9999' }) }
    );

    expect(res.status).toBe(404);
  });

  it('returns 404 without querying DB when certificate code format is invalid', async () => {
    const res = await verifyCertificate(
      new Request('http://localhost/api/verify/not-a-valid-code'),
      { params: Promise.resolve({ certCode: 'not-a-valid-code' }) }
    );

    expect(res.status).toBe(404);
    expect(sqlMock).not.toHaveBeenCalled();
  });
});
