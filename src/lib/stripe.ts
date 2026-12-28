/**
 * Workers-safe Stripe REST client and webhook signature verifier.
 *
 * Uses pure `fetch` + Web Crypto (`crypto.subtle`) — NO Node `stripe` SDK,
 * NO Node `crypto`, and NO `Buffer`.
 */
import { getSeatTier, type OrgPlan, type SeatTierId } from '@/lib/plans';

const STRIPE_API_BASE = 'https://api.stripe.com/v1';
const WEBHOOK_TOLERANCE_SEC = 300;
const encoder = new TextEncoder();

export interface CreateWholesaleCheckoutParams {
  orgId: string;
  tierId: SeatTierId;
  seats: number;
  successUrl: string;
  cancelUrl: string;
  customerEmail?: string;
}

export interface StripeCheckoutSessionResult {
  id: string;
  url: string;
}

/**
 * Map a seat tier id from the monetization catalog to the persisted `OrgPlan`
 * enum value (`chat` -> `FREE`, `voice` -> `PRO`, `phone` -> `ENTERPRISE`).
 * Unknown values fall back to `FREE` so gating never over-grants.
 */
export function planForTierId(tierId: SeatTierId | string): OrgPlan {
  switch (tierId) {
    case 'voice':
      return 'PRO';
    case 'phone':
      return 'ENTERPRISE';
    case 'chat':
    default:
      return 'FREE';
  }
}

/**
 * Look up an active recurring Stripe Price ID by its `lookup_key`.
 * Returns `null` when no active Price exists yet for that key.
 */
export async function resolvePriceIdByLookupKey(
  apiKey: string,
  lookupKey: string,
  fetchImpl: typeof fetch = fetch
): Promise<string | null> {
  const url = `${STRIPE_API_BASE}/prices?lookup_keys[]=${encodeURIComponent(lookupKey)}&active=true&limit=1`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });
  } catch (err) {
    throw new Error(
      `Stripe price lookup request failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Stripe price lookup failed (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as { data?: Array<{ id?: string }> };
  const priceId = data.data?.[0]?.id;
  return typeof priceId === 'string' && priceId.length > 0 ? priceId : null;
}

/**
 * Create a Stripe Checkout Session in `subscription` mode for wholesale seats.
 * Uses the pre-created Stripe Price matching `tier.stripeLookupKey` when one
 * exists, or falls back to inline `price_data` with `tier.wholesaleCents`
 * (useful in Stripe test mode before catalog sync).
 */
export async function createWholesaleCheckoutSession(
  apiKey: string,
  params: CreateWholesaleCheckoutParams,
  fetchImpl: typeof fetch = fetch
): Promise<StripeCheckoutSessionResult> {
  const tier = getSeatTier(params.tierId);
  if (!tier) {
    throw new Error(`Unknown seat tier: ${params.tierId}`);
  }

  const priceId = await resolvePriceIdByLookupKey(apiKey, tier.stripeLookupKey, fetchImpl);

  const form = new URLSearchParams();
  form.set('mode', 'subscription');
  form.set('success_url', params.successUrl);
  form.set('cancel_url', params.cancelUrl);
  form.set('client_reference_id', params.orgId);
  form.set('metadata[orgId]', params.orgId);
  form.set('metadata[tierId]', tier.id);
  form.set('metadata[seats]', String(params.seats));
  form.set('subscription_data[metadata][orgId]', params.orgId);
  form.set('subscription_data[metadata][tierId]', tier.id);
  form.set('subscription_data[metadata][seats]', String(params.seats));

  if (params.customerEmail) {
    form.set('customer_email', params.customerEmail);
  }

  if (priceId) {
    form.set('line_items[0][price]', priceId);
  } else {
    form.set('line_items[0][price_data][currency]', 'usd');
    form.set('line_items[0][price_data][unit_amount]', String(tier.wholesaleCents));
    form.set('line_items[0][price_data][recurring][interval]', tier.billing.interval);
    form.set('line_items[0][price_data][product_data][name]', `XPElevator ${tier.name} Seat`);
  }
  form.set('line_items[0][quantity]', String(params.seats));

  let res: Response;
  try {
    res = await fetchImpl(`${STRIPE_API_BASE}/checkout/sessions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });
  } catch (err) {
    throw new Error(
      `Stripe checkout session request failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Stripe checkout session creation failed (${res.status}): ${errText}`);
  }

  const session = (await res.json()) as { id?: string; url?: string };
  if (typeof session.id !== 'string' || typeof session.url !== 'string') {
    throw new Error('Stripe checkout session response missing id or url');
  }

  return { id: session.id, url: session.url };
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Verify a Stripe webhook `Stripe-Signature` header (`t=...,v1=...`) using
 * Web Crypto HMAC-SHA256 with a 300-second timestamp tolerance and
 * constant-time hex comparison.
 */
export async function verifyStripeWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  webhookSecret: string,
  nowSec: number = Math.floor(Date.now() / 1000)
): Promise<boolean> {
  if (!signatureHeader || !webhookSecret) return false;

  let timestampStr: string | null = null;
  const v1Signatures: string[] = [];

  for (const part of signatureHeader.split(',')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key === 't' && !timestampStr) {
      timestampStr = val;
    } else if (key === 'v1' && val) {
      v1Signatures.push(val.toLowerCase());
    }
  }

  if (!timestampStr || v1Signatures.length === 0) return false;

  const timestamp = Number(timestampStr);
  if (!Number.isInteger(timestamp) || timestamp <= 0) return false;
  if (Math.abs(nowSec - timestamp) > WEBHOOK_TOLERANCE_SEC) return false;

  try {
    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      encoder.encode(webhookSecret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const sigBuf = await crypto.subtle.sign(
      'HMAC',
      cryptoKey,
      encoder.encode(`${timestamp}.${rawBody}`)
    );
    const expectedHex = bytesToHex(new Uint8Array(sigBuf));

    return v1Signatures.some((candidate) => constantTimeEqualHex(expectedHex, candidate));
  } catch {
    return false;
  }
}
