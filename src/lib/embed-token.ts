/**
 * Embeddable Practice Widget — stateless Web Crypto HMAC-SHA256 turn-state tokens
 * and built-in scenario catalog lookup.
 *
 * Pure, Cloudflare Workers-safe module: uses Web Crypto (`crypto.subtle`),
 * `TextEncoder`/`TextDecoder`, and `Uint8Array` only — zero Node built-ins,
 * zero `Buffer`, zero `process.env`.
 */

import {
  SCENARIO_PACKS,
  type PackScenario,
  type ScenarioDifficulty,
  type ScenarioPack,
} from '@/lib/scenario-packs';
import { getPublicSandboxScenarios } from '@/lib/sandbox';

export const EMBED_MAX_TURNS = 3;
export const EMBED_MAX_MESSAGE_CHARS = 1000;
export const EMBED_STATE_TTL_MS = 30 * 60 * 1000; // 30 minutes

const EMBED_STATE_PURPOSE = 'embed-state';
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface EmbedTurnMessage {
  role: 'customer' | 'user';
  content: string;
}

export interface SignedEmbedState {
  typ: 'embed-state';
  scenarioId: string;
  turnCount: number;
  history: EmbedTurnMessage[];
  exp: number;
}

export interface MatchedEmbedScenario {
  /** Canonical identifier (`scenario.key`). */
  id: string;
  pack: ScenarioPack;
  scenario: PackScenario;
  index: number;
}

export interface PublicEmbedScenario {
  id: string;
  packId: string;
  packName: string;
  title: string;
  difficulty: ScenarioDifficulty;
  customerRole: string;
  openingPrompt: string;
}

function b64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64UrlDecode(input: string): Uint8Array | null {
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padLen = (4 - (input.length % 4)) % 4;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function signPayload(payloadB64: string, secret: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    textEncoder.encode(`${EMBED_STATE_PURPOSE}:${payloadB64}`)
  );
  return new Uint8Array(sig);
}

function constantTimeBytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function isValidHistory(history: unknown): history is EmbedTurnMessage[] {
  if (!Array.isArray(history)) return false;
  for (const item of history) {
    if (typeof item !== 'object' || item === null) return false;
    const rec = item as Record<string, unknown>;
    if (rec.role !== 'customer' && rec.role !== 'user') return false;
    if (typeof rec.content !== 'string') return false;
  }
  return true;
}

/**
 * Cryptographically bind embed practice turn history to `(scenarioId, turnCount)`
 * using HMAC-SHA256 with the `embed-state:` domain separation prefix.
 */
export async function signEmbedState(
  input: {
    scenarioId: string;
    turnCount: number;
    history: EmbedTurnMessage[];
  },
  secret: string,
  nowMs: number = Date.now()
): Promise<string> {
  const payload: SignedEmbedState = {
    typ: EMBED_STATE_PURPOSE,
    scenarioId: input.scenarioId,
    turnCount: input.turnCount,
    history: input.history,
    exp: nowMs + EMBED_STATE_TTL_MS,
  };
  const payloadB64 = b64UrlEncode(textEncoder.encode(JSON.stringify(payload)));
  const sig = await signPayload(payloadB64, secret);
  return `${payloadB64}.${b64UrlEncode(sig)}`;
}

/**
 * Verify a server-issued embed state token (constant-time HMAC + expiry + typ + scenarioId).
 */
export async function verifyEmbedState(
  token: string,
  secret: string,
  expectedScenarioId: string,
  nowMs: number = Date.now()
): Promise<SignedEmbedState | null> {
  if (!token || !secret || !expectedScenarioId) return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [payloadB64, sigB64] = parts;

  const actualSig = b64UrlDecode(sigB64);
  if (!actualSig) return null;

  try {
    const expectedSig = await signPayload(payloadB64, secret);
    if (!constantTimeBytesEqual(expectedSig, actualSig)) return null;

    const payloadBytes = b64UrlDecode(payloadB64);
    if (!payloadBytes) return null;

    const parsed = JSON.parse(textDecoder.decode(payloadBytes)) as Partial<SignedEmbedState>;
    if (
      parsed.typ !== EMBED_STATE_PURPOSE ||
      parsed.scenarioId !== expectedScenarioId ||
      typeof parsed.turnCount !== 'number' ||
      !Number.isInteger(parsed.turnCount) ||
      parsed.turnCount < 0 ||
      parsed.turnCount > EMBED_MAX_TURNS ||
      typeof parsed.exp !== 'number' ||
      nowMs > parsed.exp ||
      !isValidHistory(parsed.history)
    ) {
      return null;
    }

    return parsed as SignedEmbedState;
  } catch {
    return null;
  }
}

