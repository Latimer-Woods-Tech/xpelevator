import { describe, it, expect, vi } from 'vitest';
import {
  planForTierId,
  verifyStripeWebhookSignature,
  resolvePriceIdByLookupKey,
  createWholesaleCheckoutSession,
} from '@/lib/stripe';

async function computeStripeSig(
  payload: string,
  secret: string,
  timestamp: number
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign(
    'HMAC',
    key,
    enc.encode(`${timestamp}.${payload}`)
  );
  const hex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `t=${timestamp},v1=${hex}`;
}

describe('planForTierId', () => {
  it('maps chat → FREE, voice → PRO, phone → ENTERPRISE', () => {
    expect(planForTierId('chat')).toBe('FREE');
    expect(planForTierId('voice')).toBe('PRO');
    expect(planForTierId('phone')).toBe('ENTERPRISE');
  });

  it('falls back to FREE for unknown tier ids', () => {
    expect(planForTierId('unknown')).toBe('FREE');
    expect(planForTierId('')).toBe('FREE');
  });
});

describe('verifyStripeWebhookSignature', () => {
  const secret = 'whsec_test_secret_12345';
  const payload = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' });

  it('returns true for a valid signature within the 300s tolerance', async () => {
    const nowSec = 1_700_000_100;
    const sigHeader = await computeStripeSig(payload, secret, nowSec - 60);
    await expect(
      verifyStripeWebhookSignature(payload, sigHeader, secret, nowSec)
    ).resolves.toBe(true);
  });

  it('returns false for an expired timestamp (> 300s old)', async () => {
    const nowSec = 1_700_000_500;
    const sigHeader = await computeStripeSig(payload, secret, nowSec - 301);
    await expect(
      verifyStripeWebhookSignature(payload, sigHeader, secret, nowSec)
    ).resolves.toBe(false);
  });

  it('returns false for a tampered payload', async () => {
    const nowSec = 1_700_000_100;
    const sigHeader = await computeStripeSig(payload, secret, nowSec);
    await expect(
      verifyStripeWebhookSignature(payload + ' ', sigHeader, secret, nowSec)
    ).resolves.toBe(false);
  });

  it('returns false for a wrong secret or malformed header', async () => {
    const nowSec = 1_700_000_100;
    const sigHeader = await computeStripeSig(payload, 'whsec_other', nowSec);
    await expect(
      verifyStripeWebhookSignature(payload, sigHeader, secret, nowSec)
    ).resolves.toBe(false);
    await expect(
      verifyStripeWebhookSignature(payload, null, secret, nowSec)
    ).resolves.toBe(false);
    await expect(
      verifyStripeWebhookSignature(payload, 'malformed', secret, nowSec)
    ).resolves.toBe(false);
  });
});

describe('resolvePriceIdByLookupKey & createWholesaleCheckoutSession', () => {
  it('resolves an active price id by lookup_key', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: [{ id: 'price_voice_123' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const priceId = await resolvePriceIdByLookupKey(
      'sk_test_123',
      'xpelevator_seat_voice_monthly',
      mockFetch as unknown as typeof fetch
    );
    expect(priceId).toBe('price_voice_123');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(String(url)).toContain('lookup_keys[]=xpelevator_seat_voice_monthly');
    expect((init as RequestInit).headers).toMatchObject({
      Authorization: 'Bearer sk_test_123',
    });
  });

  it('creates a subscription checkout session using resolved price id', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [{ id: 'price_voice_123' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'cs_test_abc',
            url: 'https://checkout.stripe.com/c/pay/cs_test_abc',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    const session = await createWholesaleCheckoutSession(
      'sk_test_123',
      {
        orgId: 'org-42',
        tierId: 'voice',
        seats: 15,
        successUrl: 'https://app.xpelevator.com/billing?ok=1',
        cancelUrl: 'https://app.xpelevator.com/billing?cancel=1',
        customerEmail: 'admin@acme.com',
      },
      mockFetch as unknown as typeof fetch
    );

    expect(session).toEqual({
      id: 'cs_test_abc',
      url: 'https://checkout.stripe.com/c/pay/cs_test_abc',
    });

    const [postUrl, postInit] = mockFetch.mock.calls[1];
    expect(postUrl).toBe('https://api.stripe.com/v1/checkout/sessions');
    const body = new URLSearchParams(String((postInit as RequestInit).body));
    expect(body.get('mode')).toBe('subscription');
    expect(body.get('client_reference_id')).toBe('org-42');
    expect(body.get('line_items[0][price]')).toBe('price_voice_123');
    expect(body.get('line_items[0][quantity]')).toBe('15');
    expect(body.get('metadata[orgId]')).toBe('org-42');
    expect(body.get('metadata[tierId]')).toBe('voice');
    expect(body.get('metadata[seats]')).toBe('15');
  });

  it('falls back to inline price_data with tier.wholesaleCents when no Stripe Price exists yet', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'cs_test_inline',
            url: 'https://checkout.stripe.com/c/pay/cs_test_inline',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    const session = await createWholesaleCheckoutSession(
      'sk_test_123',
      {
        orgId: 'org-99',
        tierId: 'phone',
        seats: 5,
        successUrl: 'https://app.xpelevator.com/billing?ok=1',
        cancelUrl: 'https://app.xpelevator.com/billing?cancel=1',
      },
      mockFetch as unknown as typeof fetch
    );

    expect(session.id).toBe('cs_test_inline');
    const [, postInit] = mockFetch.mock.calls[1];
    const body = new URLSearchParams(String((postInit as RequestInit).body));
    expect(body.get('line_items[0][price]')).toBeNull();
    expect(body.get('line_items[0][price_data][currency]')).toBe('usd');
    expect(body.get('line_items[0][price_data][unit_amount]')).toBe('3900');
    expect(body.get('line_items[0][price_data][recurring][interval]')).toBe('month');
    expect(body.get('line_items[0][quantity]')).toBe('5');
  });
});
