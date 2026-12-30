/**
 * Workers-safe Stripe Connect Express client & positive-margin reseller math.
 *
 * Uses pure `fetch` — NO Node `stripe` SDK, NO Node built-ins, NO `Buffer`.
 *
 * Destination-charge margin guarantee:
 * Because Stripe deducts processing fees (~2.9% + 30¢) from the platform on
 * destination charges over the FULL retail amount, `calculateResellerSplitCents`
 * reserves `Math.ceil(retailCents * 0.029) + 30` on top of `wholesaleCents`,
 * enforces a minimum retail price that keeps `applicationFeePercent <= 95%`
 * without ever clamping below platform cost, and caps `retailCents <= $1,000`.
 */
import { getSeatTier, type SeatTierId } from '@/lib/plans';

const STRIPE_API_BASE = 'https://api.stripe.com/v1';

export const MIN_RETAIL_MARKUP_CENTS = 200; // $2.00 minimum operator net markup above platform cost
export const MAX_RETAIL_CENTS = 100_000; // $1,000/seat/mo sanity ceiling
export const MAX_SEATS = 500;
const STRIPE_PERCENT_FEE = 0.029;
const STRIPE_FIXED_FEE_CENTS = 30;
const MAX_APP_FEE_PERCENT = 95;

export interface ResellerSplitResult {
  seats: number;
  wholesaleCents: number;
  retailCents: number;
  stripeFeeReservePerSeatCents: number;
  requiredPlatformPerSeatCents: number;
  totalChargeCents: number;
  wholesaleTotalCents: number;
  applicationFeePercent: number;
  operatorGrossMarginCents: number;
}

export type ResellerSplit = ResellerSplitResult;

export function minimumRetailCentsForWholesale(wholesaleCents: number): number {
  // Solve: (wholesale + 0.029*R + 30) / R <= 0.95  =>  R >= (wholesale + 30) / (0.95 - 0.029)
  const feeCeilingFloor = Math.ceil((wholesaleCents + STRIPE_FIXED_FEE_CENTS) / (MAX_APP_FEE_PERCENT / 100 - STRIPE_PERCENT_FEE));
  // Also ensure operator retains at least MIN_RETAIL_MARKUP_CENTS after platform cost
  const markupFloor = Math.ceil(
    (wholesaleCents + STRIPE_FIXED_FEE_CENTS + MIN_RETAIL_MARKUP_CENTS) / (1 - STRIPE_PERCENT_FEE)
  );
  return Math.max(feeCeilingFloor, markupFloor);
}

/**
 * Validate seats & retail price and compute destination-charge fee split.
 * Guarantees the platform ALWAYS collects >= wholesale + Stripe fee reserve
 * with zero clamping shortfall.
 */
export function calculateResellerSplitCents(
  wholesaleCents: number,
  retailCents: number,
  seats: number
): ResellerSplitResult {
  if (!Number.isInteger(seats) || seats < 1 || seats > MAX_SEATS) {
    throw new Error(`seats must be an integer between 1 and ${MAX_SEATS}`);
  }
  if (!Number.isInteger(wholesaleCents) || wholesaleCents <= 0) {
    throw new Error('wholesaleCents must be a positive integer');
  }
  const minRetail = minimumRetailCentsForWholesale(wholesaleCents);
  if (!Number.isInteger(retailCents) || retailCents < minRetail) {
    throw new Error(
      `retailCents must be at least ${minRetail} cents to cover wholesale, processing fees, and operator markup`
    );
  }
  if (retailCents > MAX_RETAIL_CENTS) {
    throw new Error(`retailCents must not exceed ${MAX_RETAIL_CENTS} cents`);
  }

  const stripeFeeReservePerSeatCents =
    Math.ceil(retailCents * STRIPE_PERCENT_FEE) + STRIPE_FIXED_FEE_CENTS;
  const requiredPlatformPerSeatCents = wholesaleCents + stripeFeeReservePerSeatCents;

  // Round UP to 2 decimal places so platform never under-collects even by 1 cent.
  const applicationFeePercent = Math.ceil((requiredPlatformPerSeatCents / retailCents) * 10_000) / 100;
  if (applicationFeePercent > MAX_APP_FEE_PERCENT) {
    throw new Error('retailCents is too low to preserve platform fee ceiling');
  }

  const totalChargeCents = retailCents * seats;
  const wholesaleTotalCents = wholesaleCents * seats;
  const estimatedFeeCents = Math.round((totalChargeCents * applicationFeePercent) / 100);
  const operatorGrossMarginCents = Math.max(0, totalChargeCents - estimatedFeeCents);

  return {
    seats,
    wholesaleCents,
    retailCents,
    stripeFeeReservePerSeatCents,
    requiredPlatformPerSeatCents,
    totalChargeCents,
    wholesaleTotalCents,
    applicationFeePercent,
    operatorGrossMarginCents,
  };
}

