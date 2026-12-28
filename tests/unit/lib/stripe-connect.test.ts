import { describe, it, expect, vi } from 'vitest';
import {
  MIN_RETAIL_MARKUP_CENTS,
  MAX_RETAIL_CENTS,
  minimumRetailCentsForWholesale,
  calculateResellerSplitCents,
  createConnectExpressAccount,
  createConnectAccountLink,
  createResellerCheckoutSession,
} from '@/lib/stripe-connect';

describe('calculateResellerSplitCents', () => {
  it('computes totals, Stripe fee reserve, applicationFeePercent, and operator margin', () => {
    const split = calculateResellerSplitCents(1900, 3800, 10);
    expect(split.totalChargeCents).toBe(38000);
    expect(split.wholesaleTotalCents).toBe(19000);
    expect(split.stripeFeeReservePerSeatCents).toBe(141);
    expect(split.requiredPlatformPerSeatCents).toBe(2041);
    expect(split.applicationFeePercent).toBe(53.72);
    // Platform fee always covers >= wholesale + Stripe fee reserve without shortfall
    expect(Math.floor((split.totalChargeCents * split.applicationFeePercent) / 100)).toBeGreaterThanOrEqual(
      split.requiredPlatformPerSeatCents * 10
    );
  });

  it('enforces minimum retail floor covering wholesale + Stripe fee + operator markup', () => {
    expect(MIN_RETAIL_MARKUP_CENTS).toBe(200);
    const minChat = minimumRetailCentsForWholesale(900);
    expect(() => calculateResellerSplitCents(900, minChat - 1, 5)).toThrow(/retailCents/i);
    const split = calculateResellerSplitCents(900, minChat, 5);
    expect(split.applicationFeePercent).toBeLessThanOrEqual(95);
    expect(Math.floor((split.totalChargeCents * split.applicationFeePercent) / 100)).toBeGreaterThanOrEqual(
      split.requiredPlatformPerSeatCents * 5
    );
  });

  it('rejects retailCents above MAX_RETAIL_CENTS or below phone fee ceiling', () => {
    const minPhone = minimumRetailCentsForWholesale(3900);
    expect(() => calculateResellerSplitCents(3900, 4100, 1)).toThrow(/retailCents/i);
    const phoneSplit = calculateResellerSplitCents(3900, minPhone, 500);
    expect(phoneSplit.applicationFeePercent).toBeLessThanOrEqual(95);
    expect(() => calculateResellerSplitCents(900, MAX_RETAIL_CENTS + 1, 1)).toThrow(/exceed/i);
  });

  it('rejects retailCents below wholesale + MIN_RETAIL_MARKUP_CENTS', () => {
    expect(() => calculateResellerSplitCents(1900, 2099, 5)).toThrow(/margin|markup|retail/i);
    expect(() => calculateResellerSplitCents(1900, 1900, 5)).toThrow(/margin|markup|retail/i);
    expect(() => calculateResellerSplitCents(1900, 1000, 5)).toThrow(/margin|markup|retail/i);
  });

  it('rejects invalid seats or non-positive wholesaleCents', () => {
    expect(() => calculateResellerSplitCents(1900, 2500, 0)).toThrow(/seats/i);
    expect(() => calculateResellerSplitCents(1900, 2500, 501)).toThrow(/seats/i);
    expect(() => calculateResellerSplitCents(1900, 2500, 2.5)).toThrow(/seats/i);
    expect(() => calculateResellerSplitCents(0, 2500, 5)).toThrow(/wholesale/i);
    expect(() => calculateResellerSplitCents(-100, 2500, 5)).toThrow(/wholesale/i);
  });
});

describe('createConnectExpressAccount', () => {
  it('POSTs to /v1/accounts with express type, capabilities, and orgId metadata', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'acct_12345' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const result = await createConnectExpressAccount(
      'sk_test_connect',
      { orgId: 'org-op-1', email: 'op@acme.com' },
      mockFetch as unknown as typeof fetch
    );

    expect(result).toEqual({ id: 'acct_12345' });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('https://api.stripe.com/v1/accounts');
    expect((init as RequestInit).method).toBe('POST');
    expect((init as RequestInit).headers).toMatchObject({
      Authorization: 'Bearer sk_test_connect',
      'Content-Type': 'application/x-www-form-urlencoded',
    });

    const body = new URLSearchParams(String((init as RequestInit).body));
    expect(body.get('type')).toBe('express');
    expect(body.get('capabilities[card_payments][requested]')).toBe('true');
    expect(body.get('capabilities[transfers][requested]')).toBe('true');
    expect(body.get('metadata[orgId]')).toBe('org-op-1');
    expect(body.get('email')).toBe('op@acme.com');
  });

  it('throws on Stripe HTTP error or network failure', async () => {
    const errFetch = vi.fn().mockResolvedValue(new Response('invalid_request', { status: 400 }));
    await expect(
      createConnectExpressAccount(
        'sk_test_connect',
        { orgId: 'org-op-1' },
        errFetch as unknown as typeof fetch
      )
    ).rejects.toThrow(/400/);

    const netFetch = vi.fn().mockRejectedValue(new Error('network down'));
    await expect(
      createConnectExpressAccount(
        'sk_test_connect',
        { orgId: 'org-op-1' },
        netFetch as unknown as typeof fetch
      )
    ).rejects.toThrow(/network down/);
  });
});

