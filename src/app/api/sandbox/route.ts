import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { getGroqClient, type ChatMessage } from '@/lib/groq-fetch';
import { CUSTOMER_MODEL_FAST } from '@/lib/ai';
import {
  SANDBOX_MAX_TURNS,
  SANDBOX_MAX_MESSAGE_CHARS,
  SANDBOX_MAX_HISTORY_MESSAGES,
  isSandboxScenarioId,
  getSandboxScenarioInternal,
  getDeterministicSandboxReply,
  scoreSandboxTranscript,
  type SandboxMessage,
} from '@/lib/sandbox';

const SANDBOX_MODEL = CUSTOMER_MODEL_FAST;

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

export async function POST(request: NextRequest) {
  const limited = await enforceRateLimit(request, 'sandbox');
  if (limited) return limited;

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

  const { scenarioId, message, history: rawHistory } = body;

  if (!isSandboxScenarioId(scenarioId)) {
    return NextResponse.json({ error: 'Invalid scenarioId' }, { status: 400 });
  }

  if (typeof message !== 'string') {
    return NextResponse.json({ error: 'Message must be a non-empty string' }, { status: 400 });
  }

  const trimmedMessage = message.trim();
  if (trimmedMessage.length === 0) {
    return NextResponse.json({ error: 'Message cannot be empty' }, { status: 400 });
  }
  if (trimmedMessage.length > SANDBOX_MAX_MESSAGE_CHARS) {
    return NextResponse.json(
      { error: `Message must be ${SANDBOX_MAX_MESSAGE_CHARS} characters or fewer` },
      { status: 400 }
    );
  }

  const historyInput = rawHistory === undefined ? [] : rawHistory;
  if (!isValidHistory(historyInput)) {
    return NextResponse.json(
      { error: `History must be an array of at most ${SANDBOX_MAX_HISTORY_MESSAGES} messages` },
      { status: 400 }
    );
  }

  const scenario = getSandboxScenarioInternal(scenarioId);
  const userTurnsSoFar = historyInput.filter((m) => m.role === 'user').length;
  const turn = userTurnsSoFar + 1;

  if (turn > SANDBOX_MAX_TURNS) {
    return NextResponse.json(
      { error: `Sandbox challenge is limited to ${SANDBOX_MAX_TURNS} turns` },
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

  let reply = getDeterministicSandboxReply(scenarioId, turn - 1, trimmedMessage);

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
      model: SANDBOX_MODEL,
      messages: chatMessages,
      temperature: 0.7,
      max_tokens: 160,
      reasoning_effort: 'low',
    });

    const content = completion?.choices?.[0]?.message?.content?.trim();
    if (content && content.length > 0) {
      reply = content;
    }
  } catch {
    // Fall back cleanly to the deterministic customer reply when GROQ_API_KEY
    // is unavailable or the upstream call fails.
  }

  const fullTranscript: SandboxMessage[] = [
    ...transcriptBeforeReply,
    { role: 'customer', content: reply },
  ];

  const done = turn >= SANDBOX_MAX_TURNS;
  const scorecard = done ? scoreSandboxTranscript(scenarioId, fullTranscript) : undefined;

  return NextResponse.json(
    {
      scenarioId,
      turn,
      maxTurns: SANDBOX_MAX_TURNS,
      done,
      reply,
      ...(scorecard ? { scorecard } : {}),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
