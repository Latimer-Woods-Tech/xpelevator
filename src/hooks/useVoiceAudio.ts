'use client';

/**
 * useVoiceAudio — deep client audio engine for Midnight Studio voice mode.
 *
 * Responsibilities:
 *  1. Consumes sentence chunks from `useChatSession` and prefetches chunk N+1
 *     from `POST /api/voice/speak` (`audio/mpeg`) while playing chunk N.
 *  2. Routes neural playback through a single `AudioContext` -> `AnalyserNode`
 *     (`fftSize = 64`), exposing `getAmplitude()` (0..1 RMS) for 60fps Audio Orb
 *     rendering with zero React re-renders.
 *  3. Supports <50ms barge-in (`stopAll()`): aborts every in-flight fetch,
 *     pauses active audio, revokes blob URLs, cancels Web Speech synthesis, and
 *     flushes the playback queue.
 *  4. Falls back cleanly and stickily to `window.speechSynthesis` if neural TTS
 *     is unavailable (`503` / `403` / `401` / network error).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoicePersonaKey } from '@/lib/voice-personas';

export type VoiceEngineMode = 'neural' | 'web-speech';

export interface UseVoiceAudioOptions {
  persona?: VoicePersonaKey;
  selectedVoiceName?: string | null;
  onSpeakingChange?: (speaking: boolean) => void;
}

export interface UseVoiceAudioResult {
  engineMode: VoiceEngineMode;
  isSpeaking: boolean;
  enqueueChunk: (text: string) => void;
  stopAll: () => void;
  /** Call synchronously inside a user touch/click gesture to unlock iOS Web Audio. */
  unlockAudio: () => void;
  /** Returns current output RMS amplitude in [0, 1] for 60fps orb animation. */
  getAmplitude: () => number;
}

interface QueuedChunk {
  id: number;
  text: string;
  controller: AbortController;
  promise: Promise<Blob | null>;
}

const NON_RETRYABLE_STATUSES = new Set([401, 403, 503]);

