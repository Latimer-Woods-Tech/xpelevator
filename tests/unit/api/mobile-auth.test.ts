import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const requireAuthMock = vi.fn();
vi.mock('@/lib/auth-api', () => {
  class AuthError extends Error {
    status: number;
    constructor(message: string, status: number) { super(message); this.status = status; this.name = 'AuthError'; }
  }
  return { AuthError, requireAuth: (...args: unknown[]) => requireAuthMock(...args) };
});

const sqlMock = vi.fn();
vi.mock('@/lib/db', () => ({ sql: (...args: unknown[]) => sqlMock(...args) }));

import { POST as postToken } from '@/app/api/mobile/auth/token/route';
import { GET as getMobileMe } from '@/app/api/mobile/me/route';
import { AuthError } from '@/lib/auth-api';
import { mintMobileJwt, verifyMobileJwt } from '@/lib/mobile-jwt';

const TEST_SECRET = 'xpelevator-mobile-route-test-secret-0123456789';

describe('POST /api/mobile/auth/token & GET /api/mobile/me', () => {
  const origMobileSecret = process.env.MOBILE_JWT_SECRET;
  beforeEach(() => { process.env.MOBILE_JWT_SECRET = TEST_SECRET; requireAuthMock.mockReset(); sqlMock.mockReset(); });
  afterEach(() => {
    if (origMobileSecret !== undefined) process.env.MOBILE_JWT_SECRET = origMobileSecret;
    else delete process.env.MOBILE_JWT_SECRET;
  });

  it('POST /api/mobile/auth/token returns 401 with no-store when unauthenticated', async () => {
    requireAuthMock.mockRejectedValue(new AuthError('Authentication required', 401));
    const res = await postToken(new Request('http://localhost/api/mobile/auth/token', { method: 'POST' }));
    expect(res.status).toBe(401);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('POST /api/mobile/auth/token returns 200, no-store, and verifiable Bearer JWT when authenticated', async () => {
    requireAuthMock.mockResolvedValue({
      session: { user: { id: 'u-1', email: 'rep@xpelevator.com', name: 'Rep', dbUserId: 'db-1' } },
    });
    const res = await postToken(new Request('http://localhost/api/mobile/auth/token', { method: 'POST' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const body = await res.json();
    expect(body.user).toEqual({ id: 'u-1', email: 'rep@xpelevator.com', name: 'Rep' });
    expect(typeof body.expiresAt).toBe('string');
    await expect(verifyMobileJwt(body.token)).resolves.toMatchObject({ sub: 'u-1', iss: 'xpelevator', aud: 'xpelevator-mobile' });
  });

  it('POST /api/mobile/auth/token fails closed (500) when secret is missing', async () => {
    delete process.env.MOBILE_JWT_SECRET; delete process.env.AUTH_SECRET;
    requireAuthMock.mockResolvedValue({ session: { user: { id: 'u-1' } } });
    const res = await postToken(new Request('http://localhost/api/mobile/auth/token', { method: 'POST' }));
    expect(res.status).toBe(500);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('GET /api/mobile/me returns 401 without or with invalid/expired Bearer token', async () => {
    const noHeader = await getMobileMe(new Request('http://localhost/api/mobile/me'));
    expect(noHeader.status).toBe(401);
    expect(noHeader.headers.get('Cache-Control')).toBe('no-store');

    const badToken = await getMobileMe(new Request('http://localhost/api/mobile/me', { headers: { Authorization: 'Bearer invalid.jwt.sig' } }));
    expect(badToken.status).toBe(401);

    const expired = await mintMobileJwt({ userId: 'u-1' }, { secret: TEST_SECRET, nowSeconds: 1000, ttlSeconds: 10 });
    const expiredRes = await getMobileMe(new Request('http://localhost/api/mobile/me', { headers: { Authorization: `Bearer ${expired.token}` } }));
    expect(expiredRes.status).toBe(401);
    expect(sqlMock).not.toHaveBeenCalled();
  });

  it('GET /api/mobile/me returns 200 with profile, org, and XP summary on valid Bearer JWT', async () => {
    const minted = await mintMobileJwt({ userId: 'u-1', email: 'rep@xpelevator.com', name: 'Rep', dbUserId: 'db-1' }, { secret: TEST_SECRET });
    sqlMock
      .mockResolvedValueOnce([{ id: 'db-1', email: 'rep@xpelevator.com', name: 'Rep', role: 'MEMBER', orgId: 'org-1', orgName: 'Acme', orgSlug: 'acme', orgPlan: 'PRO' }])
      .mockResolvedValueOnce([{ totalSessions: 4, completedSessions: 2, averageScore: 9.0, lastSessionAt: '2026-12-28T10:00:00.000Z' }]);

    const res = await getMobileMe(new Request('http://localhost/api/mobile/me', { headers: { Authorization: `Bearer ${minted.token}` } }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({
      user: { id: 'u-1', email: 'rep@xpelevator.com', name: 'Rep', role: 'MEMBER' },
      org: { id: 'org-1', name: 'Acme', slug: 'acme', plan: 'PRO' },
      xp: { totalXp: 380, level: 1, completedSessions: 2, totalSessions: 4, averageScore: 9, lastSessionAt: '2026-12-28T10:00:00.000Z' },
    });
  });

  it('GET /api/mobile/me handles missing DB row and fails closed (500) on missing secret', async () => {
    const minted = await mintMobileJwt({ userId: 'u-2', email: 'solo@xpelevator.com' }, { secret: TEST_SECRET });
    sqlMock.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const okRes = await getMobileMe(new Request('http://localhost/api/mobile/me', { headers: { Authorization: `Bearer ${minted.token}` } }));
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({
      user: { id: 'u-2', email: 'solo@xpelevator.com', name: null, role: 'MEMBER' },
      org: null,
      xp: { totalXp: 0, level: 1, completedSessions: 0, totalSessions: 0, averageScore: null, lastSessionAt: null },
    });

    delete process.env.MOBILE_JWT_SECRET; delete process.env.AUTH_SECRET;
    const errRes = await getMobileMe(new Request('http://localhost/api/mobile/me', { headers: { Authorization: 'Bearer a.b.c' } }));
    expect(errRes.status).toBe(500);
    expect(errRes.headers.get('Cache-Control')).toBe('no-store');
  });
});
