/**
 * GET    /api/orgs/[id]/members  — list members of an org
 * POST   /api/orgs/[id]/members  — invite a user by email (creates User record if new)
 * DELETE /api/orgs/[id]/members  — remove a user from the org (body: { userId })
 */
import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { requireAuth, AuthError } from '@/lib/auth-api';
import { canAccessOrg } from '@/lib/org-hierarchy';
import { getOrgGovernanceTarget } from '@/lib/org-guard';
import { recordAudit } from '@/lib/audit';
import { createInviteToken } from '@/lib/invite-token';
import { getRuntimeEnv } from '@/lib/runtime-env';
import { errorFields, log, requestIdFrom } from '@/lib/log';

// Per-caller, tenant-scoped governance surface — never cache a response.
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // Require admin role for listing org members
    const { session } = await requireAuth(request, 'ADMIN');

    const { id } = await params;

    // Tenant isolation (R-043): only an admin who governs this org may see its
    // roster — else a tenant admin could read another tenant's member emails.
    const target = await getOrgGovernanceTarget(id);
    if (!target) {
      return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
    }
    if (!canAccessOrg(target, session.user)) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    const members = await sql`
      SELECT 
        id,
        email,
        name,
        role,
        created_at as "createdAt"
      FROM users
      WHERE org_id = ${id}
      ORDER BY created_at ASC
    `;
    return NextResponse.json(members);
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const requestId = requestIdFrom(request.headers);
    log('error', 'org_members.list_failed', { requestId, ...errorFields(error) });
    return NextResponse.json({ error: 'Failed to list members' }, { status: 500 });
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // Require admin role for adding org members
    const { session } = await requireAuth(request, 'ADMIN');

    const { id: orgId } = await params;

    // Tenant isolation (R-043): only govern an org you own — else a tenant admin
    // could plant or reassign a user into another tenant's org (this upsert sets
    // org_id = the target org).
    const target = await getOrgGovernanceTarget(orgId);
    if (!target) {
      return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
    }
    if (!canAccessOrg(target, session.user)) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    const body = (await request.json()) as { email: string; name?: string; role?: string };

    if (!body.email?.trim()) {
      return NextResponse.json({ error: 'email is required' }, { status: 400 });
    }

    const email = body.email.trim().toLowerCase();
    const role = (body.role as 'ADMIN' | 'MEMBER') ?? 'MEMBER';

    // Cross-tenant member-hijack guard (R-043): the email-keyed upsert below sets
    // `org_id = <destination>`, so an EXISTING user is silently RELOCATED out of
    // whatever org they belong to. Governance was checked on the DESTINATION org
    // only — so without this, an operator/tenant admin could POST a user's email
    // and yank that user out of ANOTHER tenant's org (one the caller does not
    // govern) into their own: stealing the account and evicting the victim's
    // membership. Refuse to move a user whose CURRENT org the caller cannot
    // govern. Creating a new user, re-inviting a same-org user, adopting an
    // org-less user, or moving a user between orgs the caller DOES govern
    // (platform admin, or an operator among their own clients) all still pass.
    const existingRows = await sql`
      SELECT org_id as "orgId" FROM users WHERE email = ${email} LIMIT 1
    `;
    if (existingRows.length > 0) {
      const currentOrgId = (existingRows[0].orgId as string | null) ?? null;
      if (currentOrgId !== null && currentOrgId !== orgId) {
        const sourceOrg = await getOrgGovernanceTarget(currentOrgId);
        if (sourceOrg && !canAccessOrg(sourceOrg, session.user)) {
          return NextResponse.json(
            {
              error: 'That user already belongs to another organization',
              code: 'USER_IN_ANOTHER_ORG',
            },
            { status: 409 }
          );
        }
      }
    }

    // Upsert user — create if new, update orgId if existing
    const userRows = await sql`
      INSERT INTO users (id, email, name, org_id, role, created_at)
      VALUES (gen_random_uuid(), ${email}, ${body.name?.trim() ?? null}, ${orgId}, ${role}, NOW())
      ON CONFLICT (email) DO UPDATE
      SET 
        org_id = ${orgId},
        role = COALESCE(${body.role ?? null}, users.role)
      RETURNING id, email, name, org_id as "orgId", role, created_at as "createdAt"
    `;
    const user = userRows[0] as {
      id: string;
      email: string;
      name: string | null;
      orgId: string;
      role: string;
      createdAt: string;
    };

    // Audit the membership change (issue #157 §10) — records the invited/relocated
    // user as the target, with the granted role.
    await recordAudit({
      action: 'member.add',
      actorUserId: session.user.dbUserId,
      actorEmail: session.user.email,
      orgId,
      targetType: 'user',
      targetId: user.id,
      metadata: { email: user.email, role: user.role },
    });

    // Generate a 7-day signed invite link when AUTH_SECRET is available, and
    // optionally deliver via Resend when RESEND_API_KEY is configured. Failures
    // here never block the member add.
    let inviteUrl: string | undefined;
    let inviteSent = false;
    const authSecret = getRuntimeEnv('AUTH_SECRET');
    if (authSecret) {
      try {
        const inviteRole: 'ADMIN' | 'MEMBER' = user.role === 'ADMIN' ? 'ADMIN' : 'MEMBER';
        const inviteToken = await createInviteToken(
          { email: user.email, orgId, role: inviteRole },
          authSecret
        );
        const origin = new URL(request.url).origin;
        const inviteParams = new URLSearchParams({
          email: user.email,
          invite: inviteToken,
        });
        inviteUrl = `${origin}/auth/signin?${inviteParams.toString()}`;

        const resendApiKey = getRuntimeEnv('RESEND_API_KEY');
        if (resendApiKey) {
          const fromAddress =
            getRuntimeEnv('MAGIC_LINK_FROM_EMAIL') || 'XPElevator <signin@xpelevator.com>';
          const resendRes = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${resendApiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              from: fromAddress,
              to: [user.email],
              subject: 'You have been invited to XPElevator',
              text: [
                'You have been invited to join an organization on XPElevator.',
                'Use the link below to sign in (valid for 7 days):',
                '',
                inviteUrl,
              ].join('\n'),
              html: `
                <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; color: #0f172a;">
                  <h1 style="font-size: 20px; margin-bottom: 12px;">You're invited to XPElevator</h1>
                  <p style="font-size: 15px; line-height: 1.5; color: #334155;">
                    Click below to accept your invitation and sign in. This link is valid for 7 days.
                  </p>
                  <p style="margin: 24px 0;">
                    <a href="${inviteUrl}" style="display: inline-block; padding: 12px 20px; background: #2563eb; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 600;">
                      Accept invitation
                    </a>
                  </p>
                </div>
              `,
            }),
          });
          if (resendRes.ok) {
            inviteSent = true;
          } else {
            const errText = await resendRes.text().catch(() => '');
            log('warn', 'org_members.invite_email_error', {
              orgId,
              status: resendRes.status,
              detail: errText.slice(0, 200),
            });
          }
        }
      } catch (inviteErr) {
        log('warn', 'org_members.invite_delivery_failed', {
          orgId,
          ...errorFields(inviteErr),
        });
      }
    }

    return NextResponse.json(
      {
        ...user,
        inviteSent,
        ...(inviteUrl ? { inviteUrl } : {}),
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const requestId = requestIdFrom(request.headers);
    log('error', 'org_members.add_failed', { requestId, ...errorFields(error) });
    return NextResponse.json({ error: 'Failed to add member' }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // Require admin role for removing org members
    const { session } = await requireAuth(request, 'ADMIN');

    const { id: orgId } = await params;

    // Tenant isolation (R-043): only govern an org you own — else a tenant admin
    // could evict another tenant's members.
    const target = await getOrgGovernanceTarget(orgId);
    if (!target) {
      return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
    }
    if (!canAccessOrg(target, session.user)) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    const { userId } = (await request.json()) as { userId: string };

    if (!userId) {
      return NextResponse.json({ error: 'userId is required' }, { status: 400 });
    }

    // Verify user exists in this org
    const userRows = await sql`
      SELECT id FROM users WHERE id = ${userId} AND org_id = ${orgId}
    `;
    if (userRows.length === 0) {
      return NextResponse.json({ error: 'User not found in this org' }, { status: 404 });
    }

    // Remove org association (don't delete the user record)
    await sql`
      UPDATE users
      SET org_id = NULL
      WHERE id = ${userId}
    `;

    // Audit the removal (issue #157 §10) — `orgId` is the org the user was
    // removed FROM, `targetId` the removed user.
    await recordAudit({
      action: 'member.remove',
      actorUserId: session.user.dbUserId,
      actorEmail: session.user.email,
      orgId,
      targetType: 'user',
      targetId: userId,
    });

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const requestId = requestIdFrom(request.headers);
    log('error', 'org_members.remove_failed', { requestId, ...errorFields(error) });
    return NextResponse.json({ error: 'Failed to remove member' }, { status: 500 });
  }
}