export interface CreateConnectAccountParams {
  orgId: string;
  email?: string | null;
}

export async function createConnectExpressAccount(
  apiKey: string,
  params: CreateConnectAccountParams,
  fetchImpl: typeof fetch = fetch
): Promise<{ id: string }> {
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
        'Idempotency-Key': `xpe-connect-acct-${params.orgId}`,
      },
      body: form.toString(),
    });
  } catch (err) {
    throw new Error(
      `Stripe Connect account creation failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Stripe Connect account error (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as { id?: string };
  if (!data.id) {
    throw new Error('Stripe Connect account response missing id');
  }
  return { id: data.id };
}

export interface CreateConnectAccountLinkParams {
  accountId: string;
  refreshUrl: string;
  returnUrl: string;
}

export async function createConnectAccountLink(
  apiKey: string,
  params: CreateConnectAccountLinkParams,
  fetchImpl: typeof fetch = fetch
): Promise<{ url: string }> {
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
      `Stripe account link creation failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Stripe account link error (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as { url?: string };
  if (!data.url) {
    throw new Error('Stripe account link response missing url');
  }
  return { url: data.url };
}

export interface CreateResellerCheckoutParams {
  connectAccountId: string;
  operatorOrgId: string;
  clientOrgId: string;
  tierId: SeatTierId;
  seats: number;
  retailCents: number;
  successUrl: string;
  cancelUrl: string;
  customerEmail?: string;
  idempotencyKey?: string;
}

export async function createResellerCheckoutSession(
  apiKey: string,
  params: CreateResellerCheckoutParams,
  fetchImpl: typeof fetch = fetch
): Promise<{ id: string; url: string; split: ResellerSplitResult }> {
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
  form.set('line_items[0][price_data][recurring][interval]', 'month');
  form.set('line_items[0][price_data][product_data][name]', `XPElevator ${tier.name} Seat`);
  form.set('line_items[0][quantity]', String(params.seats));
  form.set('subscription_data[transfer_data][destination]', params.connectAccountId);
  form.set('subscription_data[application_fee_percent]', String(split.applicationFeePercent));
  form.set('subscription_data[metadata][orgId]', params.clientOrgId);
  form.set('subscription_data[metadata][operatorOrgId]', params.operatorOrgId);
  form.set('subscription_data[metadata][tierId]', params.tierId);
  form.set('subscription_data[metadata][seats]', String(params.seats));
  form.set('metadata[orgId]', params.clientOrgId);
  form.set('metadata[operatorOrgId]', params.operatorOrgId);
  form.set('metadata[tierId]', params.tierId);
  form.set('metadata[seats]', String(params.seats));
  if (params.customerEmail) {
    form.set('customer_email', params.customerEmail);
  }

  const bucket5m = Math.floor(Date.now() / (5 * 60 * 1000));
  const idempotencyKey =
    params.idempotencyKey ??
    `xpe-connect-co-${params.operatorOrgId}-${params.clientOrgId}-${params.tierId}-${params.seats}-${params.retailCents}-${bucket5m}`;

  let res: Response;
  try {
    res = await fetchImpl(`${STRIPE_API_BASE}/checkout/sessions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Idempotency-Key': idempotencyKey,
      },
      body: form.toString(),
    });
  } catch (err) {
    throw new Error(
      `Stripe reseller checkout request failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Stripe reseller checkout error (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as { id?: string; url?: string };
  if (!data.id || !data.url) {
    throw new Error('Stripe reseller checkout response missing id or url');
  }

  return { id: data.id, url: data.url, split };
}
