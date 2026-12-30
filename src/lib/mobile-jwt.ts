/**
 * Stateless HMAC-SHA256 Bearer JWT helper for native XPElevator mobile clients
 * using Web Crypto (`crypto.subtle`) — Cloudflare Workers safe (no Node built-ins).
 */
import { getRuntimeEnv } from '@/lib/runtime-env';

export const MOBILE_JWT_ISSUER = 'xpelevator' as const;
export const MOBILE_JWT_AUDIENCE = 'xpelevator-mobile' as const;
export const MOBILE_JWT_TTL_SECONDS = 3600;
export const MIN_MOBILE_JWT_SECRET_LENGTH = 32;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class MobileJwtSecretError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MobileJwtSecretError';
  }
}

export interface MobileJwtClaims {
  sub: string;
  iss: typeof MOBILE_JWT_ISSUER;
  aud: typeof MOBILE_JWT_AUDIENCE;
  iat: number;
  exp: number;
  email?: string | null;
  name?: string | null;
  dbUserId?: string;
}

export interface MobileXpSummary {
  totalXp: number;
  level: number;
  completedSessions: number;
  totalSessions: number;
  averageScore: number | null;
  lastSessionAt: string | null;
}

function assertValidSecret(secret: string | undefined): string {
  const trimmed = secret?.trim();
  if (!trimmed || trimmed.length < MIN_MOBILE_JWT_SECRET_LENGTH) {
    throw new MobileJwtSecretError(`Mobile JWT signing secret missing or shorter than ${MIN_MOBILE_JWT_SECRET_LENGTH} characters`);
  }
  return trimmed;
}

export function getMobileJwtSecret(): string {
  return assertValidSecret(getRuntimeEnv('MOBILE_JWT_SECRET') ?? getRuntimeEnv('AUTH_SECRET'));
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): Uint8Array | null {
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function signHmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(data)));
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function mintMobileJwt(
  input: { userId: string; email?: string | null; name?: string | null; dbUserId?: string },
  opts: { secret?: string; nowSeconds?: number; ttlSeconds?: number } = {}
): Promise<{ token: string; expiresAt: string; claims: MobileJwtClaims }> {
  const userId = input.userId.trim();
  if (!userId) throw new Error('userId is required to mint a mobile JWT');
  const secret = assertValidSecret(opts.secret ?? getMobileJwtSecret());
  const iat = Math.floor(opts.nowSeconds ?? Date.now() / 1000);
  const exp = iat + (opts.ttlSeconds ?? MOBILE_JWT_TTL_SECONDS);
  const claims: MobileJwtClaims = {
    sub: userId, iss: MOBILE_JWT_ISSUER, aud: MOBILE_JWT_AUDIENCE, iat, exp,
    ...(input.email !== undefined ? { email: input.email } : {}),
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.dbUserId ? { dbUserId: input.dbUserId } : {}),
  };
  const signingInput = `${toBase64Url(encoder.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })))}.${toBase64Url(encoder.encode(JSON.stringify(claims)))}`;
  const sig = await signHmac(secret, signingInput);
  return { token: `${signingInput}.${toBase64Url(sig)}`, expiresAt: new Date(exp * 1000).toISOString(), claims };
}

export async function verifyMobileJwt(
  token: string,
  opts: { secret?: string; nowSeconds?: number } = {}
): Promise<MobileJwtClaims | null> {
  const secret = assertValidSecret(opts.secret ?? getMobileJwtSecret());
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const headerBytes = fromBase64Url(headerB64);
  const payloadBytes = fromBase64Url(payloadB64);
  const actualSig = fromBase64Url(sigB64);
  if (!headerBytes || !payloadBytes || !actualSig) return null;
  try {
    const header = JSON.parse(decoder.decode(headerBytes)) as { alg?: unknown; typ?: unknown };
    if (header.alg !== 'HS256' || (header.typ !== undefined && header.typ !== 'JWT')) return null;
    if (!constantTimeEqual(await signHmac(secret, `${headerB64}.${payloadB64}`), actualSig)) return null;
    const parsed = JSON.parse(decoder.decode(payloadBytes)) as Partial<MobileJwtClaims>;
    const nowSeconds = Math.floor(opts.nowSeconds ?? Date.now() / 1000);
    if (
      parsed.iss !== MOBILE_JWT_ISSUER || parsed.aud !== MOBILE_JWT_AUDIENCE ||
      typeof parsed.sub !== 'string' || !parsed.sub.trim() ||
      typeof parsed.iat !== 'number' || !Number.isFinite(parsed.iat) ||
      typeof parsed.exp !== 'number' || !Number.isFinite(parsed.exp) || nowSeconds >= parsed.exp
    ) return null;
    return {
      sub: parsed.sub.trim(), iss: MOBILE_JWT_ISSUER, aud: MOBILE_JWT_AUDIENCE, iat: parsed.iat, exp: parsed.exp,
      email: typeof parsed.email === 'string' ? parsed.email : null,
      name: typeof parsed.name === 'string' ? parsed.name : null,
      ...(typeof parsed.dbUserId === 'string' && parsed.dbUserId ? { dbUserId: parsed.dbUserId } : {}),
    };
  } catch {
    return null;
  }
}

export function extractBearerToken(authHeader: string | null): string | null {
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : null;
}

export function computeMobileXpSummary(row: {
  totalSessions?: number | null; completedSessions?: number | null; averageScore?: number | null; lastSessionAt?: string | Date | null;
}): MobileXpSummary {
  const totalSessions = Math.max(0, Number(row.totalSessions ?? 0));
  const completedSessions = Math.max(0, Number(row.completedSessions ?? 0));
  const averageScore = typeof row.averageScore === 'number' && Number.isFinite(row.averageScore) ? Math.round(row.averageScore * 10) / 10 : null;
  const totalXp = completedSessions * 100 + Math.round((averageScore ?? 0) * completedSessions * 10);
  const lastSessionAt = row.lastSessionAt instanceof Date ? row.lastSessionAt.toISOString() : typeof row.lastSessionAt === 'string' && row.lastSessionAt ? row.lastSessionAt : null;
  return { totalXp, level: Math.floor(totalXp / 500) + 1, completedSessions, totalSessions, averageScore, lastSessionAt };
}
