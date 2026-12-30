import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/rate-limit', () => ({
  enforceRateLimit: vi.fn(async () => null),
}));

vi.mock('@/lib/groq-fetch', () => ({
  getGroqClient: vi.fn(() => {
    throw new Error('GROQ_API_KEY is not available in this runtime environment');
  }),
}));

import { POST } from '@/app/api/sandbox/route';
import { enforceRateLimit } from '@/lib/rate-limit';
import { getGroqClient } from '@/lib/groq-fetch';
import { CUSTOMER_MODEL_FAST } from '@/lib/ai';

function makeRequest(body: unknown): NextRequest {
  return new NextRequest(new URL('http://localhost/api/sandbox'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/sandbox', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('handles a valid 1st turn and returns a deterministic customer reply without scorecard', async () => {
    const res = await POST(
      makeRequest({
        scenarioId: 'angry-churn',
        history: [],
        message: 'I hear your frustration about the two outages. Can you share which workflow got hit hardest?',
      })
    );

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.scenarioId).toBe('angry-churn');
    expect(data.turn).toBe(1);
    expect(data.maxTurns).toBe(3);
    expect(data.done).toBe(false);
    expect(typeof data.reply).toBe('string');
    expect(data.reply.length).toBeGreaterThan(10);
    expect(data.scorecard).toBeUndefined();
    expect(enforceRateLimit).toHaveBeenCalledWith(expect.anything(), 'sandbox');
  });

  it('returns done: true and a complete /10 scorecard on turn 3', async () => {
    const res = await POST(
      makeRequest({
        scenarioId: 'price-shock',
        history: [
          { role: 'customer', content: 'Your quote is nearly double what we pay today.' },
          { role: 'user', content: 'What is the current tool costing your reps in lost follow-ups each week?' },
          { role: 'customer', content: 'Probably a few deals a quarter, but my CFO only sees the invoice.' },
          { role: 'user', content: 'Let us put a one-page ROI sheet together showing the payback in 60 days.' },
        ],
        message: 'Would a 15-seat pilot for 30 days give your CFO proof before the full 40-seat commitment?',
      })
    );

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.turn).toBe(3);
    expect(data.done).toBe(true);
    expect(typeof data.reply).toBe('string');
    expect(data.scorecard).toBeDefined();
    expect(data.scorecard.overallScore).toBeGreaterThanOrEqual(0);
    expect(data.scorecard.overallScore).toBeLessThanOrEqual(10);
    expect(data.scorecard.criteriaScores).toHaveLength(3);
    expect(typeof data.scorecard.turningPointQuote).toBe('string');
    expect(typeof data.scorecard.nextStepTip).toBe('string');
    expect(data.scorecard.shareText).toContain('/10');
  });

  it('returns 400 for an invalid scenarioId', async () => {
    const res = await POST(
      makeRequest({
        scenarioId: 'nonexistent-scenario',
        history: [],
        message: 'Hello there',
      })
    );

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toBeTruthy();
  });

  it('returns 400 for an empty or whitespace-only message', async () => {
    const res = await POST(
      makeRequest({
        scenarioId: 'skeptical-client',
        history: [],
        message: '   ',
      })
    );

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toBeTruthy();
  });

  it('returns 400 when message exceeds 800 characters or history exceeds 6 messages', async () => {
    const longMsgRes = await POST(
      makeRequest({
        scenarioId: 'angry-churn',
        history: [],
        message: 'a'.repeat(801),
      })
    );
    expect(longMsgRes.status).toBe(400);

    const longHistRes = await POST(
      makeRequest({
        scenarioId: 'angry-churn',
        history: Array.from({ length: 7 }, (_, i) => ({
          role: i % 2 === 0 ? 'customer' : 'user',
          content: 'Turn message',
        })),
        message: 'Valid message',
      })
    );
    expect(longHistRes.status).toBe(400);
  });

  it('calls CUSTOMER_MODEL_FAST with reasoning_effort: low when Groq is available', async () => {
    const chatCompletion = vi.fn().mockResolvedValue({
      choices: [{ message: { content: 'Live customer pushback from active model.' } }],
    });
    vi.mocked(getGroqClient).mockReturnValueOnce({ chatCompletion } as never);

    const res = await POST(
      makeRequest({
        scenarioId: 'angry-churn',
        history: [],
        message: 'I hear your frustration about the two outages. Let me pull up your account right now.',
      })
    );

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.reply).toBe('Live customer pushback from active model.');
    expect(chatCompletion).toHaveBeenCalledWith(
      expect.objectContaining({
        model: CUSTOMER_MODEL_FAST,
        reasoning_effort: 'low',
      })
    );
  });
});
