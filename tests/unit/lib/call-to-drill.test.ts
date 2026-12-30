import { describe, it, expect } from 'vitest';
import {
  verifyCallBridgeSignature,
  signCallBridgePayload,
  validateCallToDrillPayload,
  scrubCallToDrillPayload,
  CALL_BRIDGE_TOLERANCE_SEC,
} from '@/lib/call-to-drill';

describe('verifyCallBridgeSignature', () => {
  const secret = 'whsec_test_call_bridge_secret_12345';
  const rawBody = JSON.stringify({
    source: 'ringtwice',
    callId: 'call_abc123',
    transcript: 'Customer: I was billed twice for my monthly subscription and need help.',
  });
  const nowSec = 1_750_000_000;

  it('verifies a valid t=<unixSec>,v1=<hex> HMAC-SHA256 signature within tolerance', async () => {
    const sigHeader = await signCallBridgePayload(rawBody, secret, nowSec - 10);
    const valid = await verifyCallBridgeSignature(rawBody, sigHeader, secret, nowSec);
    expect(valid).toBe(true);
  });

  it('accepts uppercase hex in v1 signature', async () => {
    const sigHeader = await signCallBridgePayload(rawBody, secret, nowSec);
    const upperHeader = sigHeader.replace(/v1=([0-9a-f]+)/, (_, hex: string) => `v1=${hex.toUpperCase()}`);
    const valid = await verifyCallBridgeSignature(rawBody, upperHeader, secret, nowSec);
    expect(valid).toBe(true);
  });

  it('rejects a tampered body', async () => {
    const sigHeader = await signCallBridgePayload(rawBody, secret, nowSec);
    const valid = await verifyCallBridgeSignature(`${rawBody} `, sigHeader, secret, nowSec);
    expect(valid).toBe(false);
  });

  it('rejects a wrong secret', async () => {
    const sigHeader = await signCallBridgePayload(rawBody, secret, nowSec);
    const valid = await verifyCallBridgeSignature(rawBody, sigHeader, 'wrong_secret', nowSec);
    expect(valid).toBe(false);
  });

  it('rejects timestamps older than 300s (replay protection)', async () => {
    const expiredTs = nowSec - (CALL_BRIDGE_TOLERANCE_SEC + 1);
    const sigHeader = await signCallBridgePayload(rawBody, secret, expiredTs);
    const valid = await verifyCallBridgeSignature(rawBody, sigHeader, secret, nowSec);
    expect(valid).toBe(false);
  });

  it('rejects timestamps further than 300s in the future', async () => {
    const futureTs = nowSec + CALL_BRIDGE_TOLERANCE_SEC + 1;
    const sigHeader = await signCallBridgePayload(rawBody, secret, futureTs);
    const valid = await verifyCallBridgeSignature(rawBody, sigHeader, secret, nowSec);
    expect(valid).toBe(false);
  });

  it('accepts timestamps right on the 300s boundary', async () => {
    const boundaryTs = nowSec - CALL_BRIDGE_TOLERANCE_SEC;
    const sigHeader = await signCallBridgePayload(rawBody, secret, boundaryTs);
    const valid = await verifyCallBridgeSignature(rawBody, sigHeader, secret, nowSec);
    expect(valid).toBe(true);
  });

  it('fails closed on missing, empty, or malformed headers and empty secret', async () => {
    expect(await verifyCallBridgeSignature(rawBody, null, secret, nowSec)).toBe(false);
    expect(await verifyCallBridgeSignature(rawBody, '', secret, nowSec)).toBe(false);
    expect(await verifyCallBridgeSignature(rawBody, 'v1=deadbeef', secret, nowSec)).toBe(false);
    expect(await verifyCallBridgeSignature(rawBody, `t=${nowSec}`, secret, nowSec)).toBe(false);
    expect(await verifyCallBridgeSignature(rawBody, `t=notanumber,v1=deadbeef`, secret, nowSec)).toBe(false);
    expect(await verifyCallBridgeSignature(rawBody, `t=${nowSec},v1=not-hex!`, secret, nowSec)).toBe(false);
    const sigHeader = await signCallBridgePayload(rawBody, secret, nowSec);
    expect(await verifyCallBridgeSignature(rawBody, sigHeader, '', nowSec)).toBe(false);
  });
});

