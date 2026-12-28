/**
 * Outbound webhook event dispatcher (Cloudflare Workers-safe).
 *
 * Pure Web Crypto only — no Node built-ins, no Buffer, no process.env, explicit
 * fetch error handling, `redirect: 'error'` to block redirect SSRF, and
 * per-delivery URL re-validation before every send.
 */

import { sql } from '@/lib/db';
import { errorFields, log } from '@/lib/log';
import {
  signOutboundWebhookPayload,
  validateWebhookUrl,
  type WebhookEvent,
} from '@/lib/outbound-webhooks';

const DELIVERY_TIMEOUT_MS = 5000;
const MAX_ATTEMPTS = 2;

export interface WebhookDispatchSummary {
  attempted: number;
  delivered: number;
  failed: number;
}

interface WebhookEndpointRow {
  id?: unknown;
  url?: unknown;
  secret?: unknown;
  signing_secret?: unknown;
  events?: unknown;
}

function parseEndpointEvents(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === 'string');
  }
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === 'string');
      }
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Dispatch an outbound webhook event to all active endpoints registered for
 * `orgId` that subscribe to `event`.
 *
 * Best-effort and never throws to the caller. Re-validates each endpoint URL
 * against SSRF before every delivery, signs the payload with HMAC-SHA256,
 * disables redirects (`redirect: 'error'`), enforces a 5s timeout, and retries
 * once on network errors or 5xx responses (never on 4xx).
 */
export async function dispatchOrgWebhookEvent(
  orgId: string,
  event: WebhookEvent,
  data: Record<string, unknown>,
): Promise<WebhookDispatchSummary> {
  const summary: WebhookDispatchSummary = {
    attempted: 0,
    delivered: 0,
    failed: 0,
  };

  if (!orgId || orgId.trim().length === 0) {
    return summary;
  }

  try {
    const rows = (await sql`
      SELECT id, url, signing_secret AS secret, events
      FROM webhook_endpoints
      WHERE org_id = ${orgId} AND active = true
    `) as WebhookEndpointRow[];

    if (!Array.isArray(rows) || rows.length === 0) {
      return summary;
    }

    const matching = rows.filter((row) => parseEndpointEvents(row.events).includes(event));
    if (matching.length === 0) {
      return summary;
    }

    for (const ep of matching) {
      const endpointId = typeof ep.id === 'string' ? ep.id : String(ep.id ?? 'unknown');
      const validated = validateWebhookUrl(ep.url);
      if (!validated.ok) {
        log('warn', 'webhook.invalid_url_skipped', {
          orgId,
          endpointId,
          event,
          error: validated.error,
        });
        continue;
      }

      const secret =
        typeof ep.secret === 'string' && ep.secret.length > 0
          ? ep.secret
          : typeof ep.signing_secret === 'string' && ep.signing_secret.length > 0
            ? ep.signing_secret
            : '';

      if (!secret) {
        log('warn', 'webhook.missing_secret_skipped', {
          orgId,
          endpointId,
          event,
        });
        continue;
      }

      summary.attempted += 1;

      const rawBody = JSON.stringify({
        id: crypto.randomUUID(),
        event,
        timestamp: new Date().toISOString(),
        orgId,
        data,
      });

      const signature = await signOutboundWebhookPayload(rawBody, secret);

      let delivered = false;
      let lastStatus: number | undefined;
      let lastError: unknown;

      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
        try {
          const response = await fetch(validated.url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-XPE-Event': event,
              'X-XPE-Signature': signature,
            },
            body: rawBody,
            redirect: 'error',
            signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
          });

          lastStatus = response.status;
          try {
            await response.body?.cancel();
          } catch {
            // Ignore body cancel errors
          }

          if (response.ok) {
            delivered = true;
            break;
          }

          // Never retry 4xx client errors
          if (response.status >= 400 && response.status < 500) {
            break;
          }
        } catch (err) {
          lastError = err;
        }
      }

      if (delivered) {
        summary.delivered += 1;
      } else {
        summary.failed += 1;
        log('warn', 'webhook.delivery_failed', {
          orgId,
          endpointId,
          event,
          ...(lastStatus !== undefined ? { status: lastStatus } : {}),
          ...(lastError !== undefined ? errorFields(lastError) : {}),
        });
      }
    }

    return summary;
  } catch (error) {
    log('warn', 'webhook.dispatch_failed', {
      orgId,
      event,
      ...errorFields(error),
    });
    return summary;
  }
}
