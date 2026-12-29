import { describe, it, expect } from 'vitest';
import {
  EMBED_MAX_TURNS,
  EMBED_STATE_TTL_MS,
  signEmbedState,
  verifyEmbedState,
  findEmbedScenario,
} from '@/lib/embed-token';
import { signAuditionState } from '@/lib/auditions';

const TEST_SECRET = 'test-embed-secret-0123456789abcdef';

describe('embed-token (Web Crypto HMAC-SHA256)', () => {
  it('signs and verifies a valid embed state token round-trip', async () => {
    const now = 1_700_000_000_000;
    const history = [
      { role: 'customer' as const, content: 'My invoice doubled this month.' },
      { role: 'user' as const, content: 'Let me check the line items right away.' },
    ];

    const token = await signEmbedState(
      {
        scenarioId: 'surprise-invoice',
        turnCount: 1,
        history,
      },
      TEST_SECRET,
      now
    );

    expect(token.split('.')).toHaveLength(2);

    const verified = await verifyEmbedState(token, TEST_SECRET, 'surprise-invoice', now + 5_000);
    expect(verified).not.toBeNull();
    expect(verified?.typ).toBe('embed-state');
    expect(verified?.scenarioId).toBe('surprise-invoice');
    expect(verified?.turnCount).toBe(1);
    expect(verified?.history).toEqual(history);
    expect(verified?.exp).toBe(now + EMBED_STATE_TTL_MS);
  });

  it('allows turnCount 0 for initial GET token and up to EMBED_MAX_TURNS', async () => {
    const now = 1_700_000_000_000;
    const token0 = await signEmbedState(
      { scenarioId: 'surprise-invoice', turnCount: 0, history: [] },
      TEST_SECRET,
      now
    );
    const verified0 = await verifyEmbedState(token0, TEST_SECRET, 'surprise-invoice', now);
    expect(verified0?.turnCount).toBe(0);

    const token3 = await signEmbedState(
      { scenarioId: 'surprise-invoice', turnCount: EMBED_MAX_TURNS, history: [] },
      TEST_SECRET,
      now
    );
    const verified3 = await verifyEmbedState(token3, TEST_SECRET, 'surprise-invoice', now);
    expect(verified3?.turnCount).toBe(EMBED_MAX_TURNS);
  });

  it('rejects a tampered payload or signature', async () => {
    const now = 1_700_000_000_000;
    const token = await signEmbedState(
      { scenarioId: 'surprise-invoice', turnCount: 1, history: [] },
      TEST_SECRET,
      now
    );

    const [payloadB64, sigB64] = token.split('.');
    // Flip a character in the signature
    const badSig = (sigB64[0] === 'A' ? 'B' : 'A') + sigB64.slice(1);
    expect(await verifyEmbedState(`${payloadB64}.${badSig}`, TEST_SECRET, 'surprise-invoice', now)).toBeNull();

    // Tamper with payload
    const badPayload = (payloadB64[0] === 'A' ? 'B' : 'A') + payloadB64.slice(1);
    expect(await verifyEmbedState(`${badPayload}.${sigB64}`, TEST_SECRET, 'surprise-invoice', now)).toBeNull();
  });

  it('rejects a token verified with the wrong secret', async () => {
    const now = 1_700_000_000_000;
    const token = await signEmbedState(
      { scenarioId: 'surprise-invoice', turnCount: 0, history: [] },
      TEST_SECRET,
      now
    );
    expect(await verifyEmbedState(token, 'different-secret', 'surprise-invoice', now)).toBeNull();
  });

  it('rejects an expired token past 30-minute TTL', async () => {
    const now = 1_700_000_000_000;
    const token = await signEmbedState(
      { scenarioId: 'surprise-invoice', turnCount: 1, history: [] },
      TEST_SECRET,
      now
    );
    expect(
      await verifyEmbedState(token, TEST_SECRET, 'surprise-invoice', now + EMBED_STATE_TTL_MS + 1)
    ).toBeNull();
  });

  it('rejects a token replayed against a different scenarioId', async () => {
    const now = 1_700_000_000_000;
    const token = await signEmbedState(
      { scenarioId: 'surprise-invoice', turnCount: 1, history: [] },
      TEST_SECRET,
      now
    );
    expect(
      await verifyEmbedState(token, TEST_SECRET, 'churn-risk-escalation', now)
    ).toBeNull();
  });

  it('enforces domain separation: rejects an audition-state token signed with the same secret', async () => {
    const now = 1_700_000_000_000;
    const auditionToken = await signAuditionState(
      {
        slug: 'surprise-invoice',
        candidateEmail: 'a@b.com',
        turn: 1,
        history: [],
      },
      TEST_SECRET,
      now
    );
    expect(
      await verifyEmbedState(auditionToken, TEST_SECRET, 'surprise-invoice', now)
    ).toBeNull();
  });

  it('rejects malformed tokens and empty secrets', async () => {
    expect(await verifyEmbedState('', TEST_SECRET, 'surprise-invoice')).toBeNull();
    expect(await verifyEmbedState('not-a-token', TEST_SECRET, 'surprise-invoice')).toBeNull();
    expect(await verifyEmbedState('a.b.c', TEST_SECRET, 'surprise-invoice')).toBeNull();
    expect(await verifyEmbedState('abc.def', '', 'surprise-invoice')).toBeNull();
  });
});

describe('findEmbedScenario', () => {
  it('resolves scenarios by scenario key, packId:key, packId:index, and slugified title', () => {
    const byKey = findEmbedScenario('surprise-invoice');
    expect(byKey).not.toBeNull();
    expect(byKey?.pack.id).toBe('saas-support-essentials');
    expect(byKey?.scenario.key).toBe('surprise-invoice');

    const byPackKey = findEmbedScenario('saas-support-essentials:surprise-invoice');
    expect(byPackKey?.scenario.key).toBe('surprise-invoice');

    const byPackIndex = findEmbedScenario('saas-support-essentials:1');
    expect(byPackIndex?.scenario.key).toBe('surprise-invoice');

    const bySlugTitle = findEmbedScenario('the-invoice-doubled-this-month');
    expect(bySlugTitle?.scenario.key).toBe('surprise-invoice');

    // Public homepage sandbox slugs
    for (const sbId of ['angry-churn', 'price-shock', 'skeptical-client']) {
      const sb = findEmbedScenario(sbId);
      expect(sb).not.toBeNull();
      expect(sb?.id).toBe(sbId);
    }
  });

  it('returns null for unknown scenario identifiers', () => {
    expect(findEmbedScenario('does-not-exist')).toBeNull();
    expect(findEmbedScenario('saas-support-essentials:999')).toBeNull();
    expect(findEmbedScenario('')).toBeNull();
  });
});
