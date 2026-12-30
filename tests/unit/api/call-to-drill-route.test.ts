import { describe, it, expect, vi, beforeEach } from 'vitest';
import { signCallBridgePayload } from '@/lib/call-to-drill';

const {
  sqlMock,
  requireAuthMock,
  enforceRateLimitMock,
  chatCompletionMock,
  getGroqClientMock,
  getRuntimeEnvMock,
  FakeAuthError,
} = vi.hoisted(() => {
  class FakeAuthError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
      this.name = 'AuthError';
    }
  }
  return {
    sqlMock: vi.fn(),
    requireAuthMock: vi.fn(),
    enforceRateLimitMock: vi.fn(),
    chatCompletionMock: vi.fn(),
    getGroqClientMock: vi.fn(),
    getRuntimeEnvMock: vi.fn(),
    FakeAuthError,
  };
});

vi.mock('@/lib/db', () => ({
  sql: sqlMock,
}));

vi.mock('@/lib/auth-api', () => ({
  requireAuth: requireAuthMock,
  AuthError: FakeAuthError,
}));

vi.mock('@/lib/rate-limit', () => ({
  enforceRateLimit: enforceRateLimitMock,
}));

vi.mock('@/lib/groq-fetch', () => ({
  getGroqClient: getGroqClientMock,
}));

vi.mock('@/lib/runtime-env', () => ({
  getRuntimeEnv: getRuntimeEnvMock,
}));

import { POST } from '@/app/api/integrations/call-to-drill/route';

const WEBHOOK_SECRET = 'whsec_call_bridge_prod_test_secret';

function makeRequest(rawBody: string, headers: Record<string, string> = {}) {
  return new Request('https://xpelevator.com/api/integrations/call-to-drill', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: rawBody,
  });
}

function asAdmin(orgId: string | null = 'org-admin-1') {
  requireAuthMock.mockResolvedValue({
    session: { user: { id: 'admin-1', role: 'ADMIN', orgId } },
  });
}

beforeEach(() => {
  sqlMock.mockReset();
  requireAuthMock.mockReset();
  enforceRateLimitMock.mockReset();
  chatCompletionMock.mockReset();
  getGroqClientMock.mockReset();
  getRuntimeEnvMock.mockReset();

  enforceRateLimitMock.mockResolvedValue(null);
  getGroqClientMock.mockReturnValue({ chatCompletion: chatCompletionMock });
});

