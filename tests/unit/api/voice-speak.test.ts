import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const {
  requireAuthMock,
  sqlMock,
  enforceRateLimitMock,
  getRuntimeEnvMock,
  logMock,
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
    sqlMock: vi.fn(),
    enforceRateLimitMock: vi.fn(),
    getRuntimeEnvMock: vi.fn(),
    logMock: vi.fn(),
    FakeAuthError,
  };
});

vi.mock('@/lib/auth-api', () => ({
  requireAuth: requireAuthMock,
  AuthError: FakeAuthError,
}));
vi.mock('@/lib/db', () => ({ sql: sqlMock, default: sqlMock }));
vi.mock('@/lib/rate-limit', () => ({ enforceRateLimit: enforceRateLimitMock }));
vi.mock('@/lib/runtime-env', () => ({ getRuntimeEnv: getRuntimeEnvMock }));
vi.mock('@/lib/log', () => ({
  REQUEST_ID_HEADER: 'x-request-id',
  log: logMock,
  errorFields: (err: unknown) => ({
    error: err instanceof Error ? err.message : String(err),
  }),
  requestIdFrom: () => 'req-test-speak',
}));

import { POST } from '@/app/api/voice/speak/route';
import middleware from '@/middleware';

function postReq(body: unknown, raw = false) {
  return new Request('http://localhost/api/voice/speak', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw ? (body as string) : JSON.stringify(body),
  });
}

function asUser(
  id: string,
  orgId: string | null,
  role: 'ADMIN' | 'MEMBER' | 'PLATFORM_ADMIN' = 'MEMBER'
) {
  requireAuthMock.mockResolvedValue({
    session: { user: { id, orgId, role } },
  });
}

