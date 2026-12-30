import { describe, it, expect } from 'vitest';
import {
  ALLOWED_AUDIO_MIME_TYPES,
  MAX_SPEAK_CHARS,
  MAX_TRANSCRIBE_BYTES,
  VOICE_PERSONA_KEYS,
  hasValidAudioMagicBytes,
  isVoicePersonaKey,
  normalizeAudioContentType,
  readEnvVoiceIds,
  resolveVoicePersona,
} from '@/lib/voice-personas';

describe('voice-personas', () => {
  it('exports expected constants', () => {
    expect(VOICE_PERSONA_KEYS).toEqual(['default', 'angry', 'skeptical', 'warm']);
    expect(MAX_SPEAK_CHARS).toBe(500);
    expect(MAX_TRANSCRIBE_BYTES).toBe(2 * 1024 * 1024);
    expect(ALLOWED_AUDIO_MIME_TYPES).toEqual([
      'audio/webm',
      'audio/mp4',
      'audio/mpeg',
      'audio/ogg',
    ]);
  });

  describe('resolveVoicePersona', () => {
    it('maps every allowed persona key to its built-in voice ID and settings', () => {
      expect(resolveVoicePersona('default')?.voiceId).toBe('21m00Tcm4TlvDq8ikWAM');
      expect(resolveVoicePersona('angry')?.voiceId).toBe('pNInz6obpgDQGcFmaJgB');
      expect(resolveVoicePersona('skeptical')?.voiceId).toBe('EXAVITQu4vr4xnSDxMaL');
      expect(resolveVoicePersona('warm')?.voiceId).toBe('MF3mGyEYCl7XYWbV9V6O');

      for (const key of VOICE_PERSONA_KEYS) {
        const resolved = resolveVoicePersona(key);
        expect(resolved).not.toBeNull();
        expect(resolved?.persona).toBe(key);
        expect(resolved?.voiceSettings.stability).toBeGreaterThan(0);
        expect(resolved?.voiceSettings.similarity_boost).toBeGreaterThan(0);
        expect(resolved?.voiceSettings.style).toBeGreaterThanOrEqual(0);
      }
    });

    it('rejects arbitrary voice IDs, path traversal, and non-string keys (SSRF guard)', () => {
      for (const bad of [
        '21m00Tcm4TlvDq8ikWAM',
        '../admin/secrets',
        'default?foo=bar',
        'angry/stream',
        '',
        'DEFAULT',
        null,
        undefined,
        42,
        {},
        ['default'],
      ]) {
        expect(isVoicePersonaKey(bad)).toBe(false);
        expect(resolveVoicePersona(bad)).toBeNull();
      }
    });

    it('prefers valid alphanumeric env voice ID overrides and ignores malformed ones', () => {
      const validOverride = 'AbCdEf1234567890XyZ';
      expect(
        resolveVoicePersona('default', { default: validOverride })?.voiceId
      ).toBe(validOverride);

      // Too short, contains slash/query, or whitespace-only → falls back safely
      for (const malformed of ['short', '../escape12345', 'valid12345?x=1', '   ']) {
        expect(
          resolveVoicePersona('angry', { angry: malformed })?.voiceId
        ).toBe('pNInz6obpgDQGcFmaJgB');
      }
    });

    it('maps env var names via readEnvVoiceIds', () => {
      const envMap: Record<string, string> = {
        ELEVENLABS_VOICE_DEFAULT: 'DefaultVoiceId12345',
        ELEVENLABS_VOICE_CYPHER: 'CypherVoiceId123456',
        ELEVENLABS_VOICE_PRIME_SELF: 'PrimeVoiceId1234567',
      };
      const overrides = readEnvVoiceIds((k) => envMap[k]);
      expect(resolveVoicePersona('default', overrides)?.voiceId).toBe(
        'DefaultVoiceId12345'
      );
      expect(resolveVoicePersona('angry', overrides)?.voiceId).toBe(
        'CypherVoiceId123456'
      );
      expect(resolveVoicePersona('warm', overrides)?.voiceId).toBe(
        'PrimeVoiceId1234567'
      );
      expect(resolveVoicePersona('skeptical', overrides)?.voiceId).toBe(
        'EXAVITQu4vr4xnSDxMaL'
      );
    });
  });

  describe('normalizeAudioContentType', () => {
    it('strips codec parameters and normalizes case', () => {
      expect(normalizeAudioContentType('audio/webm;codecs=opus')).toBe('audio/webm');
      expect(normalizeAudioContentType('AUDIO/MP4; codecs="mp4a.40.2"')).toBe('audio/mp4');
      expect(normalizeAudioContentType('audio/mpeg')).toBe('audio/mpeg');
      expect(normalizeAudioContentType('audio/ogg; codecs=opus')).toBe('audio/ogg');
    });

    it('rejects missing or unsupported content types', () => {
      expect(normalizeAudioContentType(null)).toBeNull();
      expect(normalizeAudioContentType('')).toBeNull();
      expect(normalizeAudioContentType('text/html')).toBeNull();
      expect(normalizeAudioContentType('application/json')).toBeNull();
      expect(normalizeAudioContentType('audio/wav')).toBeNull();
    });
  });

  describe('hasValidAudioMagicBytes', () => {
    it('accepts valid EBML webm bytes and rejects spoofed payload', () => {
      expect(
        hasValidAudioMagicBytes(
          new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00]),
          'audio/webm'
        )
      ).toBe(true);
      expect(
        hasValidAudioMagicBytes(new TextEncoder().encode('<html>hi</html>'), 'audio/webm')
      ).toBe(false);
    });

    it('accepts valid mp4 ftyp header at offset 4', () => {
      expect(
        hasValidAudioMagicBytes(
          new Uint8Array([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73]),
          'audio/mp4'
        )
      ).toBe(true);
      expect(
        hasValidAudioMagicBytes(new Uint8Array([0x66, 0x74, 0x79, 0x70]), 'audio/mp4')
      ).toBe(false);
    });

    it('accepts ID3 and MPEG frame sync bytes for audio/mpeg', () => {
      expect(
        hasValidAudioMagicBytes(new Uint8Array([0x49, 0x44, 0x33, 0x03]), 'audio/mpeg')
      ).toBe(true);
      expect(
        hasValidAudioMagicBytes(new Uint8Array([0xff, 0xfb, 0x90, 0x00]), 'audio/mpeg')
      ).toBe(true);
      expect(
        hasValidAudioMagicBytes(new Uint8Array([0x00, 0x01, 0x02, 0x03]), 'audio/mpeg')
      ).toBe(false);
    });

    it('accepts OggS header for audio/ogg', () => {
      expect(
        hasValidAudioMagicBytes(new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00]), 'audio/ogg')
      ).toBe(true);
      expect(
        hasValidAudioMagicBytes(new Uint8Array([0x4f, 0x67, 0x67, 0x00]), 'audio/ogg')
      ).toBe(false);
    });

    it('rejects unknown MIME types', () => {
      expect(
        hasValidAudioMagicBytes(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]), 'audio/wav')
      ).toBe(false);
    });
  });
});
