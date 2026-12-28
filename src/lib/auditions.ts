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
