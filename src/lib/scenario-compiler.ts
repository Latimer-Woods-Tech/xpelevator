/**
 * Pure, Cloudflare Workers-safe pedagogical scenario compiler.
 *
 * Converts a PII-redacted playbook, objection guide, or call transcript into a
 * structured practice scenario draft with weighted scoring criteria, a
 * realistic customer opening line, and hidden background hints.
 */

import type { ChatMessage } from './groq-fetch';

export type ScenarioDifficulty = 'easy' | 'medium' | 'hard';
export type ScenarioModality = 'CHAT' | 'VOICE' | 'PHONE';

export interface CompiledScenarioCriterion {
  name: string;
  description: string;
  weight: number;
}

export interface CompiledScenarioDraft {
  name: string;
  description: string;
  difficulty: ScenarioDifficulty;
  type: ScenarioModality;
  learningObjective: string;
  openingLine: string;
  script: {
    persona: string;
    objective: string;
    hints: string[];
  };
  criteria: CompiledScenarioCriterion[];
}

export interface CompileScenarioOptions {
  vertical?: string;
  modality?: ScenarioModality;
  difficulty?: ScenarioDifficulty;
}

const VALID_DIFFICULTIES = new Set<ScenarioDifficulty>(['easy', 'medium', 'hard']);
const VALID_MODALITIES = new Set<ScenarioModality>(['CHAT', 'VOICE', 'PHONE']);

/**
 * Remove standalone "AI" tokens from user-facing copy while keeping spacing tidy.
 */
export function stripStandaloneAi(text: string): string {
  return text
    .replace(/\bAI\b-?/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .trim();
}

/**
 * Normalize criteria weights to positive integers that sum to exactly 100.
 */
export function normalizeCriteriaWeights(
  criteria: CompiledScenarioCriterion[]
): CompiledScenarioCriterion[] {
  const cleaned = criteria
    .map((c) => ({
      name: stripStandaloneAi(c.name || '').trim(),
      description: stripStandaloneAi(c.description || '').trim(),
      weight: Number.isFinite(c.weight) && c.weight > 0 ? c.weight : 1,
    }))
    .filter((c) => c.name.length > 0);

  if (cleaned.length === 0) {
    return [
      {
        name: 'Empathy & De-escalation',
        description: 'Acknowledges the customer concern calmly before moving to policy.',
        weight: 35,
      },
      {
        name: 'Discovery & Policy Accuracy',
        description: 'Asks clarifying questions and explains options accurately.',
        weight: 35,
      },
      {
        name: 'Clear Resolution & Next Steps',
        description: 'Confirms the agreed resolution and sets clear expectations.',
        weight: 30,
      },
    ];
  }

  const totalRaw = cleaned.reduce((sum, c) => sum + c.weight, 0);
  const exact = cleaned.map((c) => (c.weight / totalRaw) * 100);
  const floored = exact.map((v) => Math.max(1, Math.floor(v)));
  let remainder = 100 - floored.reduce((sum, v) => sum + v, 0);

  if (remainder > 0) {
    const order = exact
      .map((v, idx) => ({ idx, frac: v - Math.floor(v) }))
      .sort((a, b) => b.frac - a.frac);
    let cursor = 0;
    while (remainder > 0) {
      floored[order[cursor % order.length].idx] += 1;
      remainder -= 1;
      cursor += 1;
    }
  } else if (remainder < 0) {
    const order = floored
      .map((v, idx) => ({ idx, val: v }))
      .sort((a, b) => b.val - a.val);
    let cursor = 0;
    while (remainder < 0) {
      const targetIdx = order[cursor % order.length].idx;
      if (floored[targetIdx] > 1) {
        floored[targetIdx] -= 1;
        remainder += 1;
      }
      cursor += 1;
    }
  }

  return cleaned.map((c, idx) => ({
    ...c,
    weight: floored[idx],
  }));
}

function sanitizeDraft(draft: CompiledScenarioDraft): CompiledScenarioDraft {
  return {
    name: stripStandaloneAi(draft.name) || 'Customer Conversation Practice',
    description:
      stripStandaloneAi(draft.description) ||
      'Practice handling a realistic customer conversation based on your team playbook.',
    difficulty: VALID_DIFFICULTIES.has(draft.difficulty) ? draft.difficulty : 'medium',
    type: VALID_MODALITIES.has(draft.type) ? draft.type : 'CHAT',
    learningObjective:
      stripStandaloneAi(draft.learningObjective) ||
      'Listen actively, follow policy accurately, and guide the customer to a clear resolution.',
    openingLine:
      stripStandaloneAi(draft.openingLine) ||
      'Hi, I need help sorting out an issue with my account right away.',
    script: {
      persona:
        stripStandaloneAi(draft.script.persona) ||
        'A busy customer looking for a clear, trustworthy resolution.',
      objective:
        stripStandaloneAi(draft.script.objective) ||
        'Get a fair, concrete resolution without being passed around.',
      hints: draft.script.hints
        .map((h) => stripStandaloneAi(h))
        .filter((h) => h.length > 0),
    },
    criteria: normalizeCriteriaWeights(draft.criteria),
  };
}

function extractTopicTitle(redactedText: string): string {
  const lines = redactedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const firstLine = (lines[0] ?? '')
    .replace(/^(?:playbook|script|guide|transcript|scenario)\s*:\s*/i, '')
    .replace(/\[REDACTED_[A-Z]+\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  const cleaned = stripStandaloneAi(firstLine);
  if (cleaned.length >= 6 && cleaned.length <= 72) {
    return cleaned;
  }
  if (cleaned.length > 72) {
    return `${cleaned.slice(0, 69).trim()}...`;
  }
  return 'Customer Objection & Resolution Practice';
}

function extractOpeningLine(redactedText: string, topic: string): string {
  const quotedCustomer = redactedText.match(
    /(?:customer|caller|client)\s*:\s*["“]([^"”\n]{12,220})["”]/i
  );
  if (quotedCustomer?.[1]) {
    return stripStandaloneAi(quotedCustomer[1]);
  }

  const spokenCustomer = redactedText.match(
    /(?:customer|caller|client)\s*:\s*([^\n]{12,200})/i
  );
  if (spokenCustomer?.[1]) {
    return stripStandaloneAi(spokenCustomer[1].replace(/^["“]|["”]$/g, ''));
  }

  const lower = redactedText.toLowerCase();
  if (lower.includes('refund') || lower.includes('renewal') || lower.includes('charge')) {
    return 'Hi, I just noticed an unexpected charge on my account and I want to know how we can fix it today.';
  }
  if (lower.includes('late') || lower.includes('shipping') || lower.includes('delivery')) {
    return 'Hi, my order is past the promised delivery date and I still have not received an update.';
  }
  if (lower.includes('cancel') || lower.includes('price') || lower.includes('discount')) {
    return 'I am thinking about canceling my plan because the current pricing does not feel worth it.';
  }

  return `Hi, I am reaching out about ${topic.toLowerCase()} and I need a clear answer on what happens next.`;
}

function extractHints(redactedText: string): string[] {
  const bulletLines = redactedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^[-*•\d.)]+\s+/.test(l))
    .map((l) =>
      stripStandaloneAi(
        l
          .replace(/^[-*•\d.)]+\s+/, '')
          .replace(/\[REDACTED_[A-Z]+\]/g, 'on file')
      )
    )
    .filter((l) => l.length >= 10 && l.length <= 180);

  if (bulletLines.length >= 2) {
    return bulletLines.slice(0, 4);
  }

  const sentences = redactedText
    .replace(/\[REDACTED_[A-Z]+\]/g, 'on file')
    .split(/(?<=[.!?])\s+/)
    .map((s) => stripStandaloneAi(s.trim()))
    .filter((s) => s.length >= 15 && s.length <= 180);

  const hints = sentences.slice(0, 3);
  while (hints.length < 2) {
    hints.push(
      hints.length === 0
        ? 'The customer expects empathy first before hearing policy details.'
        : 'The customer will agree once given a clear, concrete next step and timeline.'
    );
  }
  return hints;
}

