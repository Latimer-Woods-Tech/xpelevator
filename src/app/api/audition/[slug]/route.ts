import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { sql } from '@/lib/db';
import { enforceRateLimit } from '@/lib/rate-limit';
import { getGroqClient, type ChatMessage } from '@/lib/groq-fetch';
import {
  SANDBOX_MAX_TURNS,
  SANDBOX_MAX_MESSAGE_CHARS,
  SANDBOX_MAX_HISTORY_MESSAGES,
  isSandboxScenarioId,
  getPublicSandboxScenarios,
  getSandboxScenarioInternal,
  getDeterministicSandboxReply,
  scoreSandboxTranscript,
  type SandboxMessage,
} from '@/lib/sandbox';
import { isValidCandidateEmail } from '@/lib/auditions';

const AUDITION_MODEL = 'llama-3.3-70b-versatile';

function isValidHistory(input: unknown): input is SandboxMessage[] {
  if (!Array.isArray(input)) return false;
  if (input.length > SANDBOX_MAX_HISTORY_MESSAGES) return false;
  return input.every(
    (item) =>
      typeof item === 'object' &&
      item !== null &&
      ((item as Record<string, unknown>).role === 'customer' ||
        (item as Record<string, unknown>).role === 'user') &&
      typeof (item as Record<string, unknown>).content === 'string' &&
      ((item as Record<string, unknown>).content as string).length <= SANDBOX_MAX_MESSAGE_CHARS * 2
  );
}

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
  const publicScenario = getPublicSandboxScenarios().find(
    (s) => s.id === String(campaign.scenarioId)
  );

  if (!publicScenario) {
    return NextResponse.json(
      { error: 'Audition scenario is unavailable' },
      { status: 404 }
    );
  }

  return NextResponse.json(
    {
      slug: String(campaign.slug),
      title: String(campaign.title),
      roleName: String(campaign.roleName),
      scenario: publicScenario,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

/**
 * POST /api/audition/[slug]
 * Public candidate turn endpoint. Runs the 3-turn simulated customer loop
 * (optional Groq with deterministic fallback) and persists the scored
 * submission into `audition_submissions` on turn 3.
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

  const { slug } = await context.params;

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (typeof parsed !== 'object' || parsed === null) {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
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

  const historyInput = body.history === undefined ? [] : body.history;
  if (!isValidHistory(historyInput)) {
    return NextResponse.json(
      { error: `history must be an array of at most ${SANDBOX_MAX_HISTORY_MESSAGES} messages` },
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

  const scenario = getSandboxScenarioInternal(scenarioIdRaw);
  const userTurnsSoFar = historyInput.filter((m) => m.role === 'user').length;
  const turn = userTurnsSoFar + 1;

  if (turn > SANDBOX_MAX_TURNS) {
    return NextResponse.json(
      { error: `Audition is limited to ${SANDBOX_MAX_TURNS} turns` },
      { status: 400 }
    );
  }

  const transcriptBeforeReply: SandboxMessage[] =
    historyInput.length === 0
      ? [
          { role: 'customer', content: scenario.openingLine },
          { role: 'user', content: trimmedMessage },
        ]
      : [...historyInput, { role: 'user', content: trimmedMessage }];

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
      model: AUDITION_MODEL,
      messages: chatMessages,
      temperature: 0.7,
      max_tokens: 160,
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
      RETURNING id
    `;
    submissionId = inserted[0]?.id ? String(inserted[0].id) : null;
  }

  return NextResponse.json(
    {
      reply,
      turn,
      maxTurns: SANDBOX_MAX_TURNS,
      done,
      ...(scorecard ? { scorecard, submissionId } : {}),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
