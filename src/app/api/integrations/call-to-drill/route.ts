import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { requireAuth, AuthError } from '@/lib/auth-api';
import { enforceRateLimit } from '@/lib/rate-limit';
import {
  scrubCallToDrillPayload,
  validateCallToDrillPayload,
  verifyCallBridgeSignature,
} from '@/lib/call-to-drill';
import {
  buildCompilerMessages,
  compileScenarioDeterministic,
  parseCompiledScenarioJson,
  type CompileScenarioOptions,
} from '@/lib/scenario-compiler';
import { getGroqClient } from '@/lib/groq-fetch';
import { getRuntimeEnv } from '@/lib/runtime-env';
import { errorFields, log, requestIdFrom } from '@/lib/log';

const COMPILER_MODEL = 'openai/gpt-oss-120b';
const DEFAULT_CALL_JOB_TITLE = 'Call Review Drills';
const BRANDED_ORIGIN = 'https://xpelevator.com';

function jsonNoStore(data: unknown, status: number): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

async function resolveOrCreateCallJobTitleId(orgId: string): Promise<string> {
  const existing = await sql`
    SELECT id
    FROM job_titles
    WHERE org_id = ${orgId}
    ORDER BY created_at ASC
    LIMIT 1
  `;
  if (existing.length > 0 && typeof existing[0]?.id === 'string') {
    return existing[0].id;
  }

  const inserted = await sql`
    INSERT INTO job_titles (id, org_id, name, description)
    VALUES (
      gen_random_uuid()::text,
      ${orgId},
      ${DEFAULT_CALL_JOB_TITLE},
      'Practice drills generated from real customer calls'
    )
    ON CONFLICT (org_id, name) WHERE org_id IS NOT NULL DO NOTHING
    RETURNING id
  `;
  if (inserted.length > 0 && typeof inserted[0]?.id === 'string') {
    return inserted[0].id;
  }

  const fallback = await sql`
    SELECT id
    FROM job_titles
    WHERE org_id = ${orgId} AND name = ${DEFAULT_CALL_JOB_TITLE}
    LIMIT 1
  `;
  if (fallback.length > 0 && typeof fallback[0]?.id === 'string') {
    return fallback[0].id;
  }

  throw new Error('Failed to resolve job title for saved call-to-drill scenario');
}

/**
 * POST /api/integrations/call-to-drill
 *
 * RingTwice / Word Is Bond real-call-to-drill bridge.
 *
 * Auth (two strict paths):
 * - Webhook HMAC path: `x-xpe-signature` header verified against
 *   `CALL_TO_DRILL_WEBHOOK_SECRET` (fail-closed 401). When `save: true`,
 *   requires a valid `orgId` present in the database.
 * - Admin session path: `requireAuth(request, 'ADMIN')`; derives `orgId`
 *   strictly from the authenticated admin's org (never trusts body `orgId`).
 */