describe('createConnectAccountLink', () => {
  it('POSTs to /v1/account_links with account_onboarding type', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ url: 'https://connect.stripe.com/setup/e/acct_12345', expires_at: 1700000000 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const result = await createConnectAccountLink(
      'sk_test_connect',
      {
        accountId: 'acct_12345',
        refreshUrl: 'https://app.xpelevator.com/operator?connect=refresh',
        returnUrl: 'https://app.xpelevator.com/operator?connect=complete',
      },
      mockFetch as unknown as typeof fetch
    );

    expect(result.url).toBe('https://connect.stripe.com/setup/e/acct_12345');
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('https://api.stripe.com/v1/account_links');
    const body = new URLSearchParams(String((init as RequestInit).body));
    expect(body.get('account')).toBe('acct_12345');
    expect(body.get('type')).toBe('account_onboarding');
    expect(body.get('refresh_url')).toBe('https://app.xpelevator.com/operator?connect=refresh');
    expect(body.get('return_url')).toBe('https://app.xpelevator.com/operator?connect=complete');
  });
});

describe('createResellerCheckoutSession', () => {
  it('POSTs subscription checkout session with destination transfer_data and application_fee_percent', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'cs_reseller_1',
          url: 'https://checkout.stripe.com/c/pay/cs_reseller_1',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const result = await createResellerCheckoutSession(
      'sk_test_connect',
      {
        clientOrgId: 'org-client-1',
        operatorOrgId: 'org-op-1',
        connectAccountId: 'acct_op_1',
        tierId: 'voice',
        seats: 10,
        retailCents: 3800,
        successUrl: 'https://app.xpelevator.com/operator?checkout=success',
        cancelUrl: 'https://app.xpelevator.com/operator?checkout=cancelled',
        customerEmail: 'buyer@client.com',
      },
      mockFetch as unknown as typeof fetch
    );

    expect(result.id).toBe('cs_reseller_1');
    expect(result.url).toBe('https://checkout.stripe.com/c/pay/cs_reseller_1');
    expect(result.split).toMatchObject({
      totalChargeCents: 38000,
      wholesaleTotalCents: 19000,
      applicationFeePercent: 53.72,
    });

    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions');
    const body = new URLSearchParams(String((init as RequestInit).body));
    expect(body.get('mode')).toBe('subscription');
    expect(body.get('line_items[0][price_data][unit_amount]')).toBe('3800');
    expect(body.get('line_items[0][price_data][currency]')).toBe('usd');
    expect(body.get('line_items[0][price_data][recurring][interval]')).toBe('month');
    expect(body.get('line_items[0][quantity]')).toBe('10');
    expect(body.get('subscription_data[transfer_data][destination]')).toBe('acct_op_1');
    expect(body.get('subscription_data[application_fee_percent]')).toBe('53.72');
    expect(body.get('subscription_data[metadata][orgId]')).toBe('org-client-1');
    expect(body.get('subscription_data[metadata][operatorOrgId]')).toBe('org-op-1');
    expect(body.get('subscription_data[metadata][tierId]')).toBe('voice');
    expect(body.get('metadata[orgId]')).toBe('org-client-1');
    expect(body.get('metadata[tierId]')).toBe('voice');
    expect(body.get('metadata[seats]')).toBe('10');
    expect(body.get('customer_email')).toBe('buyer@client.com');
  });

  it('rejects retailCents below margin floor before calling fetch', async () => {
    const mockFetch = vi.fn();
    await expect(
      createResellerCheckoutSession(
        'sk_test_connect',
        {
          clientOrgId: 'org-client-1',
          operatorOrgId: 'org-op-1',
          connectAccountId: 'acct_op_1',
          tierId: 'voice',
          seats: 5,
          retailCents: 2000, // wholesale is 1900; floor is 2100
          successUrl: 'https://app.xpelevator.com/operator?ok=1',
          cancelUrl: 'https://app.xpelevator.com/operator?cancel=1',
        },
        mockFetch as unknown as typeof fetch
      )
    ).rejects.toThrow(/margin|markup|retail/i);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