function slugifyTitle(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Look up a built-in scenario from `SCENARIO_PACKS` by:
 *   1. Exact `scenario.key` (e.g., `surprise-invoice`)
 *   2. `<packId>:<scenario.key>` (e.g., `saas-support-essentials:surprise-invoice`)
 *   3. `<packId>:<0-based-index>` (e.g., `saas-support-essentials:1`)
 *   4. Slugified `scenario.name` (e.g., `the-invoice-doubled-this-month`)
 */
export function findEmbedScenario(rawScenarioId: string): MatchedEmbedScenario | null {
  const query = rawScenarioId.trim().toLowerCase();
  if (!query) return null;

  const colonIdx = query.indexOf(':');
  if (colonIdx > 0) {
    const packId = query.slice(0, colonIdx);
    const sub = query.slice(colonIdx + 1);
    const pack = SCENARIO_PACKS.find((p) => p.id.toLowerCase() === packId);
    if (!pack) return null;

    // `<packId>:<index>`
    if (/^\d+$/.test(sub)) {
      const idx = Number.parseInt(sub, 10);
      if (idx >= 0 && idx < pack.scenarios.length) {
        const scenario = pack.scenarios[idx];
        return { id: scenario.key, pack, scenario, index: idx };
      }
      return null;
    }

    // `<packId>:<key>`
    const byKeyIdx = pack.scenarios.findIndex((s) => s.key.toLowerCase() === sub);
    if (byKeyIdx !== -1) {
      const scenario = pack.scenarios[byKeyIdx];
      return { id: scenario.key, pack, scenario, index: byKeyIdx };
    }
    return null;
  }

  // Exact `scenario.key` across all packs
  for (const pack of SCENARIO_PACKS) {
    for (let i = 0; i < pack.scenarios.length; i++) {
      const scenario = pack.scenarios[i];
      if (scenario.key.toLowerCase() === query) {
        return { id: scenario.key, pack, scenario, index: i };
      }
    }
  }

  // Slugified `scenario.name` across all packs
  for (const pack of SCENARIO_PACKS) {
    for (let i = 0; i < pack.scenarios.length; i++) {
      const scenario = pack.scenarios[i];
      if (slugifyTitle(scenario.name) === query) {
        return { id: scenario.key, pack, scenario, index: i };
      }
    }
  }

  // Public homepage sandbox slugs (`angry-churn`, `price-shock`, `skeptical-client`)
  const publicSandbox = getPublicSandboxScenarios();
  const sbIdx = publicSandbox.findIndex(
    (s) => s.id.toLowerCase() === query || slugifyTitle(s.label) === query
  );
  if (sbIdx !== -1) {
    const sb = publicSandbox[sbIdx];
    const syntheticScenario: PackScenario = {
      key: sb.id,
      name: sb.label,
      type: 'CHAT',
      summary: sb.context,
      script: {
        customerPersona: `${sb.customerName}, ${sb.customerRole}. ${sb.context}`,
        customerObjective: 'Push back realistically until the rep takes clear ownership and proposes a concrete next step.',
        difficulty: 'hard',
        hints: [],
        openingLine: sb.openingLine,
      },
    };
    const syntheticPack: ScenarioPack = {
      id: 'public-sandbox',
      name: 'Live Challenge Scenarios',
      vertical: sb.badge,
      jobTitle: { name: sb.customerRole, description: sb.context },
      description: sb.context,
      scenarios: [syntheticScenario],
    };
    return {
      id: sb.id,
      pack: syntheticPack,
      scenario: syntheticScenario,
      index: sbIdx,
    };
  }

  return null;
}

/**
 * Strip hidden script mechanics (persona, objective, hints) and return only
 * public-safe metadata for the embeddable practice widget (R-021).
 */
export function toPublicEmbedScenario(matched: MatchedEmbedScenario): PublicEmbedScenario {
  const { pack, scenario } = matched;
  return {
    id: matched.id,
    packId: pack.id,
    packName: pack.name,
    title: scenario.name,
    difficulty: scenario.script.difficulty,
    customerRole: `Customer (${pack.vertical})`,
    openingPrompt: scenario.script.openingLine?.trim() || scenario.summary,
  };
}

/**
 * Deterministic in-character fallback reply when the live language model is
 * unavailable. Stays realistic, plain-English, and never leaks internal errors.
 */
export function getDeterministicEmbedReply(
  difficulty: ScenarioDifficulty,
  turnNumber: number
): string {
  if (turnNumber <= 1) {
    if (difficulty === 'hard') {
      return "I hear what you're saying, but that still doesn't fix what happened. What are you actually going to do next?";
    }
    if (difficulty === 'easy') {
      return 'Thanks for looking into that. Can you walk me through the exact next step so I know what to expect?';
    }
    return "Okay, I appreciate you checking on it. Still, I want to be sure I understand what happens from here—can you be specific?";
  }

  if (turnNumber === 2) {
    if (difficulty === 'hard') {
      return "Alright, that's clearer than before. If I go along with that, how soon will I see a real update?";
    }
    return 'That makes sense. Give me the timeline and who owns the follow-up so I know this will not slip.';
  }

  if (difficulty === 'hard') {
    return "Fair enough—you owned it and gave me a clear plan. I'll hold you to that follow-up.";
  }
  return 'Thanks for taking the time to sort this out clearly. I feel much better about the next steps now.';
}
