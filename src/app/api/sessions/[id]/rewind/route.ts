import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { requireAuth, AuthError } from '@/lib/auth-api';
import { canAccessSession } from '@/lib/session-access';

interface ParentSessionRow {
  id: string;
  userId: string | null;
  orgId: string | null;
  jobTitleId: string;
  scenarioId: string;
  type: string;
}

interface MessageRow {
  role: string;
  content: string;
  timestamp: string | Date;
}

/**
 * POST /api/sessions/[id]/rewind
 * Body: { forkTurn: number }
 *
 * Creates a brand-new IN_PROGRESS simulation session forked from the first
 * `forkTurn` messages of the parent session, leaving the parent session
 * 100% immutable.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { session } = await requireAuth(request);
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

    const messages = (await sql`
      SELECT role, content, timestamp
      FROM chat_messages
      WHERE session_id = ${id}
      ORDER BY timestamp ASC, id ASC
    `) as MessageRow[];

    const forkTurn = body?.forkTurn;
    if (
      typeof forkTurn !== 'number' ||
      !Number.isInteger(forkTurn) ||
      forkTurn < 1 ||
      forkTurn > messages.length
    ) {
      return NextResponse.json(
        { error: `forkTurn must be an integer between 1 and ${messages.length}` },
        { status: 400 }
      );
    }

    const forkUserId = session.user.dbUserId ?? parent.userId;

    const createdRows = await sql`
      INSERT INTO simulation_sessions (
        id,
        user_id,
        org_id,
        job_title_id,
        scenario_id,
        type,
        status,
        started_at
      ) VALUES (
        gen_random_uuid(),
        ${forkUserId},
        ${parent.orgId},
        ${parent.jobTitleId},
        ${parent.scenarioId},
        ${parent.type},
        'IN_PROGRESS',
        NOW()
      )
      RETURNING id
    `;

    const newSessionId = createdRows[0].id as string;
    const prefixMessages = messages.slice(0, forkTurn);

    for (const msg of prefixMessages) {
      await sql`
        INSERT INTO chat_messages (id, session_id, role, content, timestamp)
        VALUES (gen_random_uuid(), ${newSessionId}, ${msg.role}, ${msg.content}, ${msg.timestamp})
      `;
    }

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
