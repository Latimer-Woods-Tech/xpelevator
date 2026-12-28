import { NextResponse } from 'next/server';
import { requireAuth, AuthError } from '@/lib/auth-api';
import { enforceRateLimit } from '@/lib/rate-limit';
import { redactPii } from '@/lib/pii-redact';
import {
  buildCompilerMessages,
  compileScenarioDeterministic,
  parseCompiledScenarioJson,
  type CompileScenarioOptions,
  type ScenarioDifficulty,
  type ScenarioModality,
} from '@/lib/scenario-compiler';
import { getGroqClient } from '@/lib/groq-fetch';
import { getRuntimeEnv } from '@/lib/runtime-env';
import { errorFields, log, requestIdFrom } from '@/lib/log';

const MIN_SOURCE_LENGTH = 20;
const MAX_SOURCE_LENGTH = 20_000;
const COMPILER_MODEL = 'openai/gpt-oss-120b';

const VALID_MODALITIES = new Set<ScenarioModality>(['CHAT', 'VOICE', 'PHONE']);
const VALID_DIFFICULTIES = new Set<ScenarioDifficulty>(['easy', 'medium', 'hard']);

/**
 * POST /api/scenarios/generate
 *
 * Compiles a playbook, objection guide, or call transcript into an editable,
 * draft-only practice scenario. Raw PII is deterministically scrubbed BEFORE
 * any model call, and this endpoint NEVER writes to the database.
 */
export async function POST(request: Request) {
  try {
    await requireAuth(request, 'ADMIN');

    const limited = await enforceRateLimit(request, 'scenario-generate', {
      limit: 30,
      windowMs: 60_000,
    });
    if (limited) return limited;

    let body: Record<string, unknown>;
    try {
      const parsed = await request.json();
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const sourceText =
      typeof body.sourceText === 'string' ? body.sourceText.trim() : '';

    if (
      sourceText.length < MIN_SOURCE_LENGTH ||
      sourceText.length > MAX_SOURCE_LENGTH
    ) {
      return NextResponse.json(
        {
          error: `sourceText must be between ${MIN_SOURCE_LENGTH} and ${MAX_SOURCE_LENGTH} characters`,
        },
        { status: 400 }
      );
    }

    // Scrub PII from BOTH `sourceText` AND full `vertical` BEFORE truncating or
    // calling any external model so boundary-crossing PII never evades redaction.
    const piiResult = redactPii(sourceText);
    const rawVertical =
      typeof body.vertical === 'string' && body.vertical.trim()
        ? body.vertical.trim()
        : undefined;
    const verticalPii = rawVertical ? redactPii(rawVertical) : null;

    const opts: CompileScenarioOptions = {
      vertical: verticalPii ? verticalPii.redactedText.slice(0, 80) : undefined,
      modality:
        typeof body.modality === 'string' &&
        VALID_MODALITIES.has(body.modality as ScenarioModality)
          ? (body.modality as ScenarioModality)
          : undefined,
      difficulty:
        typeof body.difficulty === 'string' &&
        VALID_DIFFICULTIES.has(body.difficulty as ScenarioDifficulty)
          ? (body.difficulty as ScenarioDifficulty)
          : undefined,
    };

    const totalRedacted = piiResult.totalRedacted + (verticalPii?.totalRedacted ?? 0);
    const mergedCounts = {
      email: piiResult.counts.email + (verticalPii?.counts.email ?? 0),
      ssn: piiResult.counts.ssn + (verticalPii?.counts.ssn ?? 0),
      card: piiResult.counts.card + (verticalPii?.counts.card ?? 0),
      phone: piiResult.counts.phone + (verticalPii?.counts.phone ?? 0),
      address: piiResult.counts.address + (verticalPii?.counts.address ?? 0),
    };

    const fallbackDraft = compileScenarioDeterministic(
      piiResult.redactedText,
      opts
    );

    const apiKey = getRuntimeEnv('GROQ_API_KEY');
    let draft = fallbackDraft;
    let usedFallback = true;

    if (apiKey && !apiKey.startsWith('dummy-')) {
      try {
        const client = getGroqClient();
        const completion = await client.chatCompletion({
          model: COMPILER_MODEL,
          messages: buildCompilerMessages(piiResult.redactedText, opts),
          temperature: 0.3,
          max_tokens: 1200,
        });

        const content = completion.choices?.[0]?.message?.content ?? '';
        if (content.trim().length > 0) {
          draft = parseCompiledScenarioJson(content, fallbackDraft);
          usedFallback = false;
        }
      } catch (err) {
        const requestId = requestIdFrom(request.headers);
        log('warn', 'scenarios.generate_fallback', {
          requestId,
          ...errorFields(err),
        });
      }
    }

    return NextResponse.json(
      {
        draft,
        piiRedacted: {
          total: totalRedacted,
          counts: mergedCounts,
        },
        usedFallback,
      },
      { status: 200 }
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    const requestId = requestIdFrom(request.headers);
    log('error', 'scenarios.generate_failed', {
      requestId,
      ...errorFields(error),
    });
    return NextResponse.json(
      { error: 'Failed to compile scenario draft' },
      { status: 500 }
    );
  }
}
