/**
 * Pure, Cloudflare Workers-safe RingTwice / Word Is Bond real-call-to-drill
 * bridge utilities: Web Crypto HMAC-SHA256 webhook verification, strict payload
 * validation, and pre-LLM PII scrubbing.
 *
 * Zero Node.js built-ins, zero Buffer, zero process.env.
 */

import { redactPii, type PiiRedactionCounts } from '@/lib/pii-redact';
import type { ScenarioDifficulty, ScenarioModality } from '@/lib/scenario-compiler';

export const CALL_BRIDGE_TOLERANCE_SEC = 300;
export const MIN_CALL_ID_LENGTH = 1;
export const MAX_CALL_ID_LENGTH = 120;
export const MIN_TRANSCRIPT_LENGTH = 20;
export const MAX_TRANSCRIPT_LENGTH = 20_000;
export const MAX_VERTICAL_LENGTH = 80;

export type CallBridgeSource = 'ringtwice' | 'word-is-bond' | 'manual';

export interface ValidatedCallToDrillPayload {
  source: CallBridgeSource;
  callId: string;
  transcript: string;
  vertical?: string;
  modality?: ScenarioModality;
  difficulty?: ScenarioDifficulty;
  save: boolean;
  orgId?: string;
}

export type CallToDrillValidationResult =
  | { ok: true; value: ValidatedCallToDrillPayload }
  | { ok: false; error: string };

export interface ScrubbedCallToDrillInput {
  redactedTranscript: string;
  redactedVertical?: string;
  piiRedacted: {
    total: number;
    counts: PiiRedactionCounts;
  };
}

const VALID_SOURCES = new Set<CallBridgeSource>(['ringtwice', 'word-is-bond', 'manual']);
const VALID_MODALITIES = new Set<ScenarioModality>(['CHAT', 'VOICE', 'PHONE']);
const VALID_DIFFICULTIES = new Set<ScenarioDifficulty>(['easy', 'medium', 'hard']);
const HEX_64_RE = /^[0-9a-f]{64}$/;

const encoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function computeHmacSha256Hex(payload: string, secret: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(payload));
  return bytesToHex(new Uint8Array(sigBuf));
}

/**
 * Produce an `x-xpe-signature` header value (`t=<unixSec>,v1=<hex>`) using
 * pure Web Crypto HMAC-SHA256.
 */
export async function signCallBridgePayload(
  rawBody: string,
  secret: string,
  timestampSec: number = Math.floor(Date.now() / 1000)
): Promise<string> {
  const sigHex = await computeHmacSha256Hex(`${timestampSec}.${rawBody}`, secret);
  return `t=${timestampSec},v1=${sigHex}`;
}

/**
 * Verify an `x-xpe-signature` header (`t=<unixSec>,v1=<hex>`) using pure Web
 * Crypto HMAC-SHA256 with a 300-second replay window and constant-time hex
 * comparison.
 */
export async function verifyCallBridgeSignature(
  rawBody: string,
  sigHeader: string | null | undefined,
  secret: string,
  nowSec: number = Math.floor(Date.now() / 1000)
): Promise<boolean> {
  if (!sigHeader || !secret) return false;

  let timestampStr: string | null = null;
  const v1Signatures: string[] = [];

  for (const part of sigHeader.split(',')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key === 't' && !timestampStr) {
      timestampStr = val;
    } else if (key === 'v1' && val) {
      v1Signatures.push(val.toLowerCase());
    }
  }

  if (!timestampStr || v1Signatures.length === 0) return false;

  const timestamp = Number(timestampStr);
  if (!Number.isInteger(timestamp) || timestamp <= 0) return false;
  if (Math.abs(nowSec - timestamp) > CALL_BRIDGE_TOLERANCE_SEC) return false;

  const validHexCandidates = v1Signatures.filter((sig) => HEX_64_RE.test(sig));
  if (validHexCandidates.length === 0) return false;

  try {
    const expectedHex = await computeHmacSha256Hex(`${timestamp}.${rawBody}`, secret);
    let matched = false;
    for (const candidate of validHexCandidates) {
      if (constantTimeEqualHex(expectedHex, candidate)) {
        matched = true;
      }
    }
    return matched;
  } catch {
    return false;
  }
}

/**
 * Strictly validate an inbound call-to-drill JSON payload.
 */
