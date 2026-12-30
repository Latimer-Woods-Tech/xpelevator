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
  requestIdFrom: () => 'req-test-transcribe',
}));

import { POST } from '@/app/api/voice/transcribe/route';
import middleware from '@/middleware';
import { MAX_TRANSCRIBE_BYTES } from '@/lib/voice-personas';

const VALID_WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]);

function audioReq(
  bytes: Uint8Array,
  contentType = 'audio/webm;codecs=opus',
  extraHeaders?: Record<string, string>
) {
  return new Request('http://localhost/api/voice/transcribe', {
    method: 'POST',
    headers: {
      'Content-Type': contentType,
      ...extraHeaders,
    },
    body: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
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

describe('POST /api/voice/transcribe', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    enforceRateLimitMock.mockResolvedValue(null);
    sqlMock.mockResolvedValue([{ plan: 'ENTERPRISE' }]);
    getRuntimeEnvMock.mockImplementation((key: string) =>
      key === 'DEEPGRAM_API_KEY' ? 'dg-secret-test-key' : undefined
    );
    asUser('user-1', 'org-1', 'MEMBER');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('is gated at middleware (anonymous requests get 401)', () => {
    const res = middleware(new NextRequest(new URL('http://localhost/api/voice/transcribe')));
    expect(res.status).toBe(401);
  });

  it('returns 401 when requireAuth throws AuthError', async () => {
    requireAuthMock.mockRejectedValue(new FakeAuthError('Authentication required', 401));
    const res = await POST(audioReq(VALID_WEBM));
    expect(res.status).toBe(401);
  });

  it('returns 403 MODALITY_LOCKED for FREE org trainees and org ADMINs', async () => {
    sqlMock.mockResolvedValue([{ plan: 'FREE' }]);
    const res = await POST(audioReq(VALID_WEBM));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: 'Voice mode requires a Voice or Phone seat plan',
      code: 'MODALITY_LOCKED',
    });

    asUser('admin-1', 'org-1', 'ADMIN');
    const adminRes = await POST(audioReq(VALID_WEBM));
    expect(adminRes.status).toBe(403);
    expect(await adminRes.json()).toEqual({
      error: 'Voice mode requires a Voice or Phone seat plan',
      code: 'MODALITY_LOCKED',
    });

    sqlMock.mockClear();
    asUser('solo-null', null, 'MEMBER');
    const nullOrgRes = await POST(audioReq(VALID_WEBM));
    expect(nullOrgRes.status).toBe(403);
    expect(sqlMock).not.toHaveBeenCalled();
  });

  it('enforces rate limit (15/min) and returns 429 when exceeded', async () => {
    enforceRateLimitMock.mockResolvedValue(
      new Response(JSON.stringify({ error: 'Too many requests' }), { status: 429 })
    );
    const res = await POST(audioReq(VALID_WEBM));
    expect(res.status).toBe(429);
    expect(enforceRateLimitMock).toHaveBeenCalledWith(
      expect.any(Request),
      'voice-transcribe',
      { limit: 15, windowMs: 60_000 }
    );
  });

  it('returns 415 for unsupported Content-Type or invalid magic bytes', async () => {
    const badMime = await POST(audioReq(VALID_WEBM, 'text/plain'));
    expect(badMime.status).toBe(415);

    const spoofed = await POST(
      audioReq(new TextEncoder().encode('<script>alert(1)</script>'), 'audio/webm')
    );
    expect(spoofed.status).toBe(415);
  });

  it('returns 400 for empty audio body', async () => {
    const res = await POST(audioReq(new Uint8Array(0)));
    expect(res.status).toBe(400);
  });

  it('returns 413 when Content-Length or streamed body exceeds 2 MB', async () => {
    const declaredTooLarge = await POST(
      audioReq(VALID_WEBM, 'audio/webm', {
        'Content-Length': String(MAX_TRANSCRIBE_BYTES + 1),
      })
    );
    expect(declaredTooLarge.status).toBe(413);

    // Streamed body exceeding 2 MB without Content-Length header
    const chunk = new Uint8Array(512 * 1024);
    chunk.set(VALID_WEBM, 0);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent < 5) {
          sent++;
          controller.enqueue(chunk);
        } else {
          controller.close();
        }
      },
    });
    const req = new Request('http://localhost/api/voice/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'audio/webm' },
      body: stream,
      // @ts-expect-error Node undici requires duplex for ReadableStream request bodies
      duplex: 'half',
    });
    const streamedTooLarge = await POST(req);
    expect(streamedTooLarge.status).toBe(413);
  });

  it('returns 503 web-speech fallback when DEEPGRAM_API_KEY is missing', async () => {
    getRuntimeEnvMock.mockReturnValue(undefined);
    const res = await POST(audioReq(VALID_WEBM));
    expect(res.status).toBe(503);
    expect(res.headers.get('Cache-Control')).toBe('no-store, private');
    expect(await res.json()).toEqual({
      error: 'Neural transcription is not configured',
      fallback: 'web-speech',
    });
  });

  it('proxies audio in-memory to Deepgram nova-3 and never logs transcript or key', async () => {
    const secretTranscript = 'My account number is 987654321';
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          results: {
            channels: [
              {
                alternatives: [{ transcript: secretTranscript, confidence: 0.97 }],
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    globalThis.fetch = fetchMock;

    const res = await POST(audioReq(VALID_WEBM, 'audio/webm;codecs=opus'));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store, private');
    expect(await res.json()).toEqual({
      transcript: secretTranscript,
      confidence: 0.97,
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true&filler_words=true&mip_opt_out=true&language=en'
    );
    expect(init.redirect).toBe('error');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Token dg-secret-test-key'
    );
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('audio/webm');

    const logged = JSON.stringify(logMock.mock.calls);
    expect(logged).not.toContain(secretTranscript);
    expect(logged).not.toContain('dg-secret-test-key');
    expect(logMock).toHaveBeenCalledWith(
      'info',
      'voice.transcribe.ok',
      expect.objectContaining({
        requestId: 'req-test-transcribe',
        userId: 'user-1',
        orgId: 'org-1',
        bytes: VALID_WEBM.byteLength,
      })
    );
  });

  it('returns 502 with web-speech fallback when Deepgram fails or throws', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('timeout'));
    const res1 = await POST(audioReq(VALID_WEBM));
    expect(res1.status).toBe(502);
    expect(await res1.json()).toMatchObject({ fallback: 'web-speech' });

    globalThis.fetch = vi.fn().mockResolvedValue(new Response('err', { status: 500 }));
    const res2 = await POST(audioReq(VALID_WEBM));
    expect(res2.status).toBe(502);
    expect(await res2.json()).toMatchObject({ fallback: 'web-speech' });
  });
});