/**
 * Deterministic offline compiler. Always returns a valid, structured draft
 * with 3 weighted criteria summing to 100, a realistic opening line, and
 * hidden background hints.
 */
export function compileScenarioDeterministic(
  redactedText: string,
  opts: CompileScenarioOptions = {}
): CompiledScenarioDraft {
  const difficulty: ScenarioDifficulty =
    opts.difficulty && VALID_DIFFICULTIES.has(opts.difficulty)
      ? opts.difficulty
      : 'medium';
  const modality: ScenarioModality =
    opts.modality && VALID_MODALITIES.has(opts.modality)
      ? opts.modality
      : 'CHAT';
  const verticalPrefix = opts.vertical?.trim()
    ? `${stripStandaloneAi(opts.vertical.trim())}: `
    : '';

  const topic = extractTopicTitle(redactedText);
  const openingLine = extractOpeningLine(redactedText, topic);
  const hints = extractHints(redactedText);

  const toneByDifficulty: Record<ScenarioDifficulty, string> = {
    easy: 'polite and cooperative, looking for a quick, clear answer',
    medium: 'mildly frustrated and cautious, needing reassurance before agreeing',
    hard: 'visibly upset and skeptical, pushing back until every concern is addressed',
  };

  return sanitizeDraft({
    name: `${verticalPrefix}${topic}`.slice(0, 80),
    description: `Practice handling ${topic.toLowerCase()} with clear discovery, empathy, and policy-backed resolution.`,
    difficulty,
    type: modality,
    learningObjective: `Demonstrate calm de-escalation, accurate policy explanation, and concrete next steps during ${topic.toLowerCase()}.`,
    openingLine,
    script: {
      persona: `A customer who is ${toneByDifficulty[difficulty]} regarding ${topic.toLowerCase()}.`,
      objective: `Reach a fair, specific resolution for ${topic.toLowerCase()} with a clear timeline.`,
      hints,
    },
    criteria: [
      {
        name: 'Empathy & De-escalation',
        description:
          'Acknowledges the customer perspective calmly before jumping into policy or defense.',
        weight: 35,
      },
      {
        name: 'Discovery & Policy Accuracy',
        description:
          'Clarifies key facts and communicates the playbook options accurately without jargon.',
        weight: 35,
      },
      {
        name: 'Resolution & Next Steps',
        description:
          'Offers a concrete path forward and confirms the customer understands the timeline.',
        weight: 30,
      },
    ],
  });
}

