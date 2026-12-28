/**
 * Stateless 7-day HMAC-SHA256 org member invite tokens using Web Crypto
 * (`crypto.subtle`). Cloudflare Workers safe — no Node `crypto` or `Buffer`.
 */

export const INVITE_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface InviteTokenInput {
  email: string;
  orgId: string;
  role: 'ADMIN' | 'MEMBER';
}

export interface VerifiedInviteToken extends InviteTokenInput {
  exp: number;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): Uint8Array | null {
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padLen = (4 - (input.length % 4)) % 4;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

const TOKEN_PURPOSE = 'org-invite';

interface InviteTokenPayload extends VerifiedInviteToken {
  typ: 'org-invite';
}

async function signPayload(payloadB64: string, secret: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(`${TOKEN_PURPOSE}:${payloadB64}`)
  );
  return new Uint8Array(sig);
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

/**
 * Create a signed 7-day invite token bound to `{ email, orgId, role }`.
 */
export async function createInviteToken(
  input: InviteTokenInput,
  secret: string,
  nowMs: number = Date.now()
): Promise<string> {
  const email = input.email.trim().toLowerCase();
  const orgId = input.orgId.trim();
  if (!email || !email.includes('@')) {
    throw new Error('Valid email is required to create an invite token');
  }
  if (!orgId) {
    throw new Error('orgId is required to create an invite token');
  }
  if (input.role !== 'ADMIN' && input.role !== 'MEMBER') {
    throw new Error('Invalid invite role');
  }
  if (!secret) {
    throw new Error('Secret is required to sign an invite token');
  }

  const payload: InviteTokenPayload = {
    typ: TOKEN_PURPOSE,
    email,
    orgId,
    role: input.role,
    exp: nowMs + INVITE_TOKEN_TTL_MS,
  };
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const sig = await signPayload(payloadB64, secret);
  return `${payloadB64}.${toBase64Url(sig)}`;
}

/**
 * Verify a signed invite token's HMAC signature (constant-time) and expiry.
 * Returns `{ email, orgId, role, exp }` when valid, or `null` otherwise.
 */
export async function verifyInviteToken(
  token: string,
  secret: string,
  nowMs: number = Date.now()
): Promise<VerifiedInviteToken | null> {
  if (!token || !secret) return null;

  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [payloadB64, sigB64] = parts;

  const actualSig = fromBase64Url(sigB64);
  if (!actualSig) return null;

  try {
    const expectedSig = await signPayload(payloadB64, secret);
    if (!constantTimeEqual(expectedSig, actualSig)) return null;

    const payloadBytes = fromBase64Url(payloadB64);
    if (!payloadBytes) return null;

    const parsed = JSON.parse(decoder.decode(payloadBytes)) as Partial<InviteTokenPayload>;
    if (
      parsed.typ !== TOKEN_PURPOSE ||
      typeof parsed.email !== 'string' ||
      !parsed.email.includes('@') ||
      typeof parsed.orgId !== 'string' ||
      !parsed.orgId.trim() ||
      (parsed.role !== 'ADMIN' && parsed.role !== 'MEMBER') ||
      typeof parsed.exp !== 'number' ||
      !Number.isFinite(parsed.exp)
    ) {
      return null;
    }

    if (nowMs > parsed.exp) return null;

    return {
      email: parsed.email.trim().toLowerCase(),
      orgId: parsed.orgId.trim(),
      role: parsed.role,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}
