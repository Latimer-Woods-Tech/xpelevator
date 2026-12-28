import { describe, it, expect, vi, beforeEach } from 'vitest';

const { requireAuthMock, sqlMock, FakeAuthError } = vi.hoisted(() => {
  class FakeAuthError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
      this.name = 'AuthError';
    }
  }
  return { requireAuthMock: vi.fn(), sqlMock: vi.fn(), FakeAuthError };
});

vi.mock('@/lib/auth-api', () => ({ requireAuth: requireAuthMock, AuthError: FakeAuthError }));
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
  userId: 'user-owner',
  orgId: 'org-a',
  jobTitleId: 'job-1',
  scenarioId: 'scen-1',
  type: 'CHAT',
};

const PARENT_MESSAGES = [
  { role: 'CUSTOMER', content: 'Hello, I have a billing issue.', timestamp: '2026-12-01T10:00:00.000Z' },
  { role: 'AGENT', content: 'Unfortunately policy says no.', timestamp: '2026-12-01T10:00:10.000Z' },
  { role: 'CUSTOMER', content: 'That is unacceptable!', timestamp: '2026-12-01T10:00:20.000Z' },
  { role: 'AGENT', content: 'Sorry about that.', timestamp: '2026-12-01T10:00:30.000Z' },
];

function wireDb(parent: typeof PARENT_SESSION | null, messages = PARENT_MESSAGES) {
  sqlMock.mockImplementation((strings?: TemplateStringsArray) => {
    const text = Array.isArray(strings) ? strings.join(' ') : String(strings);
    if (text.includes('FROM simulation_sessions')) {
      return Promise.resolve(parent ? [parent] : []);
    }
    if (text.includes('FROM chat_messages')) {
      return Promise.resolve(messages);
    }
    if (text.includes('INSERT INTO simulation_sessions')) {
      return Promise.resolve([{ id: 'sess-fork-new' }]);
    }
    if (text.includes('INSERT INTO chat_messages')) {
      return Promise.resolve([]);
    }
    return Promise.resolve([]);
  });
}

beforeEach(() => {
  requireAuthMock.mockReset();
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
      session: { user: { id: 'user-owner', dbUserId: 'user-owner', role: 'MEMBER', orgId: 'org-a' } },
    });
    wireDb(null);

    const res = await POST(rewindReq('missing-id', { forkTurn: 1 }), {
      params: Promise.resolve({ id: 'missing-id' }),
    });
    expect(res.status).toBe(404);
  });

  it('returns 403 on cross-tenant / non-owner IDOR attempt and performs no writes', async () => {
    requireAuthMock.mockResolvedValue({
      session: { user: { id: 'attacker-admin', dbUserId: 'attacker-admin', role: 'ADMIN', orgId: 'org-b' } },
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
      session: { user: { id: 'user-owner', dbUserId: 'user-owner', role: 'MEMBER', orgId: 'org-a' } },
    });
    wireDb(PARENT_SESSION);

    for (const invalid of [0, -1, 5, 1.5, '2', null]) {
      const res = await POST(rewindReq('sess-parent', { forkTurn: invalid }), {
        params: Promise.resolve({ id: 'sess-parent' }),
      });
      expect(res.status).toBe(400);
    }
  });

  it('returns 201 and creates an immutable fork copying exact prefix messages without mutating parent', async () => {
    requireAuthMock.mockResolvedValue({
      session: { user: { id: 'user-owner', dbUserId: 'db-user-owner', role: 'MEMBER', orgId: 'org-a' } },
    });
    wireDb(PARENT_SESSION);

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

    // Parent session must never be updated or deleted
    const mutations = sqlMock.mock.calls.filter((c) => {
      const text = Array.isArray(c[0]) ? c[0].join(' ') : String(c[0]);
      return text.includes('UPDATE') || text.includes('DELETE');
    });
    expect(mutations).toHaveLength(0);

    // Exactly 1 new session inserted
    const sessionInserts = sqlMock.mock.calls.filter((c) => {
      const text = Array.isArray(c[0]) ? c[0].join(' ') : String(c[0]);
      return text.includes('INSERT INTO simulation_sessions');
    });
    expect(sessionInserts).toHaveLength(1);
    // Verify values passed to INSERT INTO simulation_sessions include dbUserId, orgId, jobTitleId, scenarioId, type
    const insertParams = sessionInserts[0].slice(1);
    expect(insertParams).toContain('db-user-owner');
    expect(insertParams).toContain('org-a');
    expect(insertParams).toContain('job-1');
    expect(insertParams).toContain('scen-1');
    expect(insertParams).toContain('CHAT');

    // Exactly 2 prefix messages copied into chat_messages for sess-fork-new
    const msgInserts = sqlMock.mock.calls.filter((c) => {
      const text = Array.isArray(c[0]) ? c[0].join(' ') : String(c[0]);
      return text.includes('INSERT INTO chat_messages');
    });
    expect(msgInserts).toHaveLength(2);
    expect(msgInserts[0].slice(1)).toEqual([
      'sess-fork-new',
      PARENT_MESSAGES[0].role,
      PARENT_MESSAGES[0].content,
      PARENT_MESSAGES[0].timestamp,
    ]);
    expect(msgInserts[1].slice(1)).toEqual([
      'sess-fork-new',
      PARENT_MESSAGES[1].role,
      PARENT_MESSAGES[1].content,
      PARENT_MESSAGES[1].timestamp,
    ]);
  });
});
