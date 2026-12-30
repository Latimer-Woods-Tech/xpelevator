import { describe, it, expect, vi } from 'vitest';

// The per-IP rate limiter (#157) is exercised in its own suites; here it is a
// pass-through so this test focuses on the pack-catalog contract.
vi.mock('@/lib/rate-limit', () => ({
  enforceRateLimit: vi.fn().mockResolvedValue(null),
}));

import { GET } from '@/app/api/scenario-packs/route';
import { SCENARIO_PACKS } from '@/lib/scenario-packs';

const req = () => new Request('http://localhost/api/scenario-packs');

// Deterministic: the route has no DB / auth / secret dependency — it serialises
// the pure pack catalog. Verifies the public contract end-to-end (handler →
// Response → JSON) the operator /library surface consumes, and re-asserts the
// hidden-mechanic boundary at the HTTP boundary (defence in depth for R-021).
describe('GET /api/scenario-packs', () => {
  it('returns 200 with a public, cacheable pack catalog', async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe(
      'public, s-maxage=300, stale-while-revalidate=3600'
    );

    const body = await res.json();
    expect(body.packCount).toBe(11);
    expect(body.packCount).toBe(SCENARIO_PACKS.length);
    expect(Array.isArray(body.packs)).toBe(true);
    expect(body.packs.length).toBe(11);
    expect(body.packs[0]).toHaveProperty('vertical');
    expect(body.packs[0]).toHaveProperty('role');
    expect(body.packs[0].scenarios[0]).toHaveProperty('summary');

    const practitionerPack = body.packs.find(
      (p: { id: string }) => p.id === 'selfprime-practitioner-mastery',
    );
    expect(practitionerPack).toBeDefined();
    expect(practitionerPack.role).toBe('Certified Practitioner');
    expect(practitionerPack.scenarioCount).toBe(4);
    expect(new Set(practitionerPack.modalities)).toEqual(new Set(['CHAT', 'VOICE', 'PHONE']));
  });

  it('never leaks a scenario script (persona / objective / hints)', async () => {
    const res = await GET(req());
    const text = JSON.stringify(await res.json());
    expect(text).not.toMatch(/customerPersona/);
    expect(text).not.toMatch(/customerObjective/);
    expect(text).not.toMatch(/hints/);
    expect(text).not.toMatch(/"script"/);
    // and never the banned word on any public string
    expect(text).not.toMatch(/\bAI\b/);
  });
});
