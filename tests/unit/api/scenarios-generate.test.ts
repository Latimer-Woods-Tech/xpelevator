import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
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
    requireAuthMock: vi.fn(),
    enforceRateLimitMock: vi.fn(),
    chatCompletionMock: vi.fn(),
    getGroqClientMock: vi.fn(),
    getRuntimeEnvMock: vi.fn(),
    FakeAuthError,
  };
});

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

import { POST } from '@/app/api/scenarios/generate/route';

function makeRequest(body: unknown) {
  return new Request('http://localhost/api/scenarios/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function asAdmin() {
  requireAuthMock.mockResolvedValue({
    session: { user: { id: 'admin-1', role: 'ADMIN', orgId: 'org-1' } },
  });
}

beforeEach(() => {
  requireAuthMock.mockReset();
  enforceRateLimitMock.mockReset();
  chatCompletionMock.mockReset();
  getGroqClientMock.mockReset();
  getRuntimeEnvMock.mockReset();

  enforceRateLimitMock.mockResolvedValue(null);
  getGroqClientMock.mockReturnValue({ chatCompletion: chatCompletionMock });
});

describe('POST /api/scenarios/generate', () => {
  it('returns 401 when unauthenticated', async () => {
    requireAuthMock.mockRejectedValue(new FakeAuthError('Unauthorized', 401));
    const res = await POST(makeRequest({ sourceText: 'A valid playbook with enough characters.' }));
    expect(res.status).toBe(401);
  });

  it('returns 403 when authenticated user is not an ADMIN', async () => {
    requireAuthMock.mockRejectedValue(new FakeAuthError('Forbidden', 403));
    const res = await POST(makeRequest({ sourceText: 'A valid playbook with enough characters.' }));
    expect(res.status).toBe(403);
  });

  it('returns 400 when sourceText is too short (< 20 chars) or too long (> 20000 chars)', async () => {
    asAdmin();
    const resShort = await POST(makeRequest({ sourceText: 'Too short' }));
    expect(resShort.status).toBe(400);

    const resLong = await POST(makeRequest({ sourceText: 'a'.repeat(20_001) }));
    expect(resLong.status).toBe(400);
  });

  it('redacts PII BEFORE sending anything to Groq and returns 200 draft without writing to DB', async () => {
    asAdmin();
    getRuntimeEnvMock.mockImplementation((key: string) =>
      key === 'GROQ_API_KEY' ? 'gsk_live_test_key' : undefined
    );
    chatCompletionMock.mockResolvedValue({
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: JSON.stringify({
              name: 'Renewal Charge Objection',
              description: 'Handle an upset customer asking about an unexpected renewal.',
              difficulty: 'medium',
              type: 'PHONE',
              learningObjective: 'De-escalate and clarify renewal terms.',
              openingLine: 'Why was I billed again without a reminder?',
              script: {
                persona: 'Frustrated account owner who noticed a renewal charge.',
                objective: 'Reverse the charge or switch to monthly billing.',
                hints: ['Account renewed 4 days ago', 'Within 14-day refund window'],
              },
              criteria: [
                { name: 'Empathy', description: 'Acknowledges frustration', weight: 40 },
                { name: 'Policy Accuracy', description: 'States 14-day policy', weight: 30 },
                { name: 'Next Steps', description: 'Confirms resolution timeline', weight: 30 },
              ],
            }),
          },
        },
      ],
    });

    const rawEmail = 'secret.customer@private.org';
    const rawPhone = '555-867-5309';
    const res = await POST(
      makeRequest({
        sourceText: `Call transcript: Caller ${rawEmail} dialed from ${rawPhone} demanding a refund for an unexpected annual renewal charge.`,
        modality: 'PHONE',
        difficulty: 'medium',
      })
    );

    expect(res.status).toBe(200);
    expect(chatCompletionMock).toHaveBeenCalledTimes(1);

    const groqPayload = JSON.stringify(chatCompletionMock.mock.calls[0][0]);
    expect(groqPayload).not.toContain(rawEmail);
    expect(groqPayload).not.toContain(rawPhone);
    expect(groqPayload).toContain('[REDACTED_EMAIL]');
    expect(groqPayload).toContain('[REDACTED_PHONE]');

    const json = (await res.json()) as {
      draft: { name: string; criteria: Array<{ weight: number }> };
      piiRedacted: { total: number; counts: { email: number; phone: number } };
      usedFallback: boolean;
    };
    expect(json.usedFallback).toBe(false);
    expect(json.piiRedacted.total).toBe(2);
    expect(json.piiRedacted.counts.email).toBe(1);
    expect(json.piiRedacted.counts.phone).toBe(1);
    expect(json.draft.name).toBe('Renewal Charge Objection');
    expect(json.draft.criteria.reduce((s, c) => s + c.weight, 0)).toBe(100);
  });

  it('falls back cleanly to deterministic compilation when Groq is unavailable', async () => {
    asAdmin();
    getRuntimeEnvMock.mockReturnValue(undefined);

    const res = await POST(
      makeRequest({
        sourceText:
          'Playbook for handling late shipment complaints when express delivery misses the promised window.',
        modality: 'CHAT',
        difficulty: 'easy',
      })
    );

    expect(res.status).toBe(200);
    expect(chatCompletionMock).not.toHaveBeenCalled();

    const json = (await res.json()) as {
      draft: { type: string; difficulty: string; criteria: Array<{ weight: number }> };
      usedFallback: boolean;
    };
    expect(json.usedFallback).toBe(true);
    expect(json.draft.type).toBe('CHAT');
    expect(json.draft.difficulty).toBe('easy');
    expect(json.draft.criteria.reduce((s, c) => s + c.weight, 0)).toBe(100);
  });

  it('redacts full vertical BEFORE truncating to 80 chars so boundary PII never reaches Groq', async () => {
    asAdmin();
    getRuntimeEnvMock.mockReturnValue('gsk_live_test_key');
    chatCompletionMock.mockResolvedValue({
      choices: [{ message: { content: '{}' } }],
    });

    const longVerticalWithBoundaryAddress =
      'Regional home services billing desk escalation playbook support queue at 450 Oak Street';
    const res = await POST(
      makeRequest({
        sourceText:
          'Playbook for handling billing disputes and keeping calm when a customer asks for an immediate refund.',
        vertical: longVerticalWithBoundaryAddress,
      })
    );

    expect(res.status).toBe(200);
    expect(chatCompletionMock).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(chatCompletionMock.mock.calls[0][0]);
    expect(sent).not.toContain('450 Oak Street');
    expect(sent).not.toContain('450 Oak');
  });
});
