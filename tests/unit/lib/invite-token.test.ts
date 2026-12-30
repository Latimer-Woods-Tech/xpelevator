import { describe, it, expect } from 'vitest';
import {
  INVITE_TOKEN_TTL_MS,
  createInviteToken,
  verifyInviteToken,
} from '@/lib/invite-token';

describe('invite-token (7-day signed HMAC-SHA256 tokens)', () => {
  const secret = 'test-auth-secret-for-invites';
  const baseNow = 1_700_000_000_000;

  it('creates and verifies a valid invite token within 7-day TTL', async () => {
    const token = await createInviteToken(
      { email: 'Trainee@Acme.com ', orgId: 'org-42', role: 'MEMBER' },
      secret,
      baseNow
    );

    const verified = await verifyInviteToken(
      token,
      secret,
      baseNow + INVITE_TOKEN_TTL_MS - 1_000
    );
    expect(verified).toEqual({
      email: 'trainee@acme.com',
      orgId: 'org-42',
      role: 'MEMBER',
      exp: baseNow + INVITE_TOKEN_TTL_MS,
    });
  });

  it('rejects an expired invite token (after 7 days)', async () => {
    const token = await createInviteToken(
      { email: 'admin@acme.com', orgId: 'org-42', role: 'ADMIN' },
      secret,
      baseNow
    );

    const verified = await verifyInviteToken(
      token,
      secret,
      baseNow + INVITE_TOKEN_TTL_MS + 1
    );
    expect(verified).toBeNull();
  });

  it('rejects a tampered token or wrong secret', async () => {
    const token = await createInviteToken(
      { email: 'trainee@acme.com', orgId: 'org-42', role: 'MEMBER' },
      secret,
      baseNow
    );

    const [payload, sig] = token.split('.');
    const tamperedSig = `${payload}.${sig.startsWith('A') ? 'B' : 'A'}${sig.slice(1)}`;
    const tamperedPayload = `${payload.startsWith('A') ? 'B' : 'A'}${payload.slice(1)}.${sig}`;
    expect(await verifyInviteToken(tamperedSig, secret, baseNow)).toBeNull();
    expect(await verifyInviteToken(tamperedPayload, secret, baseNow)).toBeNull();
    expect(await verifyInviteToken(token, 'wrong-secret', baseNow)).toBeNull();
    expect(await verifyInviteToken('not-a-valid-token', secret, baseNow)).toBeNull();
  });
});
