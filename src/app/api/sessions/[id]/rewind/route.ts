import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { requireAuth, AuthError } from '@/lib/auth-api';
import { enforceRateLimit } from '@/lib/rate-limit';
import { canAccessSession } from '@/lib/session-access';

interface ParentSessionRow {
  id: string;
  userId: string | null;
  orgId: string | null;
  jobTitleId: string;
  scenarioId: string;
  type: string;
}

/**
 * POST /api/sessions/[id]/rewind
 * Body: { forkTurn: number }
 *
 * Atomically creates a brand-new IN_PROGRESS simulation session forked from the
 * first `forkTurn` messages of the parent session using a single Postgres CTE
 * with explicit enum casts (`"SimulationType"`, `"SessionStatus"`, `"MessageRole"`),
 * setting `user_id = session.user.id` and `db_user_id = session.user.dbUserId`
 * (matching `/api/simulations`) and leaving the parent session 100% immutable.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { session } = await requireAuth(request);

    const limited = await enforceRateLimit(request, 'session-rewind', {
      limit: 30,
      windowMs: 60_000,
    });
    if (limited) return limited;

    const { id } = await params;

    let body: { forkTurn?: unknown };
    try {
      body = (await request.json()) as { forkTurn?: unknown };
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const parentRows = await sql`
      SELECT
        id,
        user_id as "userId",
        org_id as "orgId",
        job_title_id as "jobTitleId",
        scenario_id as "scenarioId",
        type
      FROM simulation_sessions
      WHERE id = ${id}
      LIMIT 1
    `;

    if (parentRows.length === 0) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    const parent = parentRows[0] as ParentSessionRow;

    if (!canAccessSession(parent, session.user)) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    const countRows = await sql`
      SELECT COUNT(*)::int as count
      FROM chat_messages
      WHERE session_id = ${id}
    `;
    const messageCount = Number((countRows[0] as { count?: number } | undefined)?.count ?? 0);

    const forkTurn = body?.forkTurn;
    if (
      typeof forkTurn !== 'number' ||
      !Number.isInteger(forkTurn) ||
      forkTurn < 1 ||
      forkTurn > messageCount
    ) {
      return NextResponse.json(
        { error: `forkTurn must be an integer between 1 and ${messageCount}` },
        { status: 400 }
      );
    }

    // Match `/api/simulations`: `user_id` holds NextAuth `sub` (`session.user.id`)
    // so `canAccessSession` authorizes the trainee on their own fork, and
    // `db_user_id` holds the users-table UUID for reporting joins.
    const forkUserId = session.user.id;
    const forkDbUserId = session.user.dbUserId ?? null;

    // Single atomic Postgres CTE: inserts the forked session and copies the
    // first `forkTurn` messages in one implicit transaction with explicit enum casts.
    const createdRows = await sql`
      WITH forked AS (
        INSERT INTO simulation_sessions (
          id,
          user_id,
          db_user_id,
          org_id,
          job_title_id,
          scenario_id,
          type,
          status,
          started_at
        ) VALUES (
          gen_random_uuid(),
          ${forkUserId},
          ${forkDbUserId},
          ${parent.orgId},
          ${parent.jobTitleId},
          ${parent.scenarioId},
          ${parent.type}::"SimulationType",
          'IN_PROGRESS'::"SessionStatus",
          NOW()
        )
        RETURNING id
      ),
      copied AS (
        INSERT INTO chat_messages (id, session_id, role, content, timestamp)
        SELECT
          gen_random_uuid(),
          forked.id,
          src.role::"MessageRole",
          src.content,
          src.timestamp
        FROM forked
        CROSS JOIN (
          SELECT role, content, timestamp
          FROM chat_messages
          WHERE session_id = ${id}
          ORDER BY timestamp ASC, id ASC
          LIMIT ${forkTurn}
        ) AS src
        RETURNING id
      )
      SELECT id FROM forked
    `;

    const newSessionId = createdRows[0].id as string;

    return NextResponse.json(
      {
        sessionId: newSessionId,
        parentSessionId: id,
        forkTurn,
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json(
      { error: 'Failed to rewind session' },
      { status: 500 }
    );
  }
}