describe('POST /api/voice/speak', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    enforceRateLimitMock.mockResolvedValue(null);
    sqlMock.mockResolvedValue([{ plan: 'PRO' }]);
    getRuntimeEnvMock.mockImplementation((key: string) =>
      key === 'ELEVENLABS_API_KEY' ? 'el-secret-test-key' : undefined
    );
    asUser('user-1', 'org-1', 'MEMBER');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('is gated at middleware (anonymous requests get 401)', () => {
    const res = middleware(new NextRequest(new URL('http://localhost/api/voice/speak')));
    expect(res.status).toBe(401);
  });

  it('returns 401 when requireAuth throws AuthError', async () => {
    requireAuthMock.mockRejectedValue(new FakeAuthError('Authentication required', 401));
    const res = await POST(postReq({ text: 'Hello' }));
    expect(res.status).toBe(401);
    expect(res.headers.get('Cache-Control')).toBe('no-store, private');
  });

  it('returns 403 MODALITY_LOCKED for FREE org trainees and orgId=null non-platform-admins', async () => {
    sqlMock.mockResolvedValue([{ plan: 'FREE' }]);
    const res = await POST(postReq({ text: 'Hello' }));
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data).toEqual({
      error: 'Voice mode requires a Voice or Phone seat plan',
      code: 'MODALITY_LOCKED',
    });

    sqlMock.mockClear();
    asUser('solo-free', null, 'MEMBER');
    const nullOrgRes = await POST(postReq({ text: 'Hello' }));
    expect(nullOrgRes.status).toBe(403);
    expect(sqlMock).not.toHaveBeenCalled();
  });

  it('returns 403 MODALITY_LOCKED for org ADMIN on FREE plan, while allowing PLATFORM_ADMIN', async () => {
    asUser('admin-1', 'org-1', 'ADMIN');
    sqlMock.mockResolvedValue([{ plan: 'FREE' }]);
    const blocked = await POST(postReq({ text: 'Hello there' }));
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toEqual({
      error: 'Voice mode requires a Voice or Phone seat plan',
      code: 'MODALITY_LOCKED',
    });

    sqlMock.mockClear();
    asUser('plat-1', 'org-1', 'PLATFORM_ADMIN');
    const audioStream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([0x49, 0x44, 0x33]));
        controller.close();
      },
    });
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(audioStream, { status: 200, headers: { 'Content-Type': 'audio/mpeg' } })
    );

    const res = await POST(postReq({ text: 'Hello there' }));
    expect(res.status).toBe(200);
    expect(sqlMock).not.toHaveBeenCalled();
  });

  it('enforces rate limit (20/min) and returns 429 when exceeded', async () => {
    enforceRateLimitMock.mockResolvedValue(
      new Response(JSON.stringify({ error: 'Too many requests' }), { status: 429 })
    );
    const res = await POST(postReq({ text: 'Hello' }));
    expect(res.status).toBe(429);
    expect(enforceRateLimitMock).toHaveBeenCalledWith(expect.any(Request), 'voice-speak', {
      limit: 20,
      windowMs: 60_000,
    });
  });

  it('rejects malformed JSON, non-objects, empty text, >500 chars, and invalid persona with 400', async () => {
    expect((await POST(postReq('{bad', true))).status).toBe(400);
    expect((await POST(postReq(['not', 'an', 'object']))).status).toBe(400);
    expect((await POST(postReq({ text: '   ' }))).status).toBe(400);
    expect((await POST(postReq({ text: 'a'.repeat(501) }))).status).toBe(400);
    expect((await POST(postReq({ text: 'Hello', persona: '../evil' }))).status).toBe(400);
    expect(
      (await POST(postReq({ text: 'Hello', persona: '21m00Tcm4TlvDq8ikWAM' }))).status
    ).toBe(400);
  });

  it('returns 503 web-speech fallback when ELEVENLABS_API_KEY is missing', async () => {
    getRuntimeEnvMock.mockReturnValue(undefined);
    const res = await POST(postReq({ text: 'Hello' }));
    expect(res.status).toBe(503);
    expect(res.headers.get('Cache-Control')).toBe('no-store, private');
    expect(await res.json()).toEqual({
      error: 'Neural voice is not configured',
      fallback: 'web-speech',
    });
  });

  it('streams audio/mpeg from ElevenLabs with strict headers and never logs text or key', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(new Uint8Array([0x49, 0x44, 0x33, 0x04]), {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg' },
      })
    );
    globalThis.fetch = fetchMock;

    const secretText = 'Customer SSN 123-45-6789 sensitive spoken line';
    const res = await POST(postReq({ text: secretText, persona: 'angry' }));

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('audio/mpeg');
    expect(res.headers.get('Cache-Control')).toBe('no-store, private');
    expect(res.headers.get('X-Voice-Persona')).toBe('angry');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://api.elevenlabs.io/v1/text-to-speech/pNInz6obpgDQGcFmaJgB/stream?optimize_streaming_latency=4&output_format=mp3_44100_128&enable_logging=false'
    );
    expect(init.redirect).toBe('error');
    expect((init.headers as Record<string, string>)['xi-api-key']).toBe('el-secret-test-key');
    expect(JSON.parse(init.body as string)).toMatchObject({
      text: secretText,
      model_id: 'eleven_flash_v2_5',
    });

    // Verify logs never contain spoken text or API key
    const logged = JSON.stringify(logMock.mock.calls);
    expect(logged).not.toContain(secretText);
    expect(logged).not.toContain('el-secret-test-key');
    expect(logMock).toHaveBeenCalledWith(
      'info',
      'voice.speak.ok',
      expect.objectContaining({
        requestId: 'req-test-speak',
        userId: 'user-1',
        orgId: 'org-1',
        persona: 'angry',
        chars: secretText.length,
      })
    );
  });

  it('returns 502 with web-speech fallback when ElevenLabs fails or throws', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('network timeout'));
    const res1 = await POST(postReq({ text: 'Hello' }));
    expect(res1.status).toBe(502);
    expect(await res1.json()).toMatchObject({ fallback: 'web-speech' });

    globalThis.fetch = vi.fn().mockResolvedValue(new Response('bad', { status: 429 }));
    const res2 = await POST(postReq({ text: 'Hello' }));
    expect(res2.status).toBe(502);
    expect(await res2.json()).toMatchObject({ fallback: 'web-speech' });
  });
});
