import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  MOBILE_JWT_AUDIENCE, MOBILE_JWT_ISSUER, MobileJwtSecretError,
  computeMobileXpSummary, extractBearerToken, getMobileJwtSecret, mintMobileJwt, verifyMobileJwt,
} from '@/lib/mobile-jwt';

const SECRET = 'xpelevator-test-mobile-jwt-secret-0123456789';

function b64UrlJson(obj: Record<string, unknown>): string {
  let bin = '';
  for (const b of new TextEncoder().encode(JSON.stringify(obj))) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function signRaw(header: Record<string, unknown>, payload: Record<string, unknown>, secret: string): Promise<string> {
  const input = `${b64UrlJson(header)}.${b64UrlJson(payload)}`;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(input)));
  let bin = '';
  for (const b of sig) bin += String.fromCharCode(b);
  return `${input}.${btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

describe('mobile-jwt', () => {
  const origMobileSecret = process.env.MOBILE_JWT_SECRET;
  const origAuthSecret = process.env.AUTH_SECRET;
  beforeEach(() => { delete process.env.MOBILE_JWT_SECRET; delete process.env.AUTH_SECRET; });
  afterEach(() => {
    if (origMobileSecret !== undefined) process.env.MOBILE_JWT_SECRET = origMobileSecret; else delete process.env.MOBILE_JWT_SECRET;
    if (origAuthSecret !== undefined) process.env.AUTH_SECRET = origAuthSecret; else delete process.env.AUTH_SECRET;
  });

  it('mints and verifies a round-trip HS256 JWT with expected claims', async () => {
    const now = 1_700_000_000;
    const { token, expiresAt, claims } = await mintMobileJwt(
      { userId: 'u-1', email: 'rep@xpelevator.com', name: 'Rep', dbUserId: 'db-1' },
      { secret: SECRET, nowSeconds: now, ttlSeconds: 600 }
    );
    expect(claims).toEqual({
      sub: 'u-1', iss: MOBILE_JWT_ISSUER, aud: MOBILE_JWT_AUDIENCE, iat: now, exp: now + 600,
      email: 'rep@xpelevator.com', name: 'Rep', dbUserId: 'db-1',
    });
    expect(expiresAt).toBe(new Date((now + 600) * 1000).toISOString());
    expect(JSON.parse(atob(token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')))).toEqual({ alg: 'HS256', typ: 'JWT' });
    await expect(verifyMobileJwt(token, { secret: SECRET, nowSeconds: now + 599 })).resolves.toEqual(claims);
  });

  it('rejects expired tokens', async () => {
    const now = 1_700_000_000;
    const { token } = await mintMobileJwt({ userId: 'u-1' }, { secret: SECRET, nowSeconds: now, ttlSeconds: 60 });
    await expect(verifyMobileJwt(token, { secret: SECRET, nowSeconds: now + 60 })).resolves.toBeNull();
  });

  it('rejects tampered signature or payload', async () => {
    const now = 1_700_000_000;
    const { token } = await mintMobileJwt({ userId: 'u-1' }, { secret: SECRET, nowSeconds: now });
    const [h, p, s] = token.split('.');
    const flipped = s.slice(0, -1) + (s.endsWith('A') ? 'B' : 'A');
    await expect(verifyMobileJwt(`${h}.${p}.${flipped}`, { secret: SECRET, nowSeconds: now })).resolves.toBeNull();
    const tampered = b64UrlJson({ sub: 'u-admin', iss: MOBILE_JWT_ISSUER, aud: MOBILE_JWT_AUDIENCE, iat: now, exp: now + 3600 });
    await expect(verifyMobileJwt(`${h}.${tampered}.${s}`, { secret: SECRET, nowSeconds: now })).resolves.toBeNull();
  });

  it('rejects wrong iss, wrong aud, wrong alg, and malformed tokens', async () => {
    const now = 1_700_000_000;
    const badIss = await signRaw({ alg: 'HS256', typ: 'JWT' }, { sub: 'u-1', iss: 'other', aud: MOBILE_JWT_AUDIENCE, iat: now, exp: now + 60 }, SECRET);
    const badAud = await signRaw({ alg: 'HS256', typ: 'JWT' }, { sub: 'u-1', iss: MOBILE_JWT_ISSUER, aud: 'web', iat: now, exp: now + 60 }, SECRET);
    const badAlg = await signRaw({ alg: 'none', typ: 'JWT' }, { sub: 'u-1', iss: MOBILE_JWT_ISSUER, aud: MOBILE_JWT_AUDIENCE, iat: now, exp: now + 60 }, SECRET);
    await expect(verifyMobileJwt(badIss, { secret: SECRET, nowSeconds: now })).resolves.toBeNull();
    await expect(verifyMobileJwt(badAud, { secret: SECRET, nowSeconds: now })).resolves.toBeNull();
    await expect(verifyMobileJwt(badAlg, { secret: SECRET, nowSeconds: now })).resolves.toBeNull();
    await expect(verifyMobileJwt('not-a-jwt', { secret: SECRET, nowSeconds: now })).resolves.toBeNull();
  });

  it('fails closed when secret is missing or too short', async () => {
    expect(() => getMobileJwtSecret()).toThrow(MobileJwtSecretError);
    process.env.MOBILE_JWT_SECRET = 'too-short';
    expect(() => getMobileJwtSecret()).toThrow(MobileJwtSecretError);
    await expect(mintMobileJwt({ userId: 'u-1' }, { secret: 'short' })).rejects.toThrow(MobileJwtSecretError);
    await expect(verifyMobileJwt('a.b.c', { secret: '' })).rejects.toThrow(MobileJwtSecretError);
    process.env.MOBILE_JWT_SECRET = SECRET;
    expect(getMobileJwtSecret()).toBe(SECRET);
  });

  it('extracts Bearer token and computes XP summary', () => {
    expect(extractBearerToken(null)).toBeNull();
    expect(extractBearerToken('Basic abc')).toBeNull();
    expect(extractBearerToken('Bearer tok.en.123')).toBe('tok.en.123');
    expect(computeMobileXpSummary({ totalSessions: 5, completedSessions: 3, averageScore: 8.45, lastSessionAt: new Date('2026-12-28T00:00:00.000Z') })).toEqual({
      totalXp: 555, level: 2, completedSessions: 3, totalSessions: 5, averageScore: 8.5, lastSessionAt: '2026-12-28T00:00:00.000Z',
    });
  });
});
