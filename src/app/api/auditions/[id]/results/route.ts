import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { sql } from '@/lib/db';
import { requireAuth, AuthError } from '@/lib/auth-api';
import { getOrgGovernanceTarget } from '@/lib/org-guard';
import { canAccessOrg } from '@/lib/org-hierarchy';
import { rankAuditionSubmissions, sanitizeCsvCell } from '@/lib/auditions';
import { toCsv } from '@/lib/csv';

interface RawSubmissionRow {
  id: string;
  campaignId: string;
  orgId: string;
  candidateName: string;
  candidateEmail: string;
  overallScore: number;
  criteriaJson: unknown;
  transcriptJson: unknown;
  turningPoint: string | null;
  completedAt: string | Date;
}

/**
 * GET /api/auditions/[id]/results
 * Returns the ranked /10 candidate leaderboard for an audition campaign.
 * Supports `?format=csv` for RFC-4180 CSV download.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  let authResult;
  try {
    authResult = await requireAuth(request, 'ADMIN');
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const { id } = await context.params;

  const campaigns = await sql`
    SELECT
      id,
      org_id as "orgId",
      slug,
      title,
      role_name as "roleName",
      scenario_id as "scenarioId",
      active,
      created_by as "createdBy",
      created_at as "createdAt"
    FROM audition_campaigns
    WHERE id = ${id}
    LIMIT 1
  `;

  if (campaigns.length === 0) {
    return NextResponse.json({ error: 'Audition campaign not found' }, { status: 404 });
  }

  const campaign = campaigns[0];
  const target = await getOrgGovernanceTarget(String(campaign.orgId));
  if (!target || !canAccessOrg(target, authResult.session.user)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const rawRows = await sql`
    SELECT
      id,
      campaign_id as "campaignId",
      org_id as "orgId",
      candidate_name as "candidateName",
      candidate_email as "candidateEmail",
      overall_score as "overallScore",
      criteria_json as "criteriaJson",
      transcript_json as "transcriptJson",
      turning_point as "turningPoint",
      completed_at as "completedAt"
    FROM audition_submissions
    WHERE campaign_id = ${id}
  `;

  const normalized: RawSubmissionRow[] = rawRows.map((row) => ({
    id: String(row.id),
    campaignId: String(row.campaignId),
    orgId: String(row.orgId),
    candidateName: String(row.candidateName),
    candidateEmail: String(row.candidateEmail),
    overallScore: Number(row.overallScore),
    criteriaJson: row.criteriaJson,
    transcriptJson: row.transcriptJson,
    turningPoint: row.turningPoint == null ? null : String(row.turningPoint),
    completedAt:
      row.completedAt instanceof Date ? row.completedAt : String(row.completedAt),
  }));

  const submissions = rankAuditionSubmissions(normalized);

  if (request.nextUrl.searchParams.get('format') === 'csv') {
    const csv = toCsv(
      [
        'Rank',
        'Candidate Name',
        'Candidate Email',
        'Overall Score (/10)',
        'Turning Point',
        'Completed At',
      ],
      submissions.map((s) => [
        s.rank,
        sanitizeCsvCell(s.candidateName),
        sanitizeCsvCell(s.candidateEmail),
        s.overallScore.toFixed(1),
        sanitizeCsvCell(s.turningPoint ?? ''),
        s.completedAt instanceof Date ? s.completedAt.toISOString() : s.completedAt,
      ])
    );

    const safeSlug = String(campaign.slug).replace(/[^a-z0-9-]/gi, '');
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="audition-${safeSlug || 'results'}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  return NextResponse.json(
    { campaign, submissions },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
