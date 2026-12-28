/**
 * Workers-safe Stripe Connect Express client and reseller split calculator.
 *
 * Uses pure `fetch` — NO Node `stripe` SDK, NO Node built-ins, and NO `Buffer`.
 */
import { getSeatTier, type SeatTierId } from '@/lib/plans';

const STRIPE_API_BASE = 'https://api.stripe.com/v1';

/**
 * Minimum retail markup in USD cents ($2.00) above wholesale per seat/month
 * to guarantee positive platform net margin after Stripe processing fees.
 */
export const MIN_RETAIL_MARKUP_CENTS = 200;

export interface ResellerSplit {
  totalChargeCents: number;
  wholesaleTotalCents: number;
  applicationFeePercent: number;
  operatorGrossMarginCents: number;
}

export interface CreateConnectExpressAccountParams {
  orgId: string;
  email?: string;
}

export interface ConnectExpressAccountResult {
  id: string;
}

export interface CreateConnectAccountLinkParams {
  accountId: string;
  refreshUrl: string;
  returnUrl: string;
}

export interface ConnectAccountLinkResult {
  url: string;
  expiresAt?: number;
}

export interface CreateResellerCheckoutParams {
  clientOrgId: string;
  operatorOrgId: string;
  connectAccountId: string;
  tierId: SeatTierId;
  seats: number;
  retailCents: number;
  successUrl: string;
  cancelUrl: string;
  customerEmail?: string;
}

export interface ResellerCheckoutSessionResult {
  id: string;
  url: string;
  split: ResellerSplit;
}

/**
 * Validate reseller pricing inputs and compute the destination-charge split.
 * Enforces `seats` in integer `1..500`, `wholesaleCents > 0`, and
 * `retailCents >= wholesaleCents + MIN_RETAIL_MARKUP_CENTS`.
 */
export function calculateResellerSplitCents(
  wholesaleCents: number,
  retailCents: number,
  seats: number
): ResellerSplit {
  if (typeof seats !== 'number' || !Number.isInteger(seats) || seats < 1 || seats > 500) {
    throw new Error('seats must be an integer between 1 and 500');
  }
  if (
    typeof wholesaleCents !== 'number' ||
    !Number.isInteger(wholesaleCents) ||
    wholesaleCents <= 0
  ) {
    throw new Error('wholesaleCents must be a positive integer');
  }
  const minRetailCents = wholesaleCents + MIN_RETAIL_MARKUP_CENTS;
  if (
    typeof retailCents !== 'number' ||
    !Number.isInteger(retailCents) ||
    retailCents < minRetailCents
  ) {
    throw new Error(
      `retailCents must be an integer >= ${minRetailCents} (wholesale + $${(MIN_RETAIL_MARKUP_CENTS / 100).toFixed(2)} minimum markup)`
    );
  }

  const totalChargeCents = retailCents * seats;
  const wholesaleTotalCents = wholesaleCents * seats;
  const applicationFeePercent = Math.min(
    95,
    Math.max(1, Number(((wholesaleCents / retailCents) * 100).toFixed(2)))
  );
  const operatorGrossMarginCents = (retailCents - wholesaleCents) * seats;

  return {
    totalChargeCents,
    wholesaleTotalCents,
    applicationFeePercent,
    operatorGrossMarginCents,
  };
}

/**
 * Create a Stripe Connect Express account for an operator organization.
 */
