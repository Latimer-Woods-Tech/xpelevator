import { describe, it, expect } from 'vitest';
import {
  createMagicLinkToken,
  verifyMagicLinkToken,
  MAGIC_LINK_TTL_MS,
} from '@/lib/magic-link';
import { createInviteToken, verifyInviteToken } from '@/lib/invite-token';

const SECRET = 'test-auth-secret-at-least-32-chars-long';
const NOW = 1_700_000_000_000;

describe('magic-link token signing & verification', () => {
  it('signs and verifies a valid token and normalizes email', async () => {
    const token = await createMagicLinkToken('  Alice@Example.COM ', SECRET, NOW);
    expect(token.split('.')).toHaveLength(2);

    const verified = await verifyMagicLinkToken(token, SECRET, NOW + 60_000);
    expect(verified).toEqual({ email: 'alice@example.com' });
  });

  it('rejects an expired token past the 15-minute TTL', async () => {
    expect(MAGIC_LINK_TTL_MS).toBe(15 * 60 * 1000);
    const token = await createMagicLinkToken('alice@example.com', SECRET, NOW);

    // Still valid right at the boundary
    const atExpiry = await verifyMagicLinkToken(
      token,
      SECRET,
      NOW + MAGIC_LINK_TTL_MS
    );
    expect(atExpiry).toEqual({ email: 'alice@example.com' });

    // Expired 1 ms after TTL
    const afterExpiry = await verifyMagicLinkToken(
      token,
      SECRET,
      NOW + MAGIC_LINK_TTL_MS + 1
    );
    expect(afterExpiry).toBeNull();
  });

  it('rejects a tampered signature or tampered payload', async () => {
    const token = await createMagicLinkToken('alice@example.com', SECRET, NOW);
    const [payload, sig] = token.split('.');

    // Flip a character in the signature
    const flippedChar = sig[0] === 'a' ? 'b' : 'a';
    const tamperedSig = `${payload}.${flippedChar}${sig.slice(1)}`;
    expect(await verifyMagicLinkToken(tamperedSig, SECRET, NOW + 1000)).toBeNull();

    // Tamper with payload
    const flippedPayloadChar = payload[0] === 'a' ? 'b' : 'a';
    const tamperedPayload = `${flippedPayloadChar}${payload.slice(1)}.${sig}`;
    expect(await verifyMagicLinkToken(tamperedPayload, SECRET, NOW + 1000)).toBeNull();

    // Malformed token strings
    expect(await verifyMagicLinkToken('', SECRET, NOW)).toBeNull();
    expect(await verifyMagicLinkToken('not-a-valid-token', SECRET, NOW)).toBeNull();
    expect(await verifyMagicLinkToken('a.b.c', SECRET, NOW)).toBeNull();
  });

  it('rejects a token verified with the wrong secret', async () => {
    const token = await createMagicLinkToken('alice@example.com', SECRET, NOW);
    const verified = await verifyMagicLinkToken(
      token,
      'completely-different-secret-value',
      NOW + 1000
    );
    expect(verified).toBeNull();
  });

  it('rejects cross-purpose tokens signed with the same secret (domain separation)', async () => {
    const inviteToken = await createInviteToken(
      { email: 'admin@example.com', orgId: 'org-1', role: 'ADMIN' },
      SECRET,
      NOW
    );
    expect(await verifyMagicLinkToken(inviteToken, SECRET, NOW + 1000)).toBeNull();

    const magicToken = await createMagicLinkToken('admin@example.com', SECRET, NOW);
    expect(await verifyInviteToken(magicToken, SECRET, NOW + 1000)).toBeNull();
  });
});
