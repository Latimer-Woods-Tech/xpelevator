import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { sql } from '@/lib/db';
import { enforceRateLimit } from '@/lib/rate-limit';
import { getRuntimeEnv } from '@/lib/runtime-env';
import { getGroqClient, type ChatMessage } from '@/lib/groq-fetch';
import { CUSTOMER_MODEL_FAST } from '@/lib/ai';
import {
  SANDBOX_MAX_TURNS,
  SANDBOX_MAX_MESSAGE_CHARS,
  isSandboxScenarioId,
  getPublicSandboxScenarios,
  getSandboxScenarioInternal,
  getDeterministicSandboxReply,
  scoreSandboxTranscript,
  type SandboxMessage,
} from '@/lib/sandbox';
import {
  isValidCandidateEmail,
  signAuditionState,
  verifyAuditionState,
} from '@/lib/auditions';
import { dispatchOrgWebhookEvent } from '@/lib/webhook-dispatch';

/**
 * GET /api/audition/[slug]
 * Public candidate endpoint returning ONLY public-safe audition metadata and
 * scenario details (zero hidden prompts/scripts, zero org internals).
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const limited = await enforceRateLimit(request, 'audition-read', {
    limit: 60,
    windowMs: 60_000,
  });
  if (limited) return limited;

  const { slug } = await context.params;

  const campaigns = await sql`
    SELECT
      slug,
      title,
      role_name as "roleName",
      scenario_id as "scenarioId"
    FROM audition_campaigns
    WHERE slug = ${slug}
      AND active = true
    LIMIT 1
  `;

  if (campaigns.length === 0) {
    return NextResponse.json(
      { error: 'Audition link not found or no longer active' },
      { status: 404 }
    );
  }

  const campaign = campaigns[0];
  const scenarioId = String(campaign.scenarioId);
  const publicScenario = getPublicSandboxScenarios().find((s) => s.id === scenarioId);

  if (!publicScenario) {
    return NextResponse.json({ error: 'Audition scenario is unavailable' }, { status: 404 });
  }

  return NextResponse.json({
    slug: String(campaign.slug),
    title: String(campaign.title),
    roleName: String(campaign.roleName),
    scenario: publicScenario,
  });
}

/**
 * POST /api/audition/[slug]
 * Public candidate turn endpoint with server-signed HMAC turn-state tokens
 * (never trusts client-supplied history!) and per-email duplicate protection.
 *
 * Turn 1: omit `stateToken` → server starts from empty verified history and
 *         returns a signed `stateToken`.
 * Turns 2..3: pass server-issued `stateToken` → server verifies HMAC, slug,
 *             and email, reconstructs verified history, and persists on Turn 3.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const limited = await enforceRateLimit(request, 'audition-submit', {
    limit: 30,
    windowMs: 60_000,
  });
  if (limited) return limited;

  const authSecret = getRuntimeEnv('AUTH_SECRET');
  if (!authSecret) {
    return NextResponse.json({ error: 'Audition signing is unavailable' }, { status: 503 });
  }

  const { slug } = await context.params;

  let body: {
    candidateName?: unknown;
    candidateEmail?: unknown;
    message?: unknown;
    stateToken?: unknown;
  };
  try {
    const parsed = await request.json();
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
    body = parsed as {
      candidateName?: unknown;
      candidateEmail?: unknown;
      message?: unknown;
      stateToken?: unknown;
    };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (typeof body.candidateName !== 'string') {
    return NextResponse.json({ error: 'candidateName is required' }, { status: 400 });
  }
  const candidateName = body.candidateName.trim();
  if (candidateName.length < 2 || candidateName.length > 80) {
    return NextResponse.json(
      { error: 'candidateName must be between 2 and 80 characters' },
      { status: 400 }
    );
  }

  if (typeof body.candidateEmail !== 'string' || !isValidCandidateEmail(body.candidateEmail)) {
    return NextResponse.json({ error: 'A valid candidateEmail is required' }, { status: 400 });
  }
  const candidateEmail = body.candidateEmail.trim().toLowerCase();

  if (typeof body.message !== 'string') {
    return NextResponse.json({ error: 'message is required' }, { status: 400 });
  }
  const trimmedMessage = body.message.trim();
  if (trimmedMessage.length === 0 || trimmedMessage.length > SANDBOX_MAX_MESSAGE_CHARS) {
    return NextResponse.json(
      { error: `message must be between 1 and ${SANDBOX_MAX_MESSAGE_CHARS} characters` },
      { status: 400 }
    );
  }

  const campaigns = await sql`
    SELECT
      id,
      org_id as "orgId",
      slug,
      title,
      role_name as "roleName",
      scenario_id as "scenarioId"
    FROM audition_campaigns
    WHERE slug = ${slug}
      AND active = true
    LIMIT 1
  `;

  if (campaigns.length === 0) {
    return NextResponse.json(
      { error: 'Audition link not found or no longer active' },
      { status: 404 }
    );
  }

  const campaign = campaigns[0];
  const scenarioIdRaw = campaign.scenarioId;
  if (!isSandboxScenarioId(scenarioIdRaw)) {
    return NextResponse.json({ error: 'Audition scenario is unavailable' }, { status: 404 });
  }

  // Enforce 1 submission per (campaign_id, candidate_email) to prevent leaderboard stuffing.
  const existingSub = await sql`
    SELECT id
    FROM audition_submissions
    WHERE campaign_id = ${String(campaign.id)}
      AND candidate_email = ${candidateEmail}
    LIMIT 1
  `;
  if (existingSub.length > 0) {
    return NextResponse.json(
      { error: 'This email has already completed this audition.' },
      { status: 409 }
    );
  }

  // Reconstruct turn count & history strictly from server-signed `stateToken`.
  let verifiedHistory: SandboxMessage[] = [];
  let turn = 1;

  if (body.stateToken !== undefined && body.stateToken !== null && body.stateToken !== '') {
    if (typeof body.stateToken !== 'string') {
      return NextResponse.json({ error: 'Invalid audition state token' }, { status: 400 });
    }
    const verified = await verifyAuditionState(
      body.stateToken,
      authSecret,
      slug,
      candidateEmail
    );
    if (!verified) {
      return NextResponse.json(
        { error: 'Audition session token is invalid or expired. Please restart.' },
        { status: 400 }
      );
    }
    verifiedHistory = verified.history;
    turn = verified.turn + 1;
  }

  if (turn > SANDBOX_MAX_TURNS) {
    return NextResponse.json(
      { error: `Audition is limited to ${SANDBOX_MAX_TURNS} turns` },
      { status: 400 }
    );
  }

  const scenario = getSandboxScenarioInternal(scenarioIdRaw);
  const transcriptBeforeReply: SandboxMessage[] =
    verifiedHistory.length === 0
      ? [
          { role: 'customer', content: scenario.openingLine },
          { role: 'user', content: trimmedMessage },
        ]
      : [...verifiedHistory, { role: 'user', content: trimmedMessage }];

  let reply = getDeterministicSandboxReply(scenarioIdRaw, turn - 1, trimmedMessage);

  try {
    const groq = getGroqClient();
    const chatMessages: ChatMessage[] = [
      { role: 'system', content: scenario.systemPrompt },
      ...transcriptBeforeReply.map<ChatMessage>((m) => ({
        role: m.role === 'customer' ? 'assistant' : 'user',
        content: m.content,
      })),
    ];

    const completion = await groq.chatCompletion({
      model: CUSTOMER_MODEL_FAST,
      messages: chatMessages,
      temperature: 0.7,
      max_tokens: 180,
      reasoning_effort: 'low',
    });

    const content = completion?.choices?.[0]?.message?.content?.trim();
    if (content && content.length > 0) {
      reply = content;
    }
  } catch {
    // Clean deterministic fallback when GROQ_API_KEY is absent or upstream errors.
  }

  const fullTranscript: SandboxMessage[] = [
    ...transcriptBeforeReply,
    { role: 'customer', content: reply },
  ];

  const done = turn >= SANDBOX_MAX_TURNS;
  let scorecard = undefined;
  let submissionId: string | null = null;
  let nextStateToken: string | undefined = undefined;

  if (done) {
    scorecard = scoreSandboxTranscript(scenarioIdRaw, fullTranscript);
    const inserted = await sql`
      INSERT INTO audition_submissions (
        id,
        campaign_id,
        org_id,
        candidate_name,
        candidate_email,
        overall_score,
        criteria_json,
        transcript_json,
        turning_point,
        completed_at
      )
      VALUES (
        gen_random_uuid()::text,
        ${String(campaign.id)},
        ${String(campaign.orgId)},
        ${candidateName},
        ${candidateEmail},
        ${scorecard.overallScore},
        ${JSON.stringify(scorecard.criteriaScores)}::jsonb,
        ${JSON.stringify(fullTranscript)}::jsonb,
        ${scorecard.turningPointQuote},
        NOW()
      )
      ON CONFLICT (campaign_id, candidate_email) DO NOTHING
      RETURNING id
    `;
    if (inserted.length === 0) {
      return NextResponse.json(
        { error: 'This email has already completed this audition.' },
        { status: 409 }
      );
    }
    submissionId = String(inserted[0].id);

    void dispatchOrgWebhookEvent(String(campaign.orgId), 'audition.completed', {
      submissionId,
      campaignId: String(campaign.id),
      slug: String(campaign.slug),
      title: String(campaign.title),
      roleName: String(campaign.roleName),
      candidateName,
      candidateEmail,
      overallScore: scorecard.overallScore,
    }).catch(() => {});
  } else {
    nextStateToken = await signAuditionState(
      {
        slug,
        candidateEmail,
        turn,
        history: fullTranscript,
      },
      authSecret
    );
  }

  return NextResponse.json(
    {
      reply,
      turn,
      maxTurns: SANDBOX_MAX_TURNS,
      done,
      ...(nextStateToken ? { stateToken: nextStateToken } : {}),
      ...(scorecard ? { scorecard } : {}),
      ...(submissionId ? { submissionId } : {}),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