describe('POST /api/integrations/call-to-drill', () => {
  const validPayload = {
    source: 'ringtwice',
    callId: 'rt-call-9001',
    transcript:
      'Customer: Hi, I was promised a technician by 2pm and nobody arrived at 123 Oak Street. Call me at 555-867-5309.',
    vertical: 'Home Services',
    modality: 'PHONE',
    difficulty: 'medium',
  };

  it('returns 429 with Cache-Control: no-store when rate-limited', async () => {
    enforceRateLimitMock.mockResolvedValue(
      new Response(JSON.stringify({ error: 'Too many requests' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    );

    const res = await POST(makeRequest(JSON.stringify(validPayload)));
    expect(res.status).toBe(429);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(enforceRateLimitMock).toHaveBeenCalledWith(expect.any(Request), 'call-to-drill', {
      limit: 30,
      windowMs: 60_000,
    });
  });

  it('fails closed 401 when x-xpe-signature is present but CALL_TO_DRILL_WEBHOOK_SECRET is unset', async () => {
    getRuntimeEnvMock.mockReturnValue(undefined);
    const raw = JSON.stringify(validPayload);
    const sig = await signCallBridgePayload(raw, WEBHOOK_SECRET);

    const res = await POST(makeRequest(raw, { 'x-xpe-signature': sig }));
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(requireAuthMock).not.toHaveBeenCalled();
  });

  it('fails closed 401 when x-xpe-signature is invalid', async () => {
    getRuntimeEnvMock.mockImplementation((key: string) =>
      key === 'CALL_TO_DRILL_WEBHOOK_SECRET' ? WEBHOOK_SECRET : undefined
    );
    const raw = JSON.stringify(validPayload);

    const res = await POST(makeRequest(raw, { 'x-xpe-signature': 't=1700000000,v1=deadbeef' }));
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(requireAuthMock).not.toHaveBeenCalled();
  });

  it('returns 400 on null/array/malformed JSON body even with valid signature', async () => {
    getRuntimeEnvMock.mockImplementation((key: string) =>
      key === 'CALL_TO_DRILL_WEBHOOK_SECRET' ? WEBHOOK_SECRET : undefined
    );

    for (const raw of ['null', '[]', '{bad json']) {
      const sig = await signCallBridgePayload(raw, WEBHOOK_SECRET);
      const res = await POST(makeRequest(raw, { 'x-xpe-signature': sig }));
      expect(res.status).toBe(400);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('accepts valid webhook HMAC, scrubs PII before Groq with reasoning_effort: low, and returns draft', async () => {
    getRuntimeEnvMock.mockImplementation((key: string) => {
      if (key === 'CALL_TO_DRILL_WEBHOOK_SECRET') return WEBHOOK_SECRET;
      if (key === 'GROQ_API_KEY') return 'gsk_live_test_key';
      return undefined;
    });
    chatCompletionMock.mockResolvedValue({
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: JSON.stringify({
              name: 'Missed Dispatch Window Recovery',
              description: 'De-escalate a customer whose technician missed the appointment window.',
              difficulty: 'medium',
              type: 'PHONE',
              learningObjective: 'Acknowledge the delay and commit to a firm dispatch ETA.',
              openingLine: 'Nobody showed up by 2pm and I took the afternoon off work.',
              script: {
                persona: 'Frustrated homeowner waiting on a late technician.',
                objective: 'Get a confirmed dispatch time and service fee waiver.',
                hints: ['Technician delayed on prior job', 'Can waive diagnostic fee'],
              },
              criteria: [
                { name: 'Empathy', description: 'Validates customer time lost', weight: 40 },
                { name: 'Clear ETA', description: 'Gives specific arrival window', weight: 30 },
                { name: 'Recovery Offer', description: 'Confirms goodwill credit', weight: 30 },
              ],
            }),
          },
        },
      ],
    });

    const raw = JSON.stringify(validPayload);
    const sig = await signCallBridgePayload(raw, WEBHOOK_SECRET);
    const res = await POST(makeRequest(raw, { 'x-xpe-signature': sig }));

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(chatCompletionMock).toHaveBeenCalledTimes(1);

    const groqReq = chatCompletionMock.mock.calls[0][0];
    expect(groqReq.model).toBe('openai/gpt-oss-120b');
    expect(groqReq.reasoning_effort).toBe('low');

    const serializedReq = JSON.stringify(groqReq);
    expect(serializedReq).not.toContain('123 Oak Street');
    expect(serializedReq).not.toContain('555-867-5309');
    expect(serializedReq).toContain('[REDACTED_ADDRESS]');
    expect(serializedReq).toContain('[REDACTED_PHONE]');

    const json = (await res.json()) as {
      source: string;
      callId: string;
      usedFallback: boolean;
      saved: boolean;
      scenarioId: string | null;
      drillUrl: string | null;
      piiRedacted: { total: number };
      draft: { name: string };
    };
    expect(json.source).toBe('ringtwice');
    expect(json.callId).toBe('rt-call-9001');
    expect(json.usedFallback).toBe(false);
    expect(json.saved).toBe(false);
    expect(json.scenarioId).toBeNull();
    expect(json.drillUrl).toBeNull();
    expect(json.piiRedacted.total).toBe(2);
    expect(json.draft.name).toBe('Missed Dispatch Window Recovery');
  });

  it('returns 400 on webhook path when save=true and orgId is missing or unknown in DB', async () => {
    getRuntimeEnvMock.mockImplementation((key: string) =>
      key === 'CALL_TO_DRILL_WEBHOOK_SECRET' ? WEBHOOK_SECRET : undefined
    );

    const rawMissingOrg = JSON.stringify({ ...validPayload, save: true });
    const sig1 = await signCallBridgePayload(rawMissingOrg, WEBHOOK_SECRET);
    const res1 = await POST(makeRequest(rawMissingOrg, { 'x-xpe-signature': sig1 }));
    expect(res1.status).toBe(400);
    expect(res1.headers.get('cache-control')).toBe('no-store');

    sqlMock.mockResolvedValueOnce([]); // org lookup returns empty
    const rawUnknownOrg = JSON.stringify({ ...validPayload, save: true, orgId: 'org-does-not-exist' });
    const sig2 = await signCallBridgePayload(rawUnknownOrg, WEBHOOK_SECRET);
    const res2 = await POST(makeRequest(rawUnknownOrg, { 'x-xpe-signature': sig2 }));
    expect(res2.status).toBe(400);
    expect(res2.headers.get('cache-control')).toBe('no-store');
  });

  it('saves scenario with explicit SimulationType cast and returns branded drillUrl on webhook save=true', async () => {
    getRuntimeEnvMock.mockImplementation((key: string) =>
      key === 'CALL_TO_DRILL_WEBHOOK_SECRET' ? WEBHOOK_SECRET : undefined
    );

    sqlMock
      .mockResolvedValueOnce([{ id: 'org-valid-1' }]) // org existence check
      .mockResolvedValueOnce([]) // idempotency dedupe lookup (no existing scenario)
      .mockResolvedValueOnce([{ id: 'jt-1' }]) // existing org job_title
      .mockResolvedValueOnce([{ id: 'scen-uuid-42' }]); // INSERT INTO scenarios RETURNING id

    const raw = JSON.stringify({ ...validPayload, save: true, orgId: 'org-valid-1' });
    const sig = await signCallBridgePayload(raw, WEBHOOK_SECRET);
    const res = await POST(makeRequest(raw, { 'x-xpe-signature': sig }));

    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');

    // Verify INSERT SQL includes explicit Postgres SimulationType enum cast
    const insertCall = sqlMock.mock.calls[3];
    const insertSqlText = (insertCall[0] as TemplateStringsArray).join('?');
    expect(insertSqlText).toContain('INSERT INTO scenarios');
    expect(insertSqlText).toContain('::"SimulationType"');

    const json = (await res.json()) as {
      saved: boolean;
      scenarioId: string;
      drillUrl: string;
      usedFallback: boolean;
    };
    expect(json.saved).toBe(true);
    expect(json.usedFallback).toBe(true);
    expect(json.scenarioId).toBe('scen-uuid-42');
    expect(json.drillUrl).toBe('https://xpelevator.com/simulate/scen-uuid-42');
    expect(json.drillUrl).not.toContain('workers.dev');
  });

  it('uses admin session orgId (ignoring body.orgId) when x-xpe-signature header is absent', async () => {
    asAdmin('org-admin-real');
    getRuntimeEnvMock.mockReturnValue(undefined);

    sqlMock
      .mockResolvedValueOnce([]) // idempotency dedupe lookup (no existing scenario)
      .mockResolvedValueOnce([{ id: 'jt-admin' }]) // existing job_title for org-admin-real
      .mockResolvedValueOnce([{ id: 'scen-admin-7' }]); // INSERT INTO scenarios

    const raw = JSON.stringify({
      ...validPayload,
      source: 'manual',
      save: true,
      orgId: 'org-attacker-spoofed',
    });

    const res = await POST(makeRequest(raw));
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(requireAuthMock).toHaveBeenCalledWith(expect.any(Request), 'ADMIN');

    // Confirm spoofed body orgId was NEVER passed to DB queries
    const allSqlArgs = sqlMock.mock.calls.flatMap((c) => c.slice(1));
    expect(allSqlArgs).not.toContain('org-attacker-spoofed');
    expect(allSqlArgs).toContain('org-admin-real');

    const json = (await res.json()) as { scenarioId: string; drillUrl: string };
    expect(json.scenarioId).toBe('scen-admin-7');
    expect(json.drillUrl).toBe('https://xpelevator.com/simulate/scen-admin-7');
  });

  it('returns 401/403 when admin session auth fails', async () => {
    requireAuthMock.mockRejectedValueOnce(new FakeAuthError('Authentication required', 401));
    const res401 = await POST(makeRequest(JSON.stringify(validPayload)));
    expect(res401.status).toBe(401);
    expect(res401.headers.get('cache-control')).toBe('no-store');

    requireAuthMock.mockRejectedValueOnce(new FakeAuthError('Admin access required', 403));
    const res403 = await POST(makeRequest(JSON.stringify(validPayload)));
    expect(res403.status).toBe(403);
    expect(res403.headers.get('cache-control')).toBe('no-store');
  });

  it('returns 200 with deduplicated=true without a second INSERT when (orgId, callId) already exists', async () => {
    getRuntimeEnvMock.mockImplementation((key: string) =>
      key === 'CALL_TO_DRILL_WEBHOOK_SECRET' ? WEBHOOK_SECRET : undefined
    );

    sqlMock
      .mockResolvedValueOnce([{ id: 'org-valid-1' }]) // org existence check
      .mockResolvedValueOnce([{ id: 'scen-existing-99' }]); // existing scenario for (orgId, callId)

    const raw = JSON.stringify({ ...validPayload, save: true, orgId: 'org-valid-1' });
    const sig = await signCallBridgePayload(raw, WEBHOOK_SECRET);
    const res = await POST(makeRequest(raw, { 'x-xpe-signature': sig }));

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(sqlMock).toHaveBeenCalledTimes(2);
    expect(chatCompletionMock).not.toHaveBeenCalled();

    const dedupeSqlText = (sqlMock.mock.calls[1][0] as TemplateStringsArray).join('?');
    expect(dedupeSqlText).toContain('WHERE s.org_id =');
    expect(dedupeSqlText).toContain('source_pack_id');
    expect(dedupeSqlText).toContain('bridgeCallId');

    // Confirm no INSERT INTO scenarios was executed
    for (const call of sqlMock.mock.calls) {
      const sqlText = (call[0] as TemplateStringsArray).join('?');
      expect(sqlText).not.toContain('INSERT INTO scenarios');
    }

    const json = (await res.json()) as {
      saved: boolean;
      deduplicated: boolean;
      scenarioId: string;
      drillUrl: string;
    };
    expect(json.saved).toBe(true);
    expect(json.deduplicated).toBe(true);
    expect(json.scenarioId).toBe('scen-existing-99');
    expect(json.drillUrl).toBe('https://xpelevator.com/simulate/scen-existing-99');
  });

  it('handles concurrent ON CONFLICT race atomically via DO UPDATE RETURNING (xmax <> 0)', async () => {
    getRuntimeEnvMock.mockImplementation((key: string) =>
      key === 'CALL_TO_DRILL_WEBHOOK_SECRET' ? WEBHOOK_SECRET : undefined
    );

    sqlMock
      .mockResolvedValueOnce([{ id: 'org-valid-1' }]) // org existence check
      .mockResolvedValueOnce([]) // fast-path lookup misses during concurrent race
      .mockResolvedValueOnce([{ id: 'jt-1' }]) // job title
      .mockResolvedValueOnce([{ id: 'scen-concurrent-winner', deduplicated: true }]); // ON CONFLICT DO UPDATE

    const raw = JSON.stringify({ ...validPayload, save: true, orgId: 'org-valid-1' });
    const sig = await signCallBridgePayload(raw, WEBHOOK_SECRET);
    const res = await POST(makeRequest(raw, { 'x-xpe-signature': sig }));

    expect(res.status).toBe(200);
    const upsertSql = (sqlMock.mock.calls[3][0] as TemplateStringsArray).join('?');
    expect(upsertSql).toContain('ON CONFLICT (org_id, source_pack_id, source_scenario_key)');
    expect(upsertSql).toContain('DO UPDATE SET');
    expect(upsertSql).toContain('xmax <> 0');

    const json = (await res.json()) as { saved: boolean; deduplicated?: boolean; scenarioId: string };
    expect(json.saved).toBe(true);
    expect(json.deduplicated).toBe(true);
    expect(json.scenarioId).toBe('scen-concurrent-winner');
  });
});