export async function POST(request: Request) {
  try {
    const limited = await enforceRateLimit(request, 'call-to-drill', {
      limit: 30,
      windowMs: 60_000,
    });
    if (limited) return limited;

    // Read raw body text first so HMAC verification operates over exact wire bytes.
    const rawBody = await request.text();
    const sigHeader = request.headers.get('x-xpe-signature');
    const isWebhookAuth = sigHeader !== null;

    let sessionOrgId: string | null = null;

    if (isWebhookAuth) {
      const secret = getRuntimeEnv('CALL_TO_DRILL_WEBHOOK_SECRET');
      if (!secret) {
        return jsonNoStore({ error: 'Webhook verification unavailable' }, 401);
      }
      const valid = await verifyCallBridgeSignature(rawBody, sigHeader, secret);
      if (!valid) {
        return jsonNoStore({ error: 'Invalid webhook signature' }, 401);
      }
    } else {
      const { session } = await requireAuth(request, 'ADMIN');
      sessionOrgId = session.user.orgId ?? null;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return jsonNoStore({ error: 'Invalid JSON body' }, 400);
    }

    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return jsonNoStore({ error: 'Invalid JSON body' }, 400);
    }

    const validation = validateCallToDrillPayload(parsed);
    if (!validation.ok) {
      return jsonNoStore({ error: validation.error }, 400);
    }

    const payload = validation.value;

    // Resolve target orgId strictly according to auth path before any LLM spend.
    let resolvedOrgId: string | null = null;
    if (payload.save) {
      if (isWebhookAuth) {
        if (!payload.orgId) {
          return jsonNoStore(
            { error: 'orgId is required when save is true on webhook requests' },
            400
          );
        }
        const orgRows = await sql`
          SELECT id FROM organizations WHERE id = ${payload.orgId} LIMIT 1
        `;
        if (orgRows.length === 0) {
          return jsonNoStore({ error: 'Unknown organization' }, 400);
        }
        resolvedOrgId = payload.orgId;
      } else {
        if (!sessionOrgId) {
          return jsonNoStore(
            { error: 'Admin user must belong to an organization to save scenarios' },
            400
          );
        }
        resolvedOrgId = sessionOrgId;
      }
    }

    // Scrub PII from BOTH transcript and full vertical BEFORE truncation or LLM call.
    const scrubbed = scrubCallToDrillPayload(payload);

    const opts: CompileScenarioOptions = {
      vertical: scrubbed.redactedVertical,
      modality: payload.modality ?? 'PHONE',
      difficulty: payload.difficulty,
    };

    const fallbackDraft = compileScenarioDeterministic(scrubbed.redactedTranscript, opts);
    const bridgePackId = `call-to-drill:${payload.source}`;

    // Fast-path idempotency check (asserting s.org_id directly): if saving for
    // an org and a scenario already exists for (orgId, bridgePackId, callId),
    // return 200 immediately without spending LLM tokens. Concurrent races are
    // closed atomically below via ON CONFLICT on scenarios_org_pack_scenario_key.
    if (payload.save && resolvedOrgId) {
      const existing = await sql`
        SELECT s.id
        FROM scenarios s
        WHERE s.org_id = ${resolvedOrgId}
          AND (
            (s.source_pack_id = ${bridgePackId} AND s.source_scenario_key = ${payload.callId})
            OR s.script->>'bridgeCallId' = ${payload.callId}
          )
        LIMIT 1
      `;
      if (existing.length > 0 && typeof existing[0]?.id === 'string') {
        const existingId = existing[0].id;
        return jsonNoStore(
          {
            source: payload.source,
            callId: payload.callId,
            draft: fallbackDraft,
            piiRedacted: scrubbed.piiRedacted,
            usedFallback: true,
            saved: true,
            deduplicated: true,
            scenarioId: existingId,
            drillUrl: `${BRANDED_ORIGIN}/simulate/${existingId}`,
          },
          200
        );
      }
    }

    let draft = fallbackDraft;
    let usedFallback = true;

    const apiKey = getRuntimeEnv('GROQ_API_KEY');
    if (apiKey && !apiKey.startsWith('dummy-')) {
      try {
        const client = getGroqClient();
        const completion = await client.chatCompletion({
          model: COMPILER_MODEL,
          messages: buildCompilerMessages(scrubbed.redactedTranscript, opts),
          temperature: 0.3,
          max_tokens: 1200,
          reasoning_effort: 'low',
        });

        const content = completion.choices?.[0]?.message?.content ?? '';
        if (content.trim().length > 0) {
          draft = parseCompiledScenarioJson(content, fallbackDraft);
          usedFallback = false;
        }
      } catch (err) {
        const requestId = requestIdFrom(request.headers);
        log('warn', 'integrations.call_to_drill_fallback', {
          requestId,
          source: payload.source,
          ...errorFields(err),
        });
      }
    }

    let scenarioId: string | null = null;
    let drillUrl: string | null = null;
    let deduplicated = false;

    if (payload.save && resolvedOrgId) {
      const jobTitleId = await resolveOrCreateCallJobTitleId(resolvedOrgId);
      const scriptPayload = {
        ...draft.script,
        difficulty: draft.difficulty,
        learningObjective: draft.learningObjective,
        openingLine: draft.openingLine,
        criteria: draft.criteria,
        bridgeSource: payload.source,
        bridgeCallId: payload.callId,
      };

      const inserted = (await sql`
        WITH ins AS (
          INSERT INTO scenarios (
            id,
            org_id,
            job_title_id,
            name,
            description,
            type,
            script,
            source_pack_id,
            source_scenario_key
          )
          VALUES (
            gen_random_uuid()::text,
            ${resolvedOrgId},
            ${jobTitleId},
            ${draft.name},
            ${draft.description},
            ${draft.type}::"SimulationType",
            ${JSON.stringify(scriptPayload)}::jsonb,
            ${bridgePackId},
            ${payload.callId}
          )
          ON CONFLICT (org_id, source_pack_id, source_scenario_key)
          WHERE source_pack_id IS NOT NULL AND org_id IS NOT NULL
          DO NOTHING
          RETURNING id
        )
        SELECT id, false AS deduplicated FROM ins
        UNION ALL
        SELECT id, true AS deduplicated
        FROM scenarios
        WHERE org_id = ${resolvedOrgId}
          AND source_pack_id = ${bridgePackId}
          AND source_scenario_key = ${payload.callId}
          AND NOT EXISTS (SELECT 1 FROM ins)
        LIMIT 1
      `) as Array<{ id?: unknown; deduplicated?: unknown }>;

      const insertedId = inserted[0]?.id;
      if (typeof insertedId !== 'string' || insertedId.length === 0) {
        throw new Error('Scenario insert returned no id');
      }
      scenarioId = insertedId;
      deduplicated = inserted[0]?.deduplicated === true;
      drillUrl = `${BRANDED_ORIGIN}/simulate/${scenarioId}`;
    }

    return jsonNoStore(
      {
        source: payload.source,
        callId: payload.callId,
        draft,
        piiRedacted: scrubbed.piiRedacted,
        usedFallback,
        saved: Boolean(scenarioId),
        ...(deduplicated ? { deduplicated: true } : {}),
        scenarioId,
        drillUrl,
      },
      scenarioId && !deduplicated ? 201 : 200
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return jsonNoStore({ error: error.message }, error.status);
    }
    const requestId = requestIdFrom(request.headers);
    log('error', 'integrations.call_to_drill_failed', {
      requestId,
      ...errorFields(error),
    });
    return jsonNoStore({ error: 'Failed to process call-to-drill request' }, 500);
  }
}
