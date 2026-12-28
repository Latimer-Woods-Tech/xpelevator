import { describe, it, expect, vi } from 'vitest';

// The per-IP rate limiter (#157) is exercised in its own suites; here it is a
// pass-through so this test focuses on the plan-catalog contract.
vi.mock('@/lib/rate-limit', () => ({
  enforceRateLimit: vi.fn().mockResolvedValue(null),
}));

import { GET } from '@/app/api/plans/route';

const req = () => new Request('http://localhost/api/plans');

// Deterministic: the route has no DB / auth / secret dependency — it just
// serialises the pure plan catalog. Verifies the public contract end-to-end
// (handler → Response → JSON) the operator pricing/signup surface will consume.
describe('GET /api/plans', () => {
  it('returns 200 with a public, cacheable seat-plan catalog', async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe(
      'public, s-maxage=300, stale-while-revalidate=3600'
    );

    const body = await res.json();
    expect(body.billing.model).toBe('seat-based-subscription');
    expect(body.tiers.map((t: { id: string }) => t.id)).toEqual([
      'chat',
      'voice',
      'phone',
    ]);
    // Public payload carries founder-approved wholesale pricing and omits internal wiring.
    expect(body.currency).toBe('USD');
    expect(body.platformFeeCents).toBe(0);
    expect(
      body.tiers.map((t: { id: string; wholesaleCents: number; monthlyMinuteCap: number | null }) => ({
        id: t.id,
        wholesaleCents: t.wholesaleCents,
        monthlyMinuteCap: t.monthlyMinuteCap,
      }))
    ).toEqual([
      { id: 'chat', wholesaleCents: 900, monthlyMinuteCap: null },
      { id: 'voice', wholesaleCents: 1900, monthlyMinuteCap: 120 },
      { id: 'phone', wholesaleCents: 3900, monthlyMinuteCap: 90 },
    ]);
    expect(JSON.stringify(body)).not.toMatch(/stripeLookupKey/);
  });
});
