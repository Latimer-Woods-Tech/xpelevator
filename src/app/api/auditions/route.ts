import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { sql } from '@/lib/db';
import { requireAuth, AuthError } from '@/lib/auth-api';
import { getOrgGovernanceTarget } from '@/lib/org-guard';
import { canAccessOrg } from '@/lib/org-hierarchy';
import { recordAudit } from '@/lib/audit';
import { generateAuditionSlug, validateAuditionCreateInput } from '@/lib/auditions';

/**
 * GET /api/auditions
 * Lists audition campaigns for the caller's governed org (or all orgs for a
 * platform admin where `orgId === null`) along with submission counts.
 */
export async function GET(request: NextRequest) {
  let authResult;
  try {
    authResult = await requireAuth(request, 'ADMIN');
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const callerOrgId = authResult.session.user.orgId ?? null;

  const campaigns =
    callerOrgId === null
      ? await sql`
          SELECT
            c.id,
            c.org_id as "orgId",
            c.slug,
            c.title,
            c.role_name as "roleName",
            c.scenario_id as "scenarioId",
            c.active,
            c.created_by as "createdBy",
            c.created_at as "createdAt",
            COUNT(s.id)::int as "submissionCount"
          FROM audition_campaigns c
          LEFT JOIN audition_submissions s ON s.campaign_id = c.id
          GROUP BY c.id
          ORDER BY c.created_at DESC
        `
      : await sql`
          SELECT
            c.id,
            c.org_id as "orgId",
            c.slug,
            c.title,
            c.role_name as "roleName",
            c.scenario_id as "scenarioId",
            c.active,
            c.created_by as "createdBy",
            c.created_at as "createdAt",
            COUNT(s.id)::int as "submissionCount"
          FROM audition_campaigns c
          LEFT JOIN audition_submissions s ON s.campaign_id = c.id
          WHERE c.org_id = ${callerOrgId}
             OR c.org_id IN (
               SELECT id FROM organizations WHERE parent_org_id = ${callerOrgId}
             )
          GROUP BY c.id
          ORDER BY c.created_at DESC
        `;

  return NextResponse.json(
    { campaigns },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

/**
 * POST /api/auditions
 * Creates a new pre-hire audition campaign for a governed organization.
 */
export async function POST(request: NextRequest) {
  let authResult;
  try {
    authResult = await requireAuth(request, 'ADMIN');
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const validated = validateAuditionCreateInput(body);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const { user } = authResult.session;
  const targetOrgId = validated.data.orgId ?? user.orgId ?? null;
  if (!targetOrgId) {
    return NextResponse.json(
      { error: 'orgId is required when creating an audition campaign as a platform admin' },
      { status: 400 }
    );
  }

  const target = await getOrgGovernanceTarget(targetOrgId);
  if (!target) {
    return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
  }
  if (!canAccessOrg(target, user)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const slug = generateAuditionSlug(validated.data.title);
  const createdBy = user.dbUserId ?? user.id;

  const inserted = await sql`
    INSERT INTO audition_campaigns (
      id,
      org_id,
      slug,
      title,
      role_name,
      scenario_id,
      active,
      created_by,
      created_at
    )
    VALUES (
      gen_random_uuid()::text,
      ${targetOrgId},
      ${slug},
      ${validated.data.title},
      ${validated.data.roleName},
      ${validated.data.scenarioId},
      true,
      ${createdBy},
      NOW()
    )
    RETURNING
      id,
      org_id as "orgId",
      slug,
      title,
      role_name as "roleName",
      scenario_id as "scenarioId",
      active,
      created_by as "createdBy",
      created_at as "createdAt"
  `;

  const campaign = inserted[0];
  const auditionUrl = `/audition/${String(campaign.slug)}`;

  await recordAudit({
    action: 'audition.create',
    actorUserId: user.dbUserId ?? null,
    actorEmail: user.email ?? null,
    orgId: targetOrgId,
    targetType: 'audition_campaign',
    targetId: String(campaign.id),
    metadata: {
      slug: campaign.slug,
      roleName: campaign.roleName,
      scenarioId: campaign.scenarioId,
    },
  });

  return NextResponse.json(
    { campaign, auditionUrl },
    { status: 201, headers: { 'Cache-Control': 'no-store' } }
  );
}
