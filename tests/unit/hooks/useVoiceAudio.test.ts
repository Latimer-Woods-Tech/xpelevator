// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useVoiceAudio, transcribeAudioBlob } from '@/hooks/useVoiceAudio';

class FakeUtterance {
  text: string;
  voice: unknown = null;
  rate = 1;
  pitch = 1;
  volume = 1;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

describe('useVoiceAudio', () => {
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    (globalThis as unknown as Record<string, unknown>).SpeechSynthesisUtterance = FakeUtterance;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    delete (window as unknown as Record<string, unknown>).speechSynthesis;
    vi.restoreAllMocks();
  });

  it('falls back stickily to web-speech when /api/voice/speak returns 503', async () => {
    const spoken: FakeUtterance[] = [];
    const speak = vi.fn((u: FakeUtterance) => {
      spoken.push(u);
      u.onend?.();
    });
    const cancel = vi.fn();
    (window as unknown as Record<string, unknown>).speechSynthesis = {
      speaking: false,
      pending: false,
      getVoices: () => [],
      speak,
      cancel,
    };

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ fallback: 'web-speech' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const { result } = renderHook(() => useVoiceAudio({ persona: 'angry' }));

    act(() => {
      result.current.enqueueChunk('Why did my bill double?');
    });

    await waitFor(() => expect(speak).toHaveBeenCalledTimes(1));
    expect(spoken[0].text).toBe('Why did my bill double?');
    expect(result.current.engineMode).toBe('web-speech');

    // Second chunk skips neural fetch because fallback is sticky
    act(() => {
      result.current.enqueueChunk('Answer me right now.');
    });
    await waitFor(() => expect(speak).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('aborts in-flight neural fetches and cancels synthesis on stopAll (barge-in)', async () => {
    const cancel = vi.fn();
    (window as unknown as Record<string, unknown>).speechSynthesis = {
      speaking: false,
      pending: false,
      getVoices: () => [],
      speak: vi.fn(),
      cancel,
    };

    let capturedSignal: AbortSignal | undefined;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>(() => {
        // stays pending until aborted
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const { result } = renderHook(() => useVoiceAudio());

    act(() => {
      result.current.enqueueChunk('First sentence being fetched.');
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(capturedSignal?.aborted).toBe(false);

    act(() => {
      result.current.stopAll();
    });

    expect(capturedSignal?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(result.current.isSpeaking).toBe(false);
  });

  it('transcribeAudioBlob returns transcript on 200 and null on 503', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ transcript: 'I can waive that fee today.', confidence: 0.98 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    ) as unknown as typeof fetch;

    const blob = new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])], { type: 'audio/webm' });
    const text = await transcribeAudioBlob(blob);
    expect(text).toBe('I can waive that fee today.');

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ fallback: 'web-speech' }), { status: 503 })
    ) as unknown as typeof fetch;

    const fallback = await transcribeAudioBlob(blob);
    expect(fallback).toBeNull();
  });
});
