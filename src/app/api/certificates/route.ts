import { NextResponse } from 'next/server';
import { AuthError, requireAuth } from '@/lib/auth-api';
import { sql } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import {
  evaluateCertificateEligibility,
  formatPublicCertificateView,
  generateCertCode,
  type CertificateRow,
} from '@/lib/certificates';
import { errorFields, log, requestIdFrom } from '@/lib/log';
import { dispatchOrgWebhookEvent } from '@/lib/webhook-dispatch';

const DEFAULT_TRACK_NAME = 'Readiness Certification';
const MAX_TRACK_NAME_LEN = 120;

interface CompletedSessionScoreRow {
  sessionId: string;
  scenarioId: string;
  avgScore: number | string | null;
}

export async function GET(request: Request) {
  try {
    const { session } = await requireAuth(request);
    const url = new URL(request.url);
    const scope = url.searchParams.get('scope');

    if (scope === 'org') {
      if (session.user.role !== 'ADMIN') {
        return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
      }
      if (!session.user.orgId) {
        return NextResponse.json(
          { certificates: [] },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const rows = (await sql`
        SELECT
          cert_code        AS "certCode",
          holder_name      AS "holderName",
          org_display_name AS "orgDisplayName",
          track_name       AS "trackName",
          avg_score        AS "avgScore",
          issued_at        AS "issuedAt"
        FROM readiness_certificates
        WHERE org_id = ${session.user.orgId}
        ORDER BY issued_at DESC
      `) as CertificateRow[];

      return NextResponse.json(
        { certificates: rows.map(formatPublicCertificateView) },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const rows = (await sql`
      SELECT
        cert_code        AS "certCode",
        holder_name      AS "holderName",
        org_display_name AS "orgDisplayName",
        track_name       AS "trackName",
        avg_score        AS "avgScore",
        issued_at        AS "issuedAt"
      FROM readiness_certificates
      WHERE user_id = ${session.user.id}
      ORDER BY issued_at DESC
    `) as CertificateRow[];

    return NextResponse.json(
      { certificates: rows.map(formatPublicCertificateView) },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const requestId = requestIdFrom(request.headers);
    log('error', 'certificates.list_failed', { requestId, ...errorFields(error) });
    return NextResponse.json({ error: 'Failed to load certificates' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const { session } = await requireAuth(request);

    let trackName = DEFAULT_TRACK_NAME;
    try {
      const text = await request.text();
      if (text.trim().length > 0) {
        const parsed = JSON.parse(text) as { trackName?: unknown };
        if (typeof parsed?.trackName === 'string' && parsed.trackName.trim().length > 0) {
          trackName = parsed.trackName.trim().slice(0, MAX_TRACK_NAME_LEN);
        }
      }
    } catch {
      // Ignore malformed optional body and fall back to default track name.
    }

    const scoreRows = (await sql`
      SELECT
        ss.id          AS "sessionId",
        ss.scenario_id AS "scenarioId",
        SUM(sc.score * c.weight) / NULLIF(SUM(c.weight), 0) AS "avgScore"
      FROM simulation_sessions ss
      JOIN scores sc ON sc.session_id = ss.id
      JOIN criteria c ON c.id = sc.criteria_id
      WHERE ss.user_id = ${session.user.id}
        AND ss.status = 'COMPLETED'::"SessionStatus"
      GROUP BY ss.id, ss.scenario_id
    `) as CompletedSessionScoreRow[];

    const progress = evaluateCertificateEligibility(
      scoreRows.map((r) => ({
        sessionId: String(r.sessionId),
        scenarioId: String(r.scenarioId),
        avgScore: Number(r.avgScore),
      }))
    );

    if (!progress.eligible || progress.avgScore === null) {
      return NextResponse.json(
        {
          error:
            'Complete at least 2 distinct scenarios with a score of 8.0/10 or higher to earn your certificate.',
          progress,
        },
        { status: 422 }
      );
    }

    let orgDisplayName = 'XPElevator';
    if (session.user.orgId) {
      const orgRows = (await sql`
        SELECT COALESCE(brand_display_name, name) AS "orgDisplayName"
        FROM organizations
        WHERE id = ${session.user.orgId}
        LIMIT 1
      `) as Array<{ orgDisplayName?: string | null }>;
      if (orgRows.length > 0 && orgRows[0].orgDisplayName) {
        orgDisplayName = String(orgRows[0].orgDisplayName);
      }
    }

    const holderName =
      session.user.name?.trim() ||
      session.user.email?.split('@')[0] ||
      'Certified Practitioner';
    const orgId = session.user.orgId ?? 'personal';
    const certCode = generateCertCode();

    const insertedRows = (await sql`
      INSERT INTO readiness_certificates (
        id, cert_code, org_id, user_id, holder_name,
        org_display_name, track_name, avg_score, passed_session_ids, issued_at
      )
      VALUES (
        gen_random_uuid()::text,
        ${certCode},
        ${orgId},
        ${session.user.id},
        ${holderName},
        ${orgDisplayName},
        ${trackName},
        ${progress.avgScore},
        ${JSON.stringify(progress.qualifyingSessionIds)}::jsonb,
        NOW()
      )
      RETURNING
        cert_code        AS "certCode",
        holder_name      AS "holderName",
        org_display_name AS "orgDisplayName",
        track_name       AS "trackName",
        avg_score        AS "avgScore",
        issued_at        AS "issuedAt"
    `) as CertificateRow[];

    const certificate = formatPublicCertificateView(insertedRows[0]);

    await recordAudit({
      action: 'certificate.issued',
      actorUserId: session.user.dbUserId ?? session.user.id,
      actorEmail: session.user.email ?? null,
      orgId: session.user.orgId ?? null,
      targetType: 'readiness_certificate',
      targetId: certCode,
      metadata: {
        trackName,
        avgScore: progress.avgScore,
        passedDistinctScenarios: progress.passedDistinctScenarios,
      },
    });

    if (session.user.orgId) {
      void dispatchOrgWebhookEvent(session.user.orgId, 'certificate.earned', {
        certCode: certificate.certCode,
        holderName: certificate.holderName,
        trackName: certificate.trackName,
        avgScore: certificate.avgScore,
        issuedAt: certificate.issuedAt,
        verifyUrl: `/verify/${certCode}`,
      }).catch(() => {});
    }

    return NextResponse.json(
      {
        certificate,
        verifyUrl: `/verify/${certCode}`,
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const requestId = requestIdFrom(request.headers);
    log('error', 'certificates.issue_failed', { requestId, ...errorFields(error) });
    return NextResponse.json({ error: 'Failed to issue certificate' }, { status: 500 });
  }
}
