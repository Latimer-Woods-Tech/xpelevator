/**
 * Pre-Hire Audition Links — pure, Cloudflare Workers-safe helpers.
 *
 * Uses Web Crypto (`crypto.getRandomValues`) only — zero Node built-ins or `Buffer`.
 */

import { getPublicSandboxScenarios, type SandboxScenarioId } from '@/lib/sandbox';

export interface AuditionCreateInput {
  title: string;
  roleName: string;
  scenarioId: SandboxScenarioId;
  orgId?: string;
}

export type AuditionCreateValidation =
  | { ok: true; data: AuditionCreateInput }
  | { ok: false; error: string };

export interface AuditionSubmissionSortable {
  overallScore: number;
  completedAt: string | Date;
}

/**
 * Generates a URL-safe audition slug with a 6-character random hex suffix
 * using Web Crypto (`crypto.getRandomValues`).
 */
export function generateAuditionSlug(title: string): string {
  const base = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');

  const bytes = new Uint8Array(3);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

  return `${base || 'audition'}-${hex}`;
}

/**
 * Validates the payload for creating a new audition campaign.
 * - `title`: 3..120 chars
 * - `roleName`: 2..80 chars
 * - `scenarioId`: must match an id from `getPublicSandboxScenarios()`
 * - `orgId`: optional non-empty string
 */
export function validateAuditionCreateInput(body: unknown): AuditionCreateValidation {
  if (typeof body !== 'object' || body === null) {
    return { ok: false, error: 'Request body must be a JSON object' };
  }

  const record = body as Record<string, unknown>;

  if (typeof record.title !== 'string') {
    return { ok: false, error: 'title is required' };
  }
  const title = record.title.trim();
  if (title.length < 3 || title.length > 120) {
    return { ok: false, error: 'title must be between 3 and 120 characters' };
  }

  if (typeof record.roleName !== 'string') {
    return { ok: false, error: 'roleName is required' };
  }
  const roleName = record.roleName.trim();
  if (roleName.length < 2 || roleName.length > 80) {
    return { ok: false, error: 'roleName must be between 2 and 80 characters' };
  }

  if (typeof record.scenarioId !== 'string') {
    return { ok: false, error: 'scenarioId is required' };
  }
  const publicScenarios = getPublicSandboxScenarios();
  const matchedScenario = publicScenarios.find((s) => s.id === record.scenarioId);
  if (!matchedScenario) {
    return { ok: false, error: 'scenarioId must match a valid audition scenario' };
  }

  let orgId: string | undefined;
  if (record.orgId !== undefined && record.orgId !== null && record.orgId !== '') {
    if (typeof record.orgId !== 'string' || record.orgId.trim().length === 0) {
      return { ok: false, error: 'orgId must be a non-empty string when provided' };
    }
    orgId = record.orgId.trim();
  }

  return {
    ok: true,
    data: {
      title,
      roleName,
      scenarioId: matchedScenario.id,
      ...(orgId ? { orgId } : {}),
    },
  };
}

function toTimestamp(value: string | Date): number {
  const ts = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isNaN(ts) ? 0 : ts;
}

/**
 * Ranks audition submissions by `overallScore` DESC, breaking ties by
 * `completedAt` ASC (earlier completion wins), and attaches `rank: 1..N`.
 */
export function rankAuditionSubmissions<T extends AuditionSubmissionSortable>(
  rows: readonly T[]
): Array<T & { rank: number }> {
  const sorted = [...rows].sort((a, b) => {
    if (b.overallScore !== a.overallScore) {
      return b.overallScore - a.overallScore;
    }
    return toTimestamp(a.completedAt) - toTimestamp(b.completedAt);
  });

  return sorted.map((row, idx) => ({
    ...row,
    rank: idx + 1,
  }));
}

/** Basic RFC-compatible email sanity check for candidate intake. */
export function isValidCandidateEmail(email: string): boolean {
  const trimmed = email.trim();
  if (trimmed.length < 5 || trimmed.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

/**
 * Neutralize spreadsheet formula injection (CWE-1236) in exported CSV cells.
 * Any cell whose trimmed-leading value begins with `=`, `+`, `-`, `@`, `\t`,
 * or `\r` is prefixed with a single quote `'` so Excel/Sheets renders it as
 * plain text rather than executing a formula.
 */
export function sanitizeCsvCell(value: string): string {
  if (!value) return '';
  if (/^[\t\r ]*[=+\-@\t\r]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

// ─── Signed Audition Turn State (HMAC-SHA256 via Web Crypto) ─────────────────

export const AUDITION_STATE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const AUDITION_STATE_PURPOSE = 'audition-state';
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface AuditionTurnMessage {
  role: 'customer' | 'user';
  content: string;
}

export interface SignedAuditionState {
  typ: 'audition-state';
  slug: string;
  candidateEmail: string;
  turn: number;
  history: AuditionTurnMessage[];
  exp: number;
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

async function signStatePayload(payloadB64: string, secret: string): Promise<Uint8Array> {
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
    textEncoder.encode(`${AUDITION_STATE_PURPOSE}:${payloadB64}`)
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

/**
 * Cryptographically bind server-verified audition turn history to `(slug, candidateEmail, turn)`.
 */
export async function signAuditionState(
  input: {
    slug: string;
    candidateEmail: string;
    turn: number;
    history: AuditionTurnMessage[];
  },
  secret: string,
  nowMs: number = Date.now()
): Promise<string> {
  const payload: SignedAuditionState = {
    typ: AUDITION_STATE_PURPOSE,
    slug: input.slug,
    candidateEmail: input.candidateEmail.trim().toLowerCase(),
    turn: input.turn,
    history: input.history,
    exp: nowMs + AUDITION_STATE_TTL_MS,
  };
  const payloadB64 = b64UrlEncode(textEncoder.encode(JSON.stringify(payload)));
  const sig = await signStatePayload(payloadB64, secret);
  return `${payloadB64}.${b64UrlEncode(sig)}`;
}

/**
 * Verify a server-issued audition state token (constant-time HMAC + expiry + purpose + binding).
 */
export async function verifyAuditionState(
  token: string,
  secret: string,
  expectedSlug: string,
  expectedEmail: string,
  nowMs: number = Date.now()
): Promise<SignedAuditionState | null> {
  if (!token || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [payloadB64, sigB64] = parts;

  const actualSig = b64UrlDecode(sigB64);
  if (!actualSig) return null;

  try {
    const expectedSig = await signStatePayload(payloadB64, secret);
    if (!constantTimeBytesEqual(expectedSig, actualSig)) return null;

    const payloadBytes = b64UrlDecode(payloadB64);
    if (!payloadBytes) return null;

    const parsed = JSON.parse(textDecoder.decode(payloadBytes)) as Partial<SignedAuditionState>;
    if (
      parsed.typ !== AUDITION_STATE_PURPOSE ||
      parsed.slug !== expectedSlug ||
      parsed.candidateEmail !== expectedEmail.trim().toLowerCase() ||
      typeof parsed.turn !== 'number' ||
      !Number.isInteger(parsed.turn) ||
      parsed.turn < 1 ||
      typeof parsed.exp !== 'number' ||
      nowMs > parsed.exp ||
      !Array.isArray(parsed.history)
    ) {
      return null;
    }

    return parsed as SignedAuditionState;
  } catch {
    return null;
  }
}
