/**
 * Shared end-of-session scoring.
 *
 * Both the chat path (`endSession` in api/chat) and the phone path (the Telnyx
 * webhook's `[RESOLVED]` branch) previously re-implemented this same sequence
 * — load criteria → gate → score → insert — independently, and the phone path
 * omitted `scoring_status` entirely, so every phone session was `null` in the
 * manager report. This module is the single source of truth so the two paths
 * cannot drift again (the recurring chat↔phone divergence in LESSONS_LEARNED).
 */

import { sql } from '@/lib/db';
import { scoreSession, type ScoringCriterion } from '@/lib/ai';
import { log, errorFields } from '@/lib/log';
import { dispatchEvent } from '@/lib/posthog';
import type { ScoreResult } from '@/types';

/** A session needs at least this many messages to be worth scoring. */
export const SCORING_MIN_TRANSCRIPT = 2;

export type ScoringStatus = 'SCORED' | 'FAILED' | 'NOT_SCORABLE';

export interface TranscriptLine {
  role: 'CUSTOMER' | 'AGENT';
  content: string;
}

export interface ScoringOutcome {
  scores: ScoreResult[];
  scoringStatus: ScoringStatus;
  /** True when the session was scorable but produced zero scores — a scoring
   * engine failure (expired credential, unparseable judge output), NOT a
   * genuinely un-scorable call. Callers surface this instead of a silent zero. */
  scoringFailed: boolean;
}

/**
 * Persist WHY a session has (or lacks) scores. `NOT_SCORABLE` (too short / no
 * criteria) and `FAILED` (engine error) are distinct so the manager report can
 * tell an engine failure apart from a genuinely un-scored call — a plain `null`
 * score cannot, which is the "managers don't trust the /10" kill-signal. Pure.
 */
export function resolveScoringStatus(scorable: boolean, scoreCount: number): ScoringStatus {
  if (!scorable) return 'NOT_SCORABLE';
  return scoreCount > 0 ? 'SCORED' : 'FAILED';
}

/**
 * Resolve the active scoring criteria for a session: the criteria linked to its
 * job title, falling back to all active criteria when the job has no explicit
 * links.
 *
 * Tenant isolation (mirrors `canReadResource`): a criterion is eligible only if
 * it is GLOBAL (`org_id IS NULL`) or belongs to the SESSION'S org. Without this,
 * the fallback branch — `SELECT … FROM criteria WHERE active = true`, with no org
 * filter — scored a real tenant's session against EVERY other tenant's private
 * criteria: their names/descriptions were sent to the judge and their
 * `criteria_id`s were written as this session's scores, which then surfaced in
 * the wrong tenant's analytics `byCriteria` breakdown (the R-043/R-072 IDOR
 * class, in the runtime scoring path).
 *
 * An ORG-LESS session (`ss.org_id IS NULL`, e.g. a self-registered user or the
 * scoring canary) keeps its prior behavior — every active criterion stays
 * eligible — because there is no tenant to leak BETWEEN; the `ss.org_id IS NULL`
 * disjunct makes the change a provable no-op for those sessions. Only a session
 * that actually belongs to a tenant is now scoped to that tenant + global.
 */
export async function loadScoringCriteria(sessionId: string): Promise<ScoringCriterion[]> {
  const linked = await sql`
    SELECT c.id, c.name, c.description, c.weight
    FROM simulation_sessions ss
    JOIN job_criteria jc ON jc.job_title_id = ss.job_title_id
    JOIN criteria c ON c.id = jc.criteria_id
    WHERE ss.id = ${sessionId} AND c.active = true
      AND (ss.org_id IS NULL OR c.org_id IS NULL OR c.org_id = ss.org_id)
  `;
  if (linked.length > 0) return linked as ScoringCriterion[];
  const all = await sql`
    SELECT c.id, c.name, c.description, c.weight
    FROM criteria c
    JOIN simulation_sessions ss ON ss.id = ${sessionId}
    WHERE c.active = true
      AND (ss.org_id IS NULL OR c.org_id IS NULL OR c.org_id = ss.org_id)
  `;
  return all as ScoringCriterion[];
}

