/**
 * GET /api/mobile/me — Bearer-authenticated profile + XP summary for native mobile clients.
 */
import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { MobileJwtSecretError, computeMobileXpSummary, extractBearerToken, verifyMobileJwt } from '@/lib/mobile-jwt';
import { deleteOwnAccount } from '@/lib/account-deletion';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

interface UserRow {
  id: string; email: string | null; name: string | null; role: string | null;
  orgId: string | null; orgName: string | null; orgSlug: string | null; orgPlan: string | null;
}
interface XpRow {
  totalSessions: number; completedSessions: number; averageScore: number | null; lastSessionAt: string | Date | null;
}

export async function GET(request: Request) {
  const bearerToken = extractBearerToken(request.headers.get('authorization'));
  if (!bearerToken) return NextResponse.json({ error: 'Authentication required' }, { status: 401, headers: NO_STORE });

  let claims;
  try {
    claims = await verifyMobileJwt(bearerToken);
  } catch (error) {
    if (error instanceof MobileJwtSecretError) {
      console.error('[mobile/me] JWT secret misconfigured:', error.message);
      return NextResponse.json({ error: 'Mobile authentication is not configured' }, { status: 500, headers: NO_STORE });
    }
    throw error;
  }
  if (!claims) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: NO_STORE });

  try {
    const userRows = (await sql`
      SELECT u.id, u.email, u.name, u.role, u.org_id AS "orgId",
             o.name AS "orgName", o.slug AS "orgSlug", o.plan AS "orgPlan"
      FROM users u LEFT JOIN organizations o ON o.id = u.org_id
      WHERE u.id = ${claims.dbUserId ?? claims.sub}
         OR (${claims.email ?? null}::text IS NOT NULL AND u.email = ${claims.email ?? null})
      LIMIT 1
    `) as UserRow[];

    const dbUser = userRows[0] ?? null;
    const dbUserId = dbUser?.id ?? claims.dbUserId ?? null;
    const xpRows = (await sql`
      SELECT COUNT(*)::int AS "totalSessions",
             COUNT(*) FILTER (WHERE ss.status = 'COMPLETED')::int AS "completedSessions",
             ROUND(AVG(s_avg.avg_score)::numeric, 1)::float AS "averageScore",
             MAX(ss.ended_at) AS "lastSessionAt"
      FROM simulation_sessions ss
      LEFT JOIN (SELECT session_id, AVG(score) AS avg_score FROM scores GROUP BY session_id) s_avg ON s_avg.session_id = ss.id
      WHERE ss.user_id = ${claims.sub} OR (${dbUserId}::text IS NOT NULL AND ss.db_user_id = ${dbUserId})
    `) as XpRow[];

    return NextResponse.json(
      {
        user: {
          id: claims.sub,
          email: dbUser?.email ?? claims.email ?? null,
          name: dbUser?.name ?? claims.name ?? null,
          role: dbUser?.role === 'ADMIN' ? 'ADMIN' : 'MEMBER',
        },
        org: dbUser?.orgId
          ? { id: dbUser.orgId, name: dbUser.orgName, slug: dbUser.orgSlug, plan: dbUser.orgPlan ?? 'FREE' }
          : null,
        xp: computeMobileXpSummary(xpRows[0] ?? {}),
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error('[mobile/me] Failed to load mobile profile:', error);
    return NextResponse.json({ error: 'Failed to load mobile profile' }, { status: 500, headers: NO_STORE });
  }
}

export async function DELETE(request: Request) {
  const bearerToken = extractBearerToken(request.headers.get('authorization'));
  if (!bearerToken) return NextResponse.json({ error: 'Authentication required' }, { status: 401, headers: NO_STORE });

  let claims;
  try {
    claims = await verifyMobileJwt(bearerToken);
  } catch (error) {
    if (error instanceof MobileJwtSecretError) {
      return NextResponse.json({ error: 'Mobile authentication is not configured' }, { status: 500, headers: NO_STORE });
    }
    throw error;
  }
  if (!claims) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: NO_STORE });

  try {
    const userRows = (await sql`
      SELECT id, org_id AS "orgId"
      FROM users
      WHERE id = ${claims.dbUserId ?? claims.sub}
         OR (${claims.email ?? null}::text IS NOT NULL AND email = ${claims.email ?? null})
      LIMIT 1
    `) as Array<{ id: string; orgId: string | null }>;

    const dbUser = userRows[0] ?? null;
    if (!dbUser) {
      return NextResponse.json({ error: 'Account not found or already deleted' }, { status: 401, headers: NO_STORE });
    }

    const receipt = await deleteOwnAccount({
      userId: claims.sub,
      dbUserId: dbUser.id,
      email: claims.email ?? null,
      orgId: dbUser.orgId,
    });
    return NextResponse.json({ deleted: true, ...receipt }, { headers: NO_STORE });
  } catch (error) {
    console.error('[mobile/me] Failed to delete mobile account:', error);
    return NextResponse.json({ error: 'Failed to delete account' }, { status: 500, headers: NO_STORE });
  }
}