export async function transcribeAudioBlob(blob: Blob): Promise<string | null> {
  if (typeof fetch !== 'function' || blob.size === 0 || blob.size > 2 * 1024 * 1024) {
    return null;
  }
  try {
    const res = await fetch('/api/voice/transcribe', {
      method: 'POST',
      headers: {
        'Content-Type': blob.type || 'audio/webm',
      },
      body: blob,
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as { transcript?: unknown } | null;
    return typeof data?.transcript === 'string' && data.transcript.trim().length > 0
      ? data.transcript.trim()
      : null;
  } catch {
    return null;
  }
}

export function useVoiceAudio({
  persona = 'default',
  selectedVoiceName = null,
  onSpeakingChange,
}: UseVoiceAudioOptions = {}): UseVoiceAudioResult {
  const [engineMode, setEngineMode] = useState<VoiceEngineMode>('neural');
  const [isSpeaking, setIsSpeaking] = useState(false);

  const engineModeRef = useRef<VoiceEngineMode>('neural');
  const queueRef = useRef<QueuedChunk[]>([]);
  const activeItemRef = useRef<QueuedChunk | null>(null);
  const playingRef = useRef(false);
  const nextIdRef = useRef(1);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeUrlRef = useRef<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const timeDomainRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const syntheticSpeakingRef = useRef(false);
  const onSpeakingChangeRef = useRef(onSpeakingChange);

  useEffect(() => {
    onSpeakingChangeRef.current = onSpeakingChange;
  }, [onSpeakingChange]);

  const setSpeakingState = useCallback((next: boolean) => {
    setIsSpeaking(next);
    onSpeakingChangeRef.current?.(next);
  }, []);

  const switchToWebSpeech = useCallback(() => {
    if (engineModeRef.current !== 'web-speech') {
      engineModeRef.current = 'web-speech';
      setEngineMode('web-speech');
    }
  }, []);

  const speakWithWebSpeech = useCallback(
    (text: string): Promise<void> => {
      return new Promise((resolve) => {
        const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
        if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
          resolve();
          return;
        }
        const utter = new SpeechSynthesisUtterance(text);
        utter.rate = 1.0;
        utter.pitch = 1.0;
        utter.volume = 1.0;

        const pickBest = (voiceList: SpeechSynthesisVoice[]) =>
          voiceList.find(
            (v) =>
              v.lang.startsWith('en') &&
              (v.name.includes('Natural') || v.name.includes('Neural') || v.name.includes('Online'))
          ) ??
          voiceList.find((v) => v.lang.startsWith('en-US')) ??
          voiceList.find((v) => v.lang.startsWith('en')) ??
          null;

        const voices = synth.getVoices();
        const voice = selectedVoiceName
          ? (voices.find((v) => v.name === selectedVoiceName) ?? pickBest(voices))
          : pickBest(voices);
        if (voice) utter.voice = voice;

        syntheticSpeakingRef.current = true;
        const done = () => {
          syntheticSpeakingRef.current = false;
          resolve();
        };
        utter.onend = done;
        utter.onerror = done;
        synth.speak(utter);
      });
    },
    [selectedVoiceName]
  );

  const ensureAnalyser = useCallback((audioEl: HTMLAudioElement) => {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      if (!analyserRef.current) {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.78;
        analyserRef.current = analyser;
        timeDomainRef.current = new Uint8Array(new ArrayBuffer(analyser.fftSize));
      }
      const source = ctx.createMediaElementSource(audioEl);
      source.connect(analyserRef.current);
      analyserRef.current.connect(ctx.destination);
    } catch {
      // AudioContext routing is best-effort; playback still proceeds directly.
    }
  }, []);

  const unlockAudio = useCallback(() => {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    try {
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      if (audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
    } catch {
      // Best-effort iOS gesture unlock
    }
  }, []);

  const playBlob = useCallback(
    (blob: Blob): Promise<boolean> => {
      return new Promise((resolve) => {
        if (typeof URL === 'undefined' || typeof Audio === 'undefined') {
          resolve(false);
          return;
        }
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        activeAudioRef.current = audio;
        activeUrlRef.current = url;

        ensureAnalyser(audio);

        let settled = false;
        const finish = (played: boolean) => {
          if (settled) return;
          settled = true;
          if (activeAudioRef.current === audio) activeAudioRef.current = null;
          if (activeUrlRef.current === url) activeUrlRef.current = null;
          URL.revokeObjectURL(url);
          resolve(played);
        };

        audio.onended = () => finish(true);
        audio.onerror = () => finish(false);
        audio.play().catch(() => finish(false));
      });
    },
    [ensureAnalyser]
  );

  const drainQueue = useCallback(async () => {
    if (playingRef.current) return;
    playingRef.current = true;
    setSpeakingState(true);

    try {
      while (queueRef.current.length > 0) {
        const item = queueRef.current.shift()!;
        activeItemRef.current = item;
        if (item.controller.signal.aborted) continue;

        const blob = await item.promise;
        if (item.controller.signal.aborted) continue;

        if (blob) {
          const played = await playBlob(blob);
          if (!played && !item.controller.signal.aborted) {
            await speakWithWebSpeech(item.text);
          }
        } else {
          await speakWithWebSpeech(item.text);
        }
      }
    } finally {
      activeItemRef.current = null;
      playingRef.current = false;
      if (queueRef.current.length === 0) {
        setSpeakingState(false);
      }
    }
  }, [playBlob, setSpeakingState, speakWithWebSpeech]);

  const fetchNeuralChunk = useCallback(
    async (text: string, signal: AbortSignal): Promise<Blob | null> => {
      if (engineModeRef.current === 'web-speech' || typeof fetch !== 'function') {
        return null;
      }
      try {
        const res = await fetch('/api/voice/speak', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, persona }),
          signal,
        });
        if (!res.ok) {
          if (NON_RETRYABLE_STATUSES.has(res.status)) {
            switchToWebSpeech();
          }
          return null;
        }
        const ct = res.headers.get('content-type') ?? '';
        if (!ct.includes('audio/')) {
          return null;
        }
        return await res.blob();
      } catch {
        if (!signal.aborted) {
          switchToWebSpeech();
        }
        return null;
      }
    },
    [persona, switchToWebSpeech]
  );

  const enqueueChunk = useCallback(
    (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;

      const controller = new AbortController();
      // Start fetching immediately so chunk N+1 prefetches while chunk N plays.
      const promise = fetchNeuralChunk(text, controller.signal);

      queueRef.current.push({
        id: nextIdRef.current++,
        text,
        controller,
        promise,
      });

      void drainQueue();
    },
    [drainQueue, fetchNeuralChunk]
  );

  const stopAll = useCallback(() => {
    if (activeItemRef.current) {
      activeItemRef.current.controller.abort();
      activeItemRef.current = null;
    }
    for (const item of queueRef.current) {
      item.controller.abort();
    }
    queueRef.current = [];

    if (activeAudioRef.current) {
      activeAudioRef.current.onended = null;
      activeAudioRef.current.onerror = null;
      activeAudioRef.current.pause();
      activeAudioRef.current = null;
    }
    if (activeUrlRef.current) {
      URL.revokeObjectURL(activeUrlRef.current);
      activeUrlRef.current = null;
    }

    syntheticSpeakingRef.current = false;
    if (typeof window !== 'undefined') {
      window.speechSynthesis?.cancel();
    }

    playingRef.current = false;
    setSpeakingState(false);
  }, [setSpeakingState]);

  const getAmplitude = useCallback((): number => {
    const analyser = analyserRef.current;
    const buf = timeDomainRef.current;
    if (analyser && buf && activeAudioRef.current && !activeAudioRef.current.paused) {
      analyser.getByteTimeDomainData(buf);
      let sumSquares = 0;
      for (let i = 0; i < buf.length; i++) {
        const centered = (buf[i] - 128) / 128;
        sumSquares += centered * centered;
      }
      const rms = Math.sqrt(sumSquares / buf.length);
      return Math.min(1, rms * 2.8);
    }

    if (syntheticSpeakingRef.current) {
      // Smooth organic fallback pulse when Web Speech API is active (browser
      // speechSynthesis does not expose a Web Audio node).
      const t = performance.now() / 180;
      return 0.28 + 0.22 * Math.abs(Math.sin(t) * Math.cos(t * 0.63));
    }

    return 0;
  }, []);

  useEffect(() => {
    return () => {
      stopAll();
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, [stopAll]);

  return {
    engineMode,
    isSpeaking,
    enqueueChunk,
    stopAll,
    unlockAudio,
    getAmplitude,
  };
}
