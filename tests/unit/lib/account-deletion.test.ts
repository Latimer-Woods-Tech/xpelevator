import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const { sqlMock, authMock, getRuntimeEnvMock } = vi.hoisted(() => ({
  sqlMock: vi.fn(),
  authMock: vi.fn(),
  getRuntimeEnvMock: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ sql: sqlMock, default: sqlMock }));
vi.mock('@/auth', () => ({ auth: authMock }));
vi.mock('@/lib/runtime-env', () => ({ getRuntimeEnv: getRuntimeEnvMock }));
vi.mock('@/lib/log', () => ({
  REQUEST_ID_HEADER: 'x-request-id',
  log: vi.fn(),
  errorFields: () => ({}),
  requestIdFrom: () => 'req-del-test',
}));

import { mintMobileJwt } from '@/lib/mobile-jwt';
import { requireAuth } from '@/lib/auth-api';
import { DELETE as deleteMe } from '@/app/api/me/route';
import { DELETE as deleteMobileMe } from '@/app/api/mobile/me/route';
import middleware from '@/middleware';

const TEST_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef';

describe('Self-service account deletion & Mobile Bearer API auth (Law 1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getRuntimeEnvMock.mockImplementation((k: string) =>
      k === 'AUTH_SECRET' || k === 'MOBILE_JWT_SECRET' ? TEST_SECRET : undefined
    );
  });

  it('middleware serves /privacy and /terms publicly, blocks anon /api/me, scopes Bearer passthrough strictly to allowlisted mobile routes, and blocks Bearer on non-allowlisted routes', () => {
    expect(middleware(new NextRequest('http://localhost/privacy')).status).toBe(200);
    expect(middleware(new NextRequest('http://localhost/terms')).status).toBe(200);
    expect(middleware(new NextRequest('http://localhost/api/me')).status).toBe(401);

    const bearerVoice = new NextRequest('http://localhost/api/voice/speak', {
      headers: { Authorization: 'Bearer some.jwt.token' },
    });
    expect(middleware(bearerVoice).status).toBe(200);

    // Non-allowlisted routes reject Bearer headers without a session cookie at middleware
    const bearerOrgs = new NextRequest('http://localhost/api/orgs', {
      headers: { Authorization: 'Bearer some.jwt.token' },
    });
    expect(middleware(bearerOrgs).status).toBe(401);
  });

  it('requireAuth accepts a valid mobile Bearer JWT and rejects once the DB user row is deleted', async () => {
    authMock.mockResolvedValue(null);
    const { token } = await mintMobileJwt(
      { userId: 'u-mob-1', email: 'rep@acme.com', dbUserId: 'db-u-1' },
      { secret: TEST_SECRET }
    );

    sqlMock.mockResolvedValueOnce([
      { id: 'db-u-1', email: 'rep@acme.com', name: 'Rep', role: 'MEMBER', orgId: 'org-1' },
    ]);

    const authed = await requireAuth(
      new Request('http://localhost/api/voice/speak', {
        headers: { Authorization: `Bearer ${token}` },
      })
    );
    expect(authed.session.user).toMatchObject({
      id: 'u-mob-1',
      dbUserId: 'db-u-1',
      orgId: 'org-1',
      role: 'MEMBER',
    });

    // Simulate deleted user row -> immediate token revocation (401)
    sqlMock.mockResolvedValueOnce([]);
    await expect(
      requireAuth(
        new Request('http://localhost/api/voice/speak', {
          headers: { Authorization: `Bearer ${token}` },
        })
      )
    ).rejects.toMatchObject({ status: 401 });
  });

  it('DELETE /api/me rejects unauthenticated callers (401) and deletes authenticated caller records', async () => {
    authMock.mockResolvedValue(null);
    const unauth = await deleteMe(new Request('http://localhost/api/me', { method: 'DELETE' }));
    expect(unauth.status).toBe(401);

    authMock.mockResolvedValue({
      user: { id: 'u-1', email: 'user@example.com', name: 'User' },
    });
    sqlMock
      .mockResolvedValueOnce([
        { id: 'db-1', email: 'user@example.com', name: 'User', role: 'MEMBER', orgId: null },
      ])
      .mockResolvedValueOnce([
        { deletedSessions: 3, deletedCertificates: 1, deletedUserRow: true },
      ]);

    const ok = await deleteMe(new Request('http://localhost/api/me', { method: 'DELETE' }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Cache-Control')).toBe('no-store');
    expect(await ok.json()).toEqual({
      deleted: true,
      deletedSessions: 3,
      deletedCertificates: 1,
      deletedUserRow: true,
    });
  });

  it('DELETE /api/mobile/me verifies Bearer JWT and erases caller account', async () => {
    const { token } = await mintMobileJwt(
      { userId: 'u-mob-2', email: 'mob2@example.com', dbUserId: 'db-2' },
      { secret: TEST_SECRET }
    );
    sqlMock
      .mockResolvedValueOnce([{ id: 'db-2', orgId: 'org-2' }])
      .mockResolvedValueOnce([
        { deletedSessions: 2, deletedCertificates: 0, deletedUserRow: true },
      ]);

    const res = await deleteMobileMe(
      new Request('http://localhost/api/mobile/me', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      deleted: true,
      deletedSessions: 2,
      deletedCertificates: 0,
      deletedUserRow: true,
    });
  });
});
