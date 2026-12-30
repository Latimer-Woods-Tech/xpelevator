/**
 * Transfer-Tested Verifiable Readiness Certificates — pure, Workers-safe helpers.
 *
 * Uses Web Crypto (`crypto.getRandomValues`) only; no Node built-ins or Buffer.
 */

export const CERTIFICATE_MIN_SCORE = 8.0;
export const CERTIFICATE_MIN_DISTINCT_SCENARIOS = 2;

/** Matches issued certificate codes: `XPE-XXXX-XXXX`. */
export const CERT_CODE_REGEX = /^XPE-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

/** 32-character unambiguous uppercase alphabet (excludes 0, O, 1, I). */
const CERT_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export interface CertificateEligibilitySession {
  sessionId: string;
  scenarioId: string;
  avgScore: number;
}

export interface CertificateEligibilityResult {
  eligible: boolean;
  passedDistinctScenarios: number;
  requiredDistinctScenarios: number;
  minScore: number;
  avgScore: number | null;
  qualifyingSessionIds: string[];
}

export interface CertificateRow {
  certCode?: string;
  cert_code?: string;
  holderName?: string;
  holder_name?: string;
  orgDisplayName?: string;
  org_display_name?: string;
  trackName?: string;
  track_name?: string;
  avgScore?: number | string;
  avg_score?: number | string;
  issuedAt?: Date | string;
  issued_at?: Date | string;
  [key: string]: unknown;
}

export interface PublicCertificateView {
  certCode: string;
  holderName: string;
  orgDisplayName: string;
  trackName: string;
  avgScore: number;
  issuedAt: string;
}

/**
 * Generates an unguessable certificate code of the form `XPE-XXXX-XXXX`
 * using 8 unbiased characters from a 32-char unambiguous uppercase alphabet.
 */
export function generateCertCode(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let raw = '';
  for (let i = 0; i < bytes.length; i++) {
    raw += CERT_ALPHABET[bytes[i] & 31];
  }
  return `XPE-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

/** Validates whether a candidate string matches the `XPE-XXXX-XXXX` format. */
export function isValidCertCode(code: string): boolean {
  return CERT_CODE_REGEX.test(code);
}

/**
 * Evaluates transfer-tested certificate eligibility across completed sessions.
 *
 * Deduplicates by `scenarioId` (taking the best score per distinct scenario)
 * and requires at least `CERTIFICATE_MIN_DISTINCT_SCENARIOS` distinct scenarios
 * each scoring `>= CERTIFICATE_MIN_SCORE`. Multiple passes on the same scenario
 * do not count as distinct.
 */
export function evaluateCertificateEligibility(
  sessions: CertificateEligibilitySession[]
): CertificateEligibilityResult {
  const bestByScenario = new Map<string, CertificateEligibilitySession>();

  for (const s of sessions) {
    if (!s.scenarioId || !s.sessionId || !Number.isFinite(s.avgScore)) {
      continue;
    }
    const existing = bestByScenario.get(s.scenarioId);
    if (!existing || s.avgScore > existing.avgScore) {
      bestByScenario.set(s.scenarioId, s);
    }
  }

  const qualifying: CertificateEligibilitySession[] = [];
  for (const best of bestByScenario.values()) {
    if (best.avgScore >= CERTIFICATE_MIN_SCORE) {
      qualifying.push(best);
    }
  }

  const passedDistinctScenarios = qualifying.length;
  const eligible = passedDistinctScenarios >= CERTIFICATE_MIN_DISTINCT_SCENARIOS;
  const avgScore =
    passedDistinctScenarios > 0
      ? Math.round(
          (qualifying.reduce((sum, item) => sum + item.avgScore, 0) /
            passedDistinctScenarios) *
            100
        ) / 100
      : null;

  return {
    eligible,
    passedDistinctScenarios,
    requiredDistinctScenarios: CERTIFICATE_MIN_DISTINCT_SCENARIOS,
    minScore: CERTIFICATE_MIN_SCORE,
    avgScore,
    qualifyingSessionIds: qualifying.map((item) => item.sessionId),
  };
}

/**
 * Projects a database certificate row onto its strictly public view.
 * Never exposes `userId`, `orgId`, email, internal IDs, or transcripts.
 */
export function formatPublicCertificateView(row: CertificateRow): PublicCertificateView {
  const certCode = String(row.certCode ?? row.cert_code ?? '');
  const holderName = String(row.holderName ?? row.holder_name ?? '');
  const orgDisplayName = String(row.orgDisplayName ?? row.org_display_name ?? '');
  const trackName = String(row.trackName ?? row.track_name ?? '');
  const rawScore = Number(row.avgScore ?? row.avg_score ?? 0);
  const avgScore = Number.isFinite(rawScore) ? Math.round(rawScore * 100) / 100 : 0;
  const rawIssuedAt = row.issuedAt ?? row.issued_at;
  const issuedAt =
    rawIssuedAt instanceof Date
      ? rawIssuedAt.toISOString()
      : rawIssuedAt
        ? String(rawIssuedAt)
        : '';

  return {
    certCode,
    holderName,
    orgDisplayName,
    trackName,
    avgScore,
    issuedAt,
  };
}
