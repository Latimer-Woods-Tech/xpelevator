import { NextResponse } from 'next/server';
import { requireAuth, AuthError } from '@/lib/auth-api';
import { sql } from '@/lib/db';
import { planUnlocksModality } from '@/lib/plans';
import { enforceRateLimit } from '@/lib/rate-limit';
import { getRuntimeEnv } from '@/lib/runtime-env';
import { errorFields, log, requestIdFrom } from '@/lib/log';
import {
  MAX_TRANSCRIBE_BYTES,
  hasValidAudioMagicBytes,
  normalizeAudioContentType,
} from '@/lib/voice-personas';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;
const DEEPGRAM_TIMEOUT_MS = 12_000;
const DEEPGRAM_LISTEN_URL =
  'https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true&filler_words=true&mip_opt_out=true&language=en';

function jsonResponse(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

async function readBoundedBody(
  body: ReadableStream<Uint8Array>,
  maxBytes: number
): Promise<{ status: 'ok'; bytes: Uint8Array } | { status: 'too_large' }> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return { status: 'too_large' };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { status: 'ok', bytes: combined };
}

interface DeepgramResponse {
  results?: {
    channels?: Array<{
      alternatives?: Array<{
        transcript?: unknown;
        confidence?: unknown;
      }>;
    }>;
  };
}

export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  const startedAt = Date.now();

  try {
    const { session } = await requireAuth(request);
    const userId = session.user.id;
    const orgId = session.user.orgId ?? null;
    const userRole = session.user.role as string | undefined;
    const isPlatformAdmin = userRole === 'PLATFORM_ADMIN';

    if (!isPlatformAdmin) {
      if (!orgId) {
        return jsonResponse(
          {
            error: 'Voice mode requires a Voice or Phone seat plan',
            code: 'MODALITY_LOCKED',
          },
          403
        );
      }
      const orgRows = await sql`
        SELECT plan FROM organizations WHERE id = ${orgId} LIMIT 1
      `;
      const orgPlan = (orgRows[0]?.plan as string | null | undefined) ?? null;
      if (!planUnlocksModality(orgPlan, 'VOICE')) {
        return jsonResponse(
          {
            error: 'Voice mode requires a Voice or Phone seat plan',
            code: 'MODALITY_LOCKED',
          },
          403
        );
      }
    }

    const limited = await enforceRateLimit(request, 'voice-transcribe', {
      limit: 15,
      windowMs: 60_000,
    });
    if (limited) return limited;

    const mime = normalizeAudioContentType(request.headers.get('content-type'));
    if (!mime) {
      return jsonResponse({ error: 'Unsupported audio content type' }, 415);
    }

    const contentLengthHeader = request.headers.get('content-length');
    if (contentLengthHeader !== null) {
      const declaredBytes = Number(contentLengthHeader);
      if (Number.isFinite(declaredBytes) && declaredBytes > MAX_TRANSCRIBE_BYTES) {
        return jsonResponse({ error: 'Audio payload exceeds 2 MB limit' }, 413);
      }
    }

    if (!request.body) {
      return jsonResponse({ error: 'Audio body is required' }, 400);
    }

    const readResult = await readBoundedBody(request.body, MAX_TRANSCRIBE_BYTES);
    if (readResult.status === 'too_large') {
      return jsonResponse({ error: 'Audio payload exceeds 2 MB limit' }, 413);
    }

    const { bytes } = readResult;
    if (bytes.byteLength === 0) {
      return jsonResponse({ error: 'Audio body is empty' }, 400);
    }

    if (!hasValidAudioMagicBytes(bytes, mime)) {
      return jsonResponse({ error: 'Invalid audio file signature' }, 415);
    }

    const apiKey = getRuntimeEnv('DEEPGRAM_API_KEY');
    if (!apiKey) {
      return jsonResponse(
        {
          error: 'Neural transcription is not configured',
          fallback: 'web-speech',
        },
        503
      );
    }

    let upstream: Response;
    try {
      upstream = await fetch(DEEPGRAM_LISTEN_URL, {
        method: 'POST',
        headers: {
          Authorization: `Token ${apiKey}`,
          'Content-Type': mime,
        },
        body: bytes.buffer as ArrayBuffer,
        redirect: 'error',
        signal: AbortSignal.timeout(DEEPGRAM_TIMEOUT_MS),
      });
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      log('error', 'voice.transcribe.upstream_error', {
        requestId,
        userId,
        orgId,
        bytes: bytes.byteLength,
        latencyMs,
        ...errorFields(err),
      });
      return jsonResponse(
        {
          error: 'Neural transcription service unavailable',
          fallback: 'web-speech',
        },
        502
      );
    }

    const latencyMs = Date.now() - startedAt;

    if (!upstream.ok) {
      log('warn', 'voice.transcribe.upstream_non_ok', {
        requestId,
        userId,
        orgId,
        bytes: bytes.byteLength,
        status: upstream.status,
        latencyMs,
      });
      return jsonResponse(
        { error: 'Neural transcription failed', fallback: 'web-speech' },
        502
      );
    }

    let payload: DeepgramResponse;
    try {
      payload = (await upstream.json()) as DeepgramResponse;
    } catch (err) {
      log('error', 'voice.transcribe.parse_error', {
        requestId,
        userId,
        orgId,
        bytes: bytes.byteLength,
        latencyMs,
        ...errorFields(err),
      });
      return jsonResponse(
        { error: 'Invalid transcription response', fallback: 'web-speech' },
        502
      );
    }

    const alt = payload?.results?.channels?.[0]?.alternatives?.[0];
    const transcript = typeof alt?.transcript === 'string' ? alt.transcript : '';
    const confidence =
      typeof alt?.confidence === 'number' && Number.isFinite(alt.confidence)
        ? alt.confidence
        : 0;

    log('info', 'voice.transcribe.ok', {
      requestId,
      userId,
      orgId,
      bytes: bytes.byteLength,
      latencyMs,
    });

    return jsonResponse({ transcript, confidence }, 200);
  } catch (error) {
    if (error instanceof AuthError) {
      return jsonResponse({ error: error.message }, error.status);
    }
    log('error', 'voice.transcribe.unhandled_error', {
      requestId,
      latencyMs: Date.now() - startedAt,
      ...errorFields(error),
    });
    return jsonResponse({ error: 'Internal server error' }, 500);
  }
}