export async function createConnectExpressAccount(
  apiKey: string,
  params: CreateConnectExpressAccountParams,
  fetchImpl: typeof fetch = fetch
): Promise<ConnectExpressAccountResult> {
  const form = new URLSearchParams();
  form.set('type', 'express');
  form.set('capabilities[card_payments][requested]', 'true');
  form.set('capabilities[transfers][requested]', 'true');
  form.set('metadata[orgId]', params.orgId);
  if (params.email) {
    form.set('email', params.email);
  }

  let res: Response;
  try {
    res = await fetchImpl(`${STRIPE_API_BASE}/accounts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });
  } catch (err) {
    throw new Error(
      `Stripe Connect account request failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Stripe Connect account creation failed (${res.status}): ${errText}`);
  }

  const account = (await res.json()) as { id?: string };
  if (typeof account.id !== 'string' || account.id.length === 0) {
    throw new Error('Stripe Connect account response missing id');
  }

  return { id: account.id };
}

/**
 * Create a Stripe Connect onboarding AccountLink for an Express account.
 */
export async function createConnectAccountLink(
  apiKey: string,
  params: CreateConnectAccountLinkParams,
  fetchImpl: typeof fetch = fetch
): Promise<ConnectAccountLinkResult> {
  const form = new URLSearchParams();
  form.set('account', params.accountId);
  form.set('refresh_url', params.refreshUrl);
  form.set('return_url', params.returnUrl);
  form.set('type', 'account_onboarding');

  let res: Response;
  try {
    res = await fetchImpl(`${STRIPE_API_BASE}/account_links`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });
  } catch (err) {
    throw new Error(
      `Stripe Connect account link request failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Stripe Connect account link creation failed (${res.status}): ${errText}`);
  }

  const link = (await res.json()) as { url?: string; expires_at?: number };
  if (typeof link.url !== 'string' || link.url.length === 0) {
    throw new Error('Stripe Connect account link response missing url');
  }

  return {
    url: link.url,
    ...(typeof link.expires_at === 'number' ? { expiresAt: link.expires_at } : {}),
  };
}

/**
 * Create a Stripe Checkout Session in `subscription` mode for a reseller
 * destination charge to the operator's Connect Express account.
 */
export async function createResellerCheckoutSession(
  apiKey: string,
  params: CreateResellerCheckoutParams,
  fetchImpl: typeof fetch = fetch
): Promise<ResellerCheckoutSessionResult> {
  const tier = getSeatTier(params.tierId);
  if (!tier) {
    throw new Error(`Unknown seat tier: ${params.tierId}`);
  }

  const split = calculateResellerSplitCents(tier.wholesaleCents, params.retailCents, params.seats);

  const form = new URLSearchParams();
  form.set('mode', 'subscription');
  form.set('success_url', params.successUrl);
  form.set('cancel_url', params.cancelUrl);
  form.set('client_reference_id', params.clientOrgId);
  form.set('line_items[0][price_data][currency]', 'usd');
  form.set('line_items[0][price_data][unit_amount]', String(params.retailCents));
  form.set('line_items[0][price_data][recurring][interval]', tier.billing.interval);
  form.set('line_items[0][price_data][product_data][name]', `XPElevator ${tier.name} Seat`);
  form.set('line_items[0][quantity]', String(params.seats));

  form.set('subscription_data[transfer_data][destination]', params.connectAccountId);
  form.set('subscription_data[application_fee_percent]', String(split.applicationFeePercent));
  form.set('subscription_data[metadata][orgId]', params.clientOrgId);
  form.set('subscription_data[metadata][operatorOrgId]', params.operatorOrgId);
  form.set('subscription_data[metadata][tierId]', tier.id);
  form.set('subscription_data[metadata][seats]', String(params.seats));

  form.set('metadata[orgId]', params.clientOrgId);
  form.set('metadata[operatorOrgId]', params.operatorOrgId);
  form.set('metadata[tierId]', tier.id);
  form.set('metadata[seats]', String(params.seats));

  if (params.customerEmail) {
    form.set('customer_email', params.customerEmail);
  }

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
      `Stripe reseller checkout session request failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Stripe reseller checkout session creation failed (${res.status}): ${errText}`);
  }

  const session = (await res.json()) as { id?: string; url?: string };
  if (typeof session.id !== 'string' || typeof session.url !== 'string') {
    throw new Error('Stripe reseller checkout session response missing id or url');
  }

  return { id: session.id, url: session.url, split };
}