export function validateCallToDrillPayload(input: unknown): CallToDrillValidationResult {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, error: 'Invalid JSON payload: expected an object' };
  }

  const body = input as Record<string, unknown>;

  if (typeof body.source !== 'string' || !VALID_SOURCES.has(body.source as CallBridgeSource)) {
    return {
      ok: false,
      error: "source must be one of 'ringtwice', 'word-is-bond', or 'manual'",
    };
  }

  if (typeof body.callId !== 'string') {
    return { ok: false, error: 'callId must be a string' };
  }
  const callId = body.callId.trim();
  if (callId.length < MIN_CALL_ID_LENGTH || callId.length > MAX_CALL_ID_LENGTH) {
    return {
      ok: false,
      error: `callId must be between ${MIN_CALL_ID_LENGTH} and ${MAX_CALL_ID_LENGTH} characters`,
    };
  }

  if (typeof body.transcript !== 'string') {
    return { ok: false, error: 'transcript must be a string' };
  }
  const transcript = body.transcript.trim();
  if (transcript.length < MIN_TRANSCRIPT_LENGTH || transcript.length > MAX_TRANSCRIPT_LENGTH) {
    return {
      ok: false,
      error: `transcript must be between ${MIN_TRANSCRIPT_LENGTH} and ${MAX_TRANSCRIPT_LENGTH} characters`,
    };
  }

  let vertical: string | undefined;
  if (body.vertical !== undefined) {
    if (typeof body.vertical !== 'string') {
      return { ok: false, error: 'vertical must be a string when provided' };
    }
    const trimmedVertical = body.vertical.trim();
    if (trimmedVertical.length > 0) {
      vertical = trimmedVertical;
    }
  }

  let modality: ScenarioModality | undefined;
  if (body.modality !== undefined) {
    if (
      typeof body.modality !== 'string' ||
      !VALID_MODALITIES.has(body.modality as ScenarioModality)
    ) {
      return { ok: false, error: "modality must be one of 'CHAT', 'VOICE', or 'PHONE'" };
    }
    modality = body.modality as ScenarioModality;
  }

  let difficulty: ScenarioDifficulty | undefined;
  if (body.difficulty !== undefined) {
    if (
      typeof body.difficulty !== 'string' ||
      !VALID_DIFFICULTIES.has(body.difficulty as ScenarioDifficulty)
    ) {
      return { ok: false, error: "difficulty must be one of 'easy', 'medium', or 'hard'" };
    }
    difficulty = body.difficulty as ScenarioDifficulty;
  }

  let save = false;
  if (body.save !== undefined) {
    if (typeof body.save !== 'boolean') {
      return { ok: false, error: 'save must be a boolean when provided' };
    }
    save = body.save;
  }

  let orgId: string | undefined;
  if (body.orgId !== undefined) {
    if (typeof body.orgId !== 'string') {
      return { ok: false, error: 'orgId must be a string when provided' };
    }
    const trimmedOrgId = body.orgId.trim();
    if (trimmedOrgId.length > 0) {
      orgId = trimmedOrgId;
    }
  }

  return {
    ok: true,
    value: {
      source: body.source as CallBridgeSource,
      callId,
      transcript,
      vertical,
      modality,
      difficulty,
      save,
      orgId,
    },
  };
}

/**
 * Scrub PII from BOTH `transcript` and the FULL `vertical` string BEFORE any
 * truncation or external LLM call so boundary-crossing PII never leaks.
 */
export function scrubCallToDrillPayload(
  payload: Pick<ValidatedCallToDrillPayload, 'transcript' | 'vertical'>
): ScrubbedCallToDrillInput {
  const transcriptPii = redactPii(payload.transcript);
  const verticalPii = payload.vertical ? redactPii(payload.vertical) : null;

  const counts: PiiRedactionCounts = {
    email: transcriptPii.counts.email + (verticalPii?.counts.email ?? 0),
    ssn: transcriptPii.counts.ssn + (verticalPii?.counts.ssn ?? 0),
    card: transcriptPii.counts.card + (verticalPii?.counts.card ?? 0),
    phone: transcriptPii.counts.phone + (verticalPii?.counts.phone ?? 0),
    address: transcriptPii.counts.address + (verticalPii?.counts.address ?? 0),
  };

  return {
    redactedTranscript: transcriptPii.redactedText,
    redactedVertical: verticalPii
      ? verticalPii.redactedText.slice(0, MAX_VERTICAL_LENGTH)
      : undefined,
    piiRedacted: {
      total: transcriptPii.totalRedacted + (verticalPii?.totalRedacted ?? 0),
      counts,
    },
  };
}
