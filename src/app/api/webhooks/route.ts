import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { sql } from '@/lib/db';
import { requireAuth, AuthError } from '@/lib/auth-api';
import { getOrgGovernanceTarget } from '@/lib/org-guard';
import { canAccessOrg } from '@/lib/org-hierarchy';
import { recordAudit } from '@/lib/audit';
import {
  ALLOWED_WEBHOOK_EVENTS,
  validateWebhookUrl,
  generateWebhookSecret,
  maskWebhookSecret,
  type WebhookEvent,
} from '@/lib/outbound-webhooks';

const ALLOWED_EVENT_SET = new Set<string>(ALLOWED_WEBHOOK_EVENTS);

function parseEvents(input: unknown): WebhookEvent[] | null {
  if (!Array.isArray(input) || input.length === 0) return null;
  const unique: WebhookEvent[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    if (typeof item !== 'string' || !ALLOWED_EVENT_SET.has(item)) {
      return null;
    }
    if (!seen.has(item)) {
      seen.add(item);
      unique.push(item as WebhookEvent);
    }
  }
  return unique.length > 0 ? unique : null;
}

/**
 * GET /api/webhooks
 * Lists outbound webhook endpoints for a governed organization, returning
 * masked secret previews only (never raw signing secrets).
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

  const { user } = authResult.session;
  const requestedOrgId = request.nextUrl.searchParams.get('orgId');
  const targetOrgId =
    requestedOrgId && requestedOrgId.trim().length > 0
      ? requestedOrgId.trim()
      : (user.orgId ?? null);

  if (!targetOrgId) {
    return NextResponse.json(
      { error: 'orgId is required when listing webhooks as a platform admin' },
      { status: 400 },
    );
  }

  const target = await getOrgGovernanceTarget(targetOrgId);
  if (!target) {
    return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
  }
  if (!canAccessOrg(target, user)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const rows = await sql`
    SELECT
      id,
      org_id,
      url,
      signing_secret,
      events,
      active,
      created_at
    FROM webhook_endpoints
    WHERE org_id = ${targetOrgId}
    ORDER BY created_at DESC
  `;

  const endpoints = rows.map((row) => ({
    id: String(row.id),
    orgId: String(row.org_id),
    url: String(row.url),
    secretPreview: maskWebhookSecret(String(row.signing_secret ?? '')),
    events: Array.isArray(row.events) ? row.events : [],
    active: Boolean(row.active),
    createdAt: row.created_at,
  }));

  return NextResponse.json(
    { endpoints },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

/**
 * POST /api/webhooks
 * Registers a new SSRF-validated outbound webhook endpoint for a governed org
 * and returns the one-time raw signingSecret alongside the masked endpoint.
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

  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return NextResponse.json(
      { error: 'Request body must be a JSON object' },
      { status: 400 },
    );
  }

  const payload = body as Record<string, unknown>;
  const { user } = authResult.session;
  const requestedOrgId =
    typeof payload.orgId === 'string' && payload.orgId.trim().length > 0
      ? payload.orgId.trim()
      : null;
  const targetOrgId = requestedOrgId ?? user.orgId ?? null;

  if (!targetOrgId) {
    return NextResponse.json(
      { error: 'orgId is required when creating a webhook as a platform admin' },
      { status: 400 },
    );
  }

  const target = await getOrgGovernanceTarget(targetOrgId);
  if (!target) {
    return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
  }
  if (!canAccessOrg(target, user)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const validatedUrl = validateWebhookUrl(payload.url);
  if (!validatedUrl.ok) {
    return NextResponse.json({ error: validatedUrl.error }, { status: 400 });
  }

  const events = parseEvents(payload.events);
  if (!events) {
    return NextResponse.json(
      {
        error: `events must be a non-empty subset of: ${ALLOWED_WEBHOOK_EVENTS.join(', ')}`,
      },
      { status: 400 },
    );
  }

  const signingSecret = generateWebhookSecret();
  const inserted = await sql`
    INSERT INTO webhook_endpoints (
      id,
      org_id,
      url,
      signing_secret,
      events,
      active,
      created_at
    )
    VALUES (
      gen_random_uuid()::text,
      ${targetOrgId},
      ${validatedUrl.url},
      ${signingSecret},
      ${JSON.stringify(events)}::jsonb,
      true,
      NOW()
    )
    RETURNING
      id,
      org_id,
      url,
      events,
      active,
      created_at
  `;

  const row = inserted[0];
  const endpoint = {
    id: String(row.id),
    orgId: String(row.org_id),
    url: String(row.url),
    secretPreview: maskWebhookSecret(signingSecret),
    events: Array.isArray(row.events) ? row.events : events,
    active: Boolean(row.active),
    createdAt: row.created_at,
  };

  await recordAudit({
    action: 'webhook.created',
    actorUserId: user.dbUserId ?? null,
    actorEmail: user.email ?? null,
    orgId: targetOrgId,
    targetType: 'webhook_endpoint',
    targetId: endpoint.id,
    metadata: {
      url: endpoint.url,
      events,
    },
  });

  return NextResponse.json(
    { endpoint, signingSecret },
    { status: 201, headers: { 'Cache-Control': 'no-store' } },
  );
}

/**
 * DELETE /api/webhooks
 * Removes a webhook endpoint by `?id=<uuid>` or JSON body `{ id }`, enforcing
 * org governance on the endpoint's owning organization.
 */
export async function DELETE(request: NextRequest) {
  let authResult;
  try {
    authResult = await requireAuth(request, 'ADMIN');
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  let id = request.nextUrl.searchParams.get('id')?.trim() ?? '';
  if (!id) {
    try {
      const body: unknown = await request.json();
      if (
        typeof body === 'object' &&
        body !== null &&
        !Array.isArray(body) &&
        typeof (body as Record<string, unknown>).id === 'string'
      ) {
        id = String((body as Record<string, unknown>).id).trim();
      }
    } catch {
      // Fall through to 400 below when no valid id is provided.
    }
  }

  if (!id) {
    return NextResponse.json(
      { error: 'Webhook endpoint id is required' },
      { status: 400 },
    );
  }

  const existing = await sql`
    SELECT id, org_id, url
    FROM webhook_endpoints
    WHERE id = ${id}
    LIMIT 1
  `;

  if (existing.length === 0) {
    return NextResponse.json(
      { error: 'Webhook endpoint not found' },
      { status: 404 },
    );
  }

  const row = existing[0];
  const endpointOrgId = String(row.org_id);
  const { user } = authResult.session;

  const target = await getOrgGovernanceTarget(endpointOrgId);
  if (!target || !canAccessOrg(target, user)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  await sql`
    DELETE FROM webhook_endpoints
    WHERE id = ${id}
  `;

  await recordAudit({
    action: 'webhook.deleted',
    actorUserId: user.dbUserId ?? null,
    actorEmail: user.email ?? null,
    orgId: endpointOrgId,
    targetType: 'webhook_endpoint',
    targetId: String(row.id),
    metadata: {
      url: String(row.url),
    },
  });

  return NextResponse.json(
    { deleted: true },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  );
}
