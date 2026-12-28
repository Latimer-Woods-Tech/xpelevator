import { describe, it, expect, vi, beforeEach } from 'vitest';

const { requireAuthMock, enforceRateLimitMock, sqlMock, FakeAuthError } = vi.hoisted(() => {
  class FakeAuthError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
      this.name = 'AuthError';
    }
  }
  return {
    requireAuthMock: vi.fn(),
    enforceRateLimitMock: vi.fn(),
    sqlMock: vi.fn(),
    FakeAuthError,
  };
});

vi.mock('@/lib/auth-api', () => ({ requireAuth: requireAuthMock, AuthError: FakeAuthError }));
vi.mock('@/lib/rate-limit', () => ({ enforceRateLimit: enforceRateLimitMock }));
vi.mock('@/lib/db', () => ({ sql: sqlMock, default: sqlMock }));

import { POST } from '@/app/api/sessions/[id]/rewind/route';

function rewindReq(id: string, body: unknown) {
  return new Request(`http://localhost/api/sessions/${id}/rewind`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const PARENT_SESSION = {
  id: 'sess-parent',
  userId: 'google-sub-owner',
  orgId: 'org-a',
  jobTitleId: 'job-1',
  scenarioId: 'scen-1',
  type: 'CHAT',
};

function wireDb(parent: typeof PARENT_SESSION | null, messageCount = 4) {
  sqlMock.mockImplementation((strings?: TemplateStringsArray) => {
    const text = Array.isArray(strings) ? strings.join(' ') : String(strings);
    if (text.includes('FROM simulation_sessions')) {
      return Promise.resolve(parent ? [parent] : []);
    }
    if (text.includes('SELECT COUNT(*)')) {
      return Promise.resolve([{ count: messageCount }]);
    }
    if (text.includes('WITH forked AS')) {
      return Promise.resolve([{ id: 'sess-fork-new' }]);
    }
    return Promise.resolve([]);
  });
}

beforeEach(() => {
  requireAuthMock.mockReset();
  enforceRateLimitMock.mockReset();
  enforceRateLimitMock.mockResolvedValue(null);
  sqlMock.mockReset();
});

describe('POST /api/sessions/[id]/rewind', () => {
  it('returns 401 when unauthenticated and performs no DB writes', async () => {
    requireAuthMock.mockRejectedValue(new FakeAuthError('Authentication required', 401));
    wireDb(PARENT_SESSION);

    const res = await POST(rewindReq('sess-parent', { forkTurn: 1 }), {
      params: Promise.resolve({ id: 'sess-parent' }),
    });
    expect(res.status).toBe(401);
    expect(sqlMock).not.toHaveBeenCalled();
  });

  it('returns 404 when parent session is missing', async () => {
    requireAuthMock.mockResolvedValue({
      session: { user: { id: 'google-sub-owner', dbUserId: 'db-uuid-1', role: 'MEMBER', orgId: 'org-a' } },
    });
    wireDb(null);

    const res = await POST(rewindReq('missing-id', { forkTurn: 1 }), {
      params: Promise.resolve({ id: 'missing-id' }),
    });
    expect(res.status).toBe(404);
  });

  it('returns 403 on cross-tenant / non-owner IDOR attempt and performs no writes', async () => {
    requireAuthMock.mockResolvedValue({
      session: { user: { id: 'attacker-admin', dbUserId: 'attacker-db', role: 'ADMIN', orgId: 'org-b' } },
    });
    wireDb(PARENT_SESSION);

    const res = await POST(rewindReq('sess-parent', { forkTurn: 1 }), {
      params: Promise.resolve({ id: 'sess-parent' }),
    });
    expect(res.status).toBe(403);
    const writes = sqlMock.mock.calls.filter((c) => {
      const text = Array.isArray(c[0]) ? c[0].join(' ') : String(c[0]);
      return text.includes('INSERT') || text.includes('UPDATE') || text.includes('DELETE');
    });
    expect(writes).toHaveLength(0);
  });

  it('returns 400 when forkTurn is out of bounds or not an integer', async () => {
    requireAuthMock.mockResolvedValue({
      session: { user: { id: 'google-sub-owner', dbUserId: 'db-uuid-1', role: 'MEMBER', orgId: 'org-a' } },
    });
    wireDb(PARENT_SESSION, 4);

    for (const invalid of [0, -1, 5, 1.5, '2', null]) {
      const res = await POST(rewindReq('sess-parent', { forkTurn: invalid }), {
        params: Promise.resolve({ id: 'sess-parent' }),
      });
      expect(res.status).toBe(400);
    }
  });

  it('returns 201 and atomically forks with session.user.id, dbUserId, and explicit enum casts', async () => {
    requireAuthMock.mockResolvedValue({
      session: { user: { id: 'google-sub-owner', dbUserId: 'db-uuid-owner', role: 'MEMBER', orgId: 'org-a' } },
    });
    wireDb(PARENT_SESSION, 4);

    const res = await POST(rewindReq('sess-parent', { forkTurn: 2 }), {
      params: Promise.resolve({ id: 'sess-parent' }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toEqual({
      sessionId: 'sess-fork-new',
      parentSessionId: 'sess-parent',
      forkTurn: 2,
    });

    const cteCalls = sqlMock.mock.calls.filter((c) => {
      const text = Array.isArray(c[0]) ? c[0].join(' ') : String(c[0]);
      return text.includes('WITH forked AS');
    });
    expect(cteCalls).toHaveLength(1);
    const cteSql = (cteCalls[0][0] as TemplateStringsArray).join(' ');
    expect(cteSql).toContain('::"SimulationType"');
    expect(cteSql).toContain("'IN_PROGRESS'::\"SessionStatus\"");
    expect(cteSql).toContain('src.role::"MessageRole"');
    expect(cteSql).toContain('db_user_id');

    const params = cteCalls[0].slice(1);
    expect(params).toContain('google-sub-owner');
    expect(params).toContain('db-uuid-owner');
    expect(params).toContain('org-a');
    expect(params).toContain(2);
  });
});