function extractJsonObject(raw: string): string | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  return candidate.slice(start, end + 1);
}

/**
 * Safely parse model JSON output into a CompiledScenarioDraft, normalizing
 * criteria weights to 100, stripping standalone "AI" tokens, and falling back
 * cleanly on malformed or incomplete output.
 */
export function parseCompiledScenarioJson(
  rawJson: string,
  fallback: CompiledScenarioDraft
): CompiledScenarioDraft {
  const safeFallback = sanitizeDraft(fallback);
  const extracted = extractJsonObject(rawJson);
  if (!extracted) return safeFallback;

  let parsed: unknown;
  try {
    parsed = JSON.parse(extracted);
  } catch {
    return safeFallback;
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return safeFallback;
  }

  const obj = parsed as Record<string, unknown>;
  const rawScript =
    typeof obj.script === 'object' && obj.script !== null && !Array.isArray(obj.script)
      ? (obj.script as Record<string, unknown>)
      : {};

  const rawHints = Array.isArray(rawScript.hints)
    ? rawScript.hints
        .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
        .map((h) => h.trim())
    : [];

  const rawCriteria = Array.isArray(obj.criteria)
    ? obj.criteria
        .filter((c): c is Record<string, unknown> => typeof c === 'object' && c !== null)
        .map((c) => ({
          name: typeof c.name === 'string' ? c.name.trim() : '',
          description: typeof c.description === 'string' ? c.description.trim() : '',
          weight: typeof c.weight === 'number' ? c.weight : Number(c.weight) || 1,
        }))
        .filter((c) => c.name.length > 0)
    : [];

  const pickString = (val: unknown, fb: string): string =>
    typeof val === 'string' && val.trim().length > 0 ? val.trim() : fb;

  const difficulty =
    typeof obj.difficulty === 'string' &&
    VALID_DIFFICULTIES.has(obj.difficulty as ScenarioDifficulty)
      ? (obj.difficulty as ScenarioDifficulty)
      : safeFallback.difficulty;

  const type =
    typeof obj.type === 'string' && VALID_MODALITIES.has(obj.type as ScenarioModality)
      ? (obj.type as ScenarioModality)
      : safeFallback.type;

  return sanitizeDraft({
    name: pickString(obj.name, safeFallback.name),
    description: pickString(obj.description, safeFallback.description),
    difficulty,
    type,
    learningObjective: pickString(obj.learningObjective, safeFallback.learningObjective),
    openingLine: pickString(obj.openingLine, safeFallback.openingLine),
    script: {
      persona: pickString(rawScript.persona, safeFallback.script.persona),
      objective: pickString(rawScript.objective, safeFallback.script.objective),
      hints: rawHints.length > 0 ? rawHints : safeFallback.script.hints,
    },
    criteria: rawCriteria.length > 0 ? rawCriteria : safeFallback.criteria,
  });
}

/**
 * Build chat messages for compiling a PII-redacted source document into a
 * structured practice scenario draft.
 */
export function buildCompilerMessages(
  redactedText: string,
  opts: CompileScenarioOptions = {}
): ChatMessage[] {
  const modality = opts.modality ?? 'CHAT';
  const difficulty = opts.difficulty ?? 'medium';
  const vertical = opts.vertical?.trim() || 'General Customer Operations';

  return [
    {
      role: 'system',
      content: [
        'You compile redacted playbooks, objection guides, and call transcripts into realistic employee practice scenarios.',
        'Return ONLY valid JSON matching this exact shape:',
        '{"name":"string","description":"string","difficulty":"easy|medium|hard","type":"CHAT|VOICE|PHONE","learningObjective":"string","openingLine":"string","script":{"persona":"string","objective":"string","hints":["string"]},"criteria":[{"name":"string","description":"string","weight":35}]}',
        'Rules:',
        '- Provide exactly 3 criteria whose integer weights sum to 100.',
        '- Write in plain 8th-grade operator English.',
        '- Never use the standalone word "AI" in any field.',
        '- Never invent personal details; preserve any [REDACTED_*] markers as generic context.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        `Vertical: ${vertical}`,
        `Target modality: ${modality}`,
        `Target difficulty: ${difficulty}`,
        'Redacted source material:',
        redactedText,
      ].join('\n\n'),
    },
  ];
}
