/**
 * Neural voice persona registry and audio payload validation helpers.
 *
 * Pure, zero-dependency, Cloudflare Workers-safe module shared by
 * `POST /api/voice/speak` and `POST /api/voice/transcribe`.
 *
 * Security invariants:
 *   - Caller-supplied persona keys are validated against a closed allow-list
 *     (`VOICE_PERSONA_KEYS`). Arbitrary ElevenLabs voice IDs are never accepted
 *     from request input (prevents SSRF / path-traversal against upstream URLs).
 *   - Optional environment voice-ID overrides are validated against a strict
 *     alphanumeric regex before use; malformed values silently fall back to the
 *     curated built-in voice IDs.
 *   - Inbound audio uploads are validated by both normalized MIME type and
 *     lightweight magic-byte signatures so spoofed non-audio files are rejected
 *     before reaching Deepgram.
 */

export const VOICE_PERSONA_KEYS = ['default', 'angry', 'skeptical', 'warm'] as const;
export type VoicePersonaKey = (typeof VOICE_PERSONA_KEYS)[number];

export const MAX_SPEAK_CHARS = 500;
export const MAX_TRANSCRIBE_BYTES = 2 * 1024 * 1024; // 2 MB

export const ALLOWED_AUDIO_MIME_TYPES = [
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/ogg',
] as const;
export type AllowedAudioMimeType = (typeof ALLOWED_AUDIO_MIME_TYPES)[number];

export interface VoiceSettings {
  stability: number;
  similarity_boost: number;
  style: number;
}

export interface ResolvedVoicePersona {
  persona: VoicePersonaKey;
  voiceId: string;
  voiceSettings: VoiceSettings;
}

/** Strict ElevenLabs voice ID format: 10–40 ASCII alphanumeric characters. */
const VOICE_ID_PATTERN = /^[A-Za-z0-9]{10,40}$/;

const BUILTIN_PERSONAS: Record<
  VoicePersonaKey,
  { voiceId: string; voiceSettings: VoiceSettings }
> = {
  default: {
    // Rachel (built-in ElevenLabs public voice)
    voiceId: '21m00Tcm4TlvDq8ikWAM',
    voiceSettings: { stability: 0.5, similarity_boost: 0.75, style: 0.2 },
  },
  angry: {
    // Adam (built-in ElevenLabs public voice)
    voiceId: 'pNInz6obpgDQGcFmaJgB',
    voiceSettings: { stability: 0.35, similarity_boost: 0.8, style: 0.65 },
  },
  skeptical: {
    // Bella (built-in ElevenLabs public voice)
    voiceId: 'EXAVITQu4vr4xnSDxMaL',
    voiceSettings: { stability: 0.55, similarity_boost: 0.75, style: 0.35 },
  },
  warm: {
    // Elli (built-in ElevenLabs public voice)
    voiceId: 'MF3mGyEYCl7XYWbV9V6O',
    voiceSettings: { stability: 0.6, similarity_boost: 0.8, style: 0.4 },
  },
};

export function isVoicePersonaKey(value: unknown): value is VoicePersonaKey {
  return (
    typeof value === 'string' &&
    (VOICE_PERSONA_KEYS as readonly string[]).includes(value)
  );
}

/**
 * Read optional persona voice-ID overrides from a runtime env getter.
 * Maps the configured GCP Secret Manager / CF Pages secret names onto
 * the curated persona keys.
 */
export function readEnvVoiceIds(
  getEnv: (key: string) => string | undefined
): Partial<Record<VoicePersonaKey, string>> {
  return {
    default: getEnv('ELEVENLABS_VOICE_DEFAULT'),
    angry: getEnv('ELEVENLABS_VOICE_CYPHER'),
    warm: getEnv('ELEVENLABS_VOICE_PRIME_SELF'),
  };
}

/**
 * Resolve a persona key to a validated ElevenLabs voice ID and tuned voice
 * settings. Returns `null` if `key` is not in `VOICE_PERSONA_KEYS`.
 */
export function resolveVoicePersona(
  key: unknown,
  envVoiceIds?: Partial<Record<VoicePersonaKey, string>>
): ResolvedVoicePersona | null {
  if (!isVoicePersonaKey(key)) {
    return null;
  }

  const builtin = BUILTIN_PERSONAS[key];
  const candidate = envVoiceIds?.[key]?.trim();
  const voiceId =
    candidate && VOICE_ID_PATTERN.test(candidate) ? candidate : builtin.voiceId;

  return {
    persona: key,
    voiceId,
    voiceSettings: { ...builtin.voiceSettings },
  };
}

/**
 * Strip codec/charset parameters (e.g. `audio/webm;codecs=opus` → `audio/webm`)
 * and validate against `ALLOWED_AUDIO_MIME_TYPES`.
 */
export function normalizeAudioContentType(
  rawHeader: string | null
): AllowedAudioMimeType | null {
  if (!rawHeader) return null;
  const base = rawHeader.split(';')[0]?.trim().toLowerCase() ?? '';
  if ((ALLOWED_AUDIO_MIME_TYPES as readonly string[]).includes(base)) {
    return base as AllowedAudioMimeType;
  }
  return null;
}

/**
 * Lightweight magic-byte sanity check for supported audio containers so
 * spoofed non-audio uploads (HTML, scripts, executables, random text) are
 * rejected before forwarding to Deepgram.
 */
export function hasValidAudioMagicBytes(
  bytes: Uint8Array,
  mime: string
): boolean {
  switch (mime) {
    case 'audio/webm':
      // EBML header: 0x1A 0x45 0xDF 0xA3
      return (
        bytes.length >= 4 &&
        bytes[0] === 0x1a &&
        bytes[1] === 0x45 &&
        bytes[2] === 0xdf &&
        bytes[3] === 0xa3
      );

    case 'audio/mp4':
      // ISO Base Media File Format: "ftyp" at byte offset 4
      return (
        bytes.length >= 8 &&
        bytes[4] === 0x66 &&
        bytes[5] === 0x74 &&
        bytes[6] === 0x79 &&
        bytes[7] === 0x70
      );

    case 'audio/mpeg': {
      // ID3v2 tag ("ID3") OR raw MPEG audio frame sync (11 set bits: 0xFF 0xE0)
      const hasId3 =
        bytes.length >= 3 &&
        bytes[0] === 0x49 &&
        bytes[1] === 0x44 &&
        bytes[2] === 0x33;
      const hasFrameSync =
        bytes.length >= 2 &&
        bytes[0] === 0xff &&
        (bytes[1] & 0xe0) === 0xe0;
      return hasId3 || hasFrameSync;
    }

    case 'audio/ogg':
      // Ogg capture pattern: "OggS"
      return (
        bytes.length >= 4 &&
        bytes[0] === 0x4f &&
        bytes[1] === 0x67 &&
        bytes[2] === 0x67 &&
        bytes[3] === 0x53
      );

    default:
      return false;
  }
}
