import { NextResponse } from 'next/server';
import { requireAuth, AuthError } from '@/lib/auth-api';
import { sql } from '@/lib/db';
import { planUnlocksModality } from '@/lib/plans';
import { enforceRateLimit } from '@/lib/rate-limit';
import { getRuntimeEnv } from '@/lib/runtime-env';
import { errorFields, log, requestIdFrom } from '@/lib/log';
import {
  MAX_SPEAK_CHARS,
  VOICE_PERSONA_KEYS,
  readEnvVoiceIds,
  resolveVoicePersona,
} from '@/lib/voice-personas';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;
const ELEVENLABS_TIMEOUT_MS = 10_000;

function jsonResponse(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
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

    const limited = await enforceRateLimit(request, 'voice-speak', {
      limit: 20,
      windowMs: 60_000,
    });
    if (limited) return limited;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }

    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return jsonResponse({ error: 'Request body must be a JSON object' }, 400);
    }

    const { text: rawText, persona: rawPersona } = body as {
      text?: unknown;
      persona?: unknown;
    };

    if (typeof rawText !== 'string') {
      return jsonResponse({ error: 'text must be a non-empty string' }, 400);
    }

    const text = rawText.trim();
    if (text.length === 0 || text.length > MAX_SPEAK_CHARS) {
      return jsonResponse(
        { error: `text must be between 1 and ${MAX_SPEAK_CHARS} characters` },
        400
      );
    }

    const envVoiceIds = readEnvVoiceIds(getRuntimeEnv);
    const resolved = resolveVoicePersona(
      rawPersona === undefined ? 'default' : rawPersona,
      envVoiceIds
    );
    if (!resolved) {
      return jsonResponse(
        { error: `persona must be one of: ${VOICE_PERSONA_KEYS.join(', ')}` },
        400
      );
    }

    const apiKey = getRuntimeEnv('ELEVENLABS_API_KEY');
    if (!apiKey) {
      return jsonResponse(
        { error: 'Neural voice is not configured', fallback: 'web-speech' },
        503
      );
    }

    const url = `https://api.elevenlabs.io/v1/text-to-speech/${resolved.voiceId}/stream?optimize_streaming_latency=4&output_format=mp3_44100_128&enable_logging=false`;

    let upstream: Response;
    try {
      upstream = await fetch(url, {
        method: 'POST',
        headers: {
          'xi-api-key': apiKey,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify({
          text,
          model_id: 'eleven_flash_v2_5',
          voice_settings: resolved.voiceSettings,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(ELEVENLABS_TIMEOUT_MS),
      });
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      log('error', 'voice.speak.upstream_error', {
        requestId,
        userId,
        orgId,
        persona: resolved.persona,
        chars: text.length,
        latencyMs,
        ...errorFields(err),
      });
      return jsonResponse(
        { error: 'Neural voice service unavailable', fallback: 'web-speech' },
        502
      );
    }

    const latencyMs = Date.now() - startedAt;

    if (!upstream.ok || !upstream.body) {
      log('warn', 'voice.speak.upstream_non_ok', {
        requestId,
        userId,
        orgId,
        persona: resolved.persona,
        chars: text.length,
        status: upstream.status,
        latencyMs,
      });
      return jsonResponse(
        { error: 'Neural voice synthesis failed', fallback: 'web-speech' },
        502
      );
    }

    log('info', 'voice.speak.ok', {
      requestId,
      userId,
      orgId,
      persona: resolved.persona,
      chars: text.length,
      latencyMs,
    });

    return new Response(upstream.body, {
      status: 200,
      headers: {
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'no-store, private',
        'X-Voice-Persona': resolved.persona,
      },
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return jsonResponse({ error: error.message }, error.status);
    }
    log('error', 'voice.speak.unhandled_error', {
      requestId,
      latencyMs: Date.now() - startedAt,
      ...errorFields(error),
    });
    return jsonResponse({ error: 'Internal server error' }, 500);
  }
}
