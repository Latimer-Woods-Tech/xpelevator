import { describe, it, expect } from 'vitest';
import {
  CERTIFICATE_MIN_SCORE,
  CERTIFICATE_MIN_DISTINCT_SCENARIOS,
  CERT_CODE_REGEX,
  generateCertCode,
  isValidCertCode,
  evaluateCertificateEligibility,
  formatPublicCertificateView,
} from '@/lib/certificates';

describe('certificates constants & code generation', () => {
  it('exports expected readiness thresholds', () => {
    expect(CERTIFICATE_MIN_SCORE).toBe(8.0);
    expect(CERTIFICATE_MIN_DISTINCT_SCENARIOS).toBe(2);
  });

  it('generateCertCode produces XPE-XXXX-XXXX without ambiguous characters', () => {
    const codes = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const code = generateCertCode();
      expect(code).toMatch(CERT_CODE_REGEX);
      expect(isValidCertCode(code)).toBe(true);
      // Exclude ambiguous 0, O, 1, I from the random segments
      const body = code.slice(4);
      expect(body).not.toMatch(/[0O1I]/);
      codes.add(code);
    }
    expect(codes.size).toBe(50);
  });

  it('isValidCertCode rejects malformed codes', () => {
    expect(isValidCertCode('XPE-ABCD-2345')).toBe(true);
    expect(isValidCertCode('xpe-abcd-2345')).toBe(false);
    expect(isValidCertCode('BAD-ABCD-2345')).toBe(false);
    expect(isValidCertCode('XPE-ABC-2345')).toBe(false);
    expect(isValidCertCode('')).toBe(false);
  });
});

describe('evaluateCertificateEligibility (transfer-tested)', () => {
  it('rejects empty sessions', () => {
    const res = evaluateCertificateEligibility([]);
    expect(res).toEqual({
      eligible: false,
      passedDistinctScenarios: 0,
      requiredDistinctScenarios: 2,
      minScore: 8.0,
      avgScore: null,
      qualifyingSessionIds: [],
    });
  });

  it('rejects a single passing scenario', () => {
    const res = evaluateCertificateEligibility([
      { sessionId: 's1', scenarioId: 'sc-1', avgScore: 8.5 },
    ]);
    expect(res.eligible).toBe(false);
    expect(res.passedDistinctScenarios).toBe(1);
    expect(res.qualifyingSessionIds).toEqual(['s1']);
  });

  it('rejects 2 passes on the SAME scenario (must be transfer-tested across distinct scenarios)', () => {
    const res = evaluateCertificateEligibility([
      { sessionId: 's1', scenarioId: 'sc-1', avgScore: 8.2 },
      { sessionId: 's2', scenarioId: 'sc-1', avgScore: 9.1 },
    ]);
    expect(res.eligible).toBe(false);
    expect(res.passedDistinctScenarios).toBe(1);
    expect(res.qualifyingSessionIds).toEqual(['s2']);
  });

  it('rejects distinct scenarios scoring below 8.0', () => {
    const res = evaluateCertificateEligibility([
      { sessionId: 's1', scenarioId: 'sc-1', avgScore: 8.5 },
      { sessionId: 's2', scenarioId: 'sc-2', avgScore: 7.99 },
    ]);
    expect(res.eligible).toBe(false);
    expect(res.passedDistinctScenarios).toBe(1);
    expect(res.qualifyingSessionIds).toEqual(['s1']);
  });

  it('accepts 2 distinct scenarios >= 8.0 and picks best score per scenario', () => {
    const res = evaluateCertificateEligibility([
      { sessionId: 's1', scenarioId: 'sc-1', avgScore: 7.0 },
      { sessionId: 's2', scenarioId: 'sc-1', avgScore: 8.0 },
      { sessionId: 's3', scenarioId: 'sc-2', avgScore: 9.0 },
      { sessionId: 's4', scenarioId: 'sc-2', avgScore: 8.4 },
    ]);
    expect(res.eligible).toBe(true);
    expect(res.passedDistinctScenarios).toBe(2);
    expect(res.requiredDistinctScenarios).toBe(2);
    expect(res.minScore).toBe(8.0);
    expect(res.avgScore).toBe(8.5);
    expect(res.qualifyingSessionIds).toEqual(['s2', 's3']);
  });
});

describe('formatPublicCertificateView', () => {
  it('returns only public fields and strips internal IDs, email, and transcripts', () => {
    const issued = new Date('2026-12-28T04:00:00.000Z');
    const view = formatPublicCertificateView({
      id: 'internal-uuid',
      certCode: 'XPE-A2B3-C4D5',
      orgId: 'org-secret',
      userId: 'user-secret',
      email: 'alice@example.com',
      transcript: [{ role: 'AGENT', content: 'private' }],
      passedSessionIds: ['s1', 's2'],
      holderName: 'Alice Rivera',
      orgDisplayName: 'Acme Sales Academy',
      trackName: 'Objection Handling',
      avgScore: 8.75,
      issuedAt: issued,
    });

    expect(view).toEqual({
      certCode: 'XPE-A2B3-C4D5',
      holderName: 'Alice Rivera',
      orgDisplayName: 'Acme Sales Academy',
      trackName: 'Objection Handling',
      avgScore: 8.75,
      issuedAt: '2026-12-28T04:00:00.000Z',
    });
    expect(Object.keys(view).sort()).toEqual([
      'avgScore',
      'certCode',
      'holderName',
      'issuedAt',
      'orgDisplayName',
      'trackName',
    ]);
  });
});