/**
 * Insert all score rows for a session in a SINGLE round trip (was N sequential
 * Neon HTTP inserts). Uses json_to_recordset so exactly one bound parameter
 * (the JSON payload) is sent — unambiguous binding, one statement.
 */
export async function insertScoresBatch(sessionId: string, scores: ScoreResult[]): Promise<void> {
  if (scores.length === 0) return;
  const payload = JSON.stringify(
    scores.map(s => ({ criteriaId: s.criteriaId, score: s.score, feedback: s.justification }))
  );
  await sql`
    INSERT INTO scores (id, session_id, criteria_id, score, feedback, scored_at)
    SELECT gen_random_uuid(), ${sessionId}, r."criteriaId", r.score, r.feedback, NOW()
    FROM json_to_recordset(${payload}::json)
      AS r("criteriaId" text, score int, feedback text)
  `;
}

/**
 * Mark a session COMPLETED, score its transcript, persist the scores (batched)
 * and the scoring_status. Shared by the chat and phone end-of-session paths.
 *
 * The transcript is passed in (not loaded here) so each caller keeps its exact
 * prior semantics: chat scores the in-memory transcript as of the turn that
 * ended it; phone scores the freshly-loaded DB transcript.
 */
export async function finalizeAndScoreSession(
  sessionId: string,
  transcript: TranscriptLine[]
): Promise<ScoringOutcome> {
  await sql`
    UPDATE simulation_sessions
    SET status = 'COMPLETED', ended_at = NOW()
    WHERE id = ${sessionId}
  `;

  const criteria = await loadScoringCriteria(sessionId);
  const scorable = transcript.length >= SCORING_MIN_TRANSCRIPT && criteria.length > 0;

  let scores: ScoreResult[] = [];
  if (scorable) {
    try {
      scores = await scoreSession(transcript, criteria);
    } catch (err) {
      log('error', 'scoring.autoscore_failed', { sessionId, ...errorFields(err) });
    }
  }

  await insertScoresBatch(sessionId, scores);

  const scoringStatus = resolveScoringStatus(scorable, scores.length);
  const finalized = await sql`
    UPDATE simulation_sessions
    SET scoring_status = ${scoringStatus}
    WHERE id = ${sessionId}
    RETURNING user_id as "userId", org_id as "orgId", type
  `;

  // Best-effort PostHog product-event sink (#154, the sibling half of the Sentry
  // error sink). Fired ONCE per finalized session from this single shared path so
  // the chat + phone modalities can never diverge on which sessions emit the core
  // "session_scored" signal — the same reason this module exists. No-ops without
  // POSTHOG_KEY and never throws, so it cannot affect the scoring result. Keyed by
  // the session's user when known (a real person timeline) and otherwise by the
  // session id (org-less canary / self-registered run) so the event is never
  // dropped for a missing distinct id. `scoring_status`, `modality`, and
  // `scoringFailed` are the properties the manager-trust / kill-signal metrics
  // read (scored vs engine-failed vs not-scorable, per modality).
  const row = (finalized[0] ?? {}) as { userId?: string | null; orgId?: string | null; type?: string | null };
  const distinctId = typeof row.userId === 'string' && row.userId ? row.userId : `session:${sessionId}`;
  dispatchEvent('session_scored', distinctId, {
    sessionId,
    scoringStatus,
    scoreCount: scores.length,
    scorable,
    scoringFailed: scorable && scores.length === 0,
    modality: row.type ?? null,
    orgId: row.orgId ?? null,
  });

  if (row.type === 'VOICE' || row.type === 'PHONE') {
    dispatchEvent('first_voice_call_completed', distinctId, {
      sessionId,
      modality: row.type,
      scoringStatus,
      orgId: row.orgId ?? null,
    });
  }

  return { scores, scoringStatus, scoringFailed: scorable && scores.length === 0 };
}
