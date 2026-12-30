/**
 * Self-service account & personal data deletion (Apple Guideline 5.1.1(v) &
 * Google Play Account Deletion Policy).
 *
 * Deletes ONLY the authenticated caller's own simulation messages, scores,
 * simulation sessions, readiness certificates, and `users` row in a single
 * atomic Postgres CTE, appending an anonymized `account.self_deleted` record
 * to `audit_log` (no email or PII retained).
 *
 * Never deletes shared `organizations`, `scenarios`, `job_titles`, or `criteria`
 * owned by a multi-user workspace.
 */
import { sql } from '@/lib/db';

export interface DeleteAccountTarget {
  userId: string;
  dbUserId?: string | null;
  email?: string | null;
  orgId?: string | null;
}

export interface DeleteAccountReceipt {
  deletedSessions: number;
  deletedCertificates: number;
  deletedUserRow: boolean;
}

export async function deleteOwnAccount(
  target: DeleteAccountTarget
): Promise<DeleteAccountReceipt> {
  const userId = target.userId.trim();
  if (!userId) {
    throw new Error('Authenticated userId is required for account deletion');
  }

  const dbUserId = target.dbUserId?.trim() || null;
  const email = target.email?.trim().toLowerCase() || null;
  const orgId = target.orgId?.trim() || null;

  const rows = (await sql`
    WITH target_user AS (
      SELECT id
      FROM users
      WHERE id = ${dbUserId ?? userId}
         OR (${email}::text IS NOT NULL AND LOWER(email) = ${email})
      LIMIT 1
    ),
    target_sessions AS (
      SELECT id
      FROM simulation_sessions
      WHERE user_id = ${userId}
         OR (${dbUserId}::text IS NOT NULL AND db_user_id = ${dbUserId})
         OR db_user_id IN (SELECT id FROM target_user)
    ),
    del_messages AS (
      DELETE FROM chat_messages
      WHERE session_id IN (SELECT id FROM target_sessions)
      RETURNING id
    ),
    del_scores AS (
      DELETE FROM scores
      WHERE session_id IN (SELECT id FROM target_sessions)
      RETURNING id
    ),
    del_sessions AS (
      DELETE FROM simulation_sessions
      WHERE id IN (SELECT id FROM target_sessions)
      RETURNING id
    ),
    del_certs AS (
      DELETE FROM readiness_certificates
      WHERE user_id = ${userId}
         OR (${dbUserId}::text IS NOT NULL AND user_id = ${dbUserId})
         OR user_id IN (SELECT id FROM target_user)
      RETURNING id
    ),
    del_user AS (
      DELETE FROM users
      WHERE id IN (SELECT id FROM target_user)
      RETURNING id
    ),
    audited AS (
      INSERT INTO audit_log (
        id, action, actor_user_id, actor_email, org_id,
        target_type, target_id, metadata, created_at
      )
      VALUES (
        gen_random_uuid()::text,
        'account.self_deleted',
        NULL,
        NULL,
        ${orgId},
        'user',
        ${dbUserId ?? userId},
        jsonb_build_object(
          'selfService', true
        ),
        NOW()
      )
      RETURNING id
    )
    SELECT
      (SELECT COUNT(*)::int FROM del_sessions) AS "deletedSessions",
      (SELECT COUNT(*)::int FROM del_certs)    AS "deletedCertificates",
      EXISTS(SELECT 1 FROM del_user)           AS "deletedUserRow"
  `) as Array<{
    deletedSessions?: number;
    deletedCertificates?: number;
    deletedUserRow?: boolean;
  }>;

  const summary = rows[0] ?? {};
  return {
    deletedSessions: Number(summary.deletedSessions ?? 0),
    deletedCertificates: Number(summary.deletedCertificates ?? 0),
    deletedUserRow: Boolean(summary.deletedUserRow),
  };
}