describe('validateCallToDrillPayload', () => {
  const validBase = {
    source: 'ringtwice',
    callId: 'rt-call-001',
    transcript: 'Customer: My HVAC unit stopped cooling right after yesterday service visit.',
  };

  it('accepts valid payloads for all allowed sources', () => {
    for (const source of ['ringtwice', 'word-is-bond', 'manual'] as const) {
      const res = validateCallToDrillPayload({
        ...validBase,
        source,
        vertical: 'HVAC Dispatch',
        modality: 'PHONE',
        difficulty: 'hard',
        save: true,
        orgId: 'org-123',
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.source).toBe(source);
        expect(res.value.callId).toBe('rt-call-001');
        expect(res.value.modality).toBe('PHONE');
        expect(res.value.difficulty).toBe('hard');
        expect(res.value.save).toBe(true);
        expect(res.value.orgId).toBe('org-123');
      }
    }
  });

  it('rejects null, arrays, and non-object inputs', () => {
    expect(validateCallToDrillPayload(null).ok).toBe(false);
    expect(validateCallToDrillPayload([]).ok).toBe(false);
    expect(validateCallToDrillPayload('hello').ok).toBe(false);
  });

  it('rejects invalid source', () => {
    const res = validateCallToDrillPayload({ ...validBase, source: 'unknown-pbx' });
    expect(res.ok).toBe(false);
  });

  it('enforces callId length 1..120 chars', () => {
    expect(validateCallToDrillPayload({ ...validBase, callId: '' }).ok).toBe(false);
    expect(validateCallToDrillPayload({ ...validBase, callId: '   ' }).ok).toBe(false);
    expect(validateCallToDrillPayload({ ...validBase, callId: 'x'.repeat(121) }).ok).toBe(false);
    expect(validateCallToDrillPayload({ ...validBase, callId: 'x'.repeat(120) }).ok).toBe(true);
  });

  it('enforces transcript length 20..20000 chars', () => {
    expect(validateCallToDrillPayload({ ...validBase, transcript: 'too short' }).ok).toBe(false);
    expect(validateCallToDrillPayload({ ...validBase, transcript: 'a'.repeat(20_001) }).ok).toBe(false);
    expect(validateCallToDrillPayload({ ...validBase, transcript: 'a'.repeat(20) }).ok).toBe(true);
    expect(validateCallToDrillPayload({ ...validBase, transcript: 'a'.repeat(20_000) }).ok).toBe(true);
  });

  it('rejects invalid optional modality, difficulty, save, or orgId types', () => {
    expect(validateCallToDrillPayload({ ...validBase, modality: 'SMS' }).ok).toBe(false);
    expect(validateCallToDrillPayload({ ...validBase, difficulty: 'extreme' }).ok).toBe(false);
    expect(validateCallToDrillPayload({ ...validBase, save: 'yes' }).ok).toBe(false);
    expect(validateCallToDrillPayload({ ...validBase, orgId: 42 }).ok).toBe(false);
  });
});

describe('scrubCallToDrillPayload', () => {
  it('redacts PII from BOTH transcript and full vertical BEFORE truncating vertical to 80 chars', () => {
    const longVertical =
      'Regional home services emergency dispatch escalation queue located at 742 Evergreen Terrace';
    const result = scrubCallToDrillPayload({
      source: 'word-is-bond',
      callId: 'wib-99',
      transcript:
        'Caller jane.doe@example.com called from 555-234-5678 regarding SSN 123-45-6789 and billing.',
      vertical: longVertical,
      save: false,
    });

    expect(result.redactedTranscript).not.toContain('jane.doe@example.com');
    expect(result.redactedTranscript).not.toContain('555-234-5678');
    expect(result.redactedTranscript).not.toContain('123-45-6789');
    expect(result.redactedTranscript).toContain('[REDACTED_EMAIL]');
    expect(result.redactedTranscript).toContain('[REDACTED_PHONE]');
    expect(result.redactedTranscript).toContain('[REDACTED_SSN]');

    expect(result.redactedVertical).toBeDefined();
    expect(result.redactedVertical!.length).toBeLessThanOrEqual(80);
    expect(result.redactedVertical).not.toContain('742 Evergreen');
    expect(result.piiRedacted.counts.email).toBe(1);
    expect(result.piiRedacted.counts.phone).toBe(1);
    expect(result.piiRedacted.counts.ssn).toBe(1);
    expect(result.piiRedacted.counts.address).toBe(1);
    expect(result.piiRedacted.total).toBe(4);
  });
});
