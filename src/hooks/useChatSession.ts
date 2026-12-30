'use client';

/**
 * useChatSession — core state + SSE message loop for all simulation modes
 * (CHAT, VOICE). Extracted so UI components (text chat, voice) share one
 * source of truth without prop-drilling.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Message, SimulationSession as Session } from '@/types';
import { splitSpeechChunks } from '@/lib/speech';
import type { TurnTiming } from '@/lib/latency';

export interface ChatSessionState {
  session: Session | null;
  messages: Message[];
  streamingText: string;
  loading: boolean;
  sending: boolean;
  error: string | null;
  ended: boolean;
  /** Full text of the most recent AI message — consumed by voice mode for TTS */
  lastAiMessage: string | null;
  /**
   * Felt-speed timing of the most recent completed reply turn (R-057), as
   * emitted by `/api/chat` on the `done` / `session_ending` events. `null`
   * until the first reply lands. Surfaced in the chat UI so the speed the
   * `[chat] latency` log measures is felt by the trainee, not hidden in logs.
   */
  lastTiming: TurnTiming | null;
  /**
   * Complete, speak-ready sentence chunks, appended in order as the reply
   * streams in. Voice mode speaks each entry the moment it lands so the first
   * audio starts on the first clause instead of after the whole response.
   * Reset to `[]` at the start of every send.
   */
  speechChunks: string[];
  sendMessage: (content: string, silent?: boolean) => Promise<void>;
  /**
   * Immediately abort any in-flight `/api/chat` stream, clear queued speech
   * chunks, and release the `sending` lock so a barge-in utterance can be
   * submitted right away without surfacing an error banner.
   */
  interruptStream: () => void;
  endConversation: () => void;
  setSession: React.Dispatch<React.SetStateAction<Session | null>>;
}

export function useChatSession(sessionId: string): ChatSessionState {
  const [session, setSession] = useState<Session | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const [lastAiMessage, setLastAiMessage] = useState<string | null>(null);
  const [lastTiming, setLastTiming] = useState<TurnTiming | null>(null);
  const [speechChunks, setSpeechChunks] = useState<string[]>([]);
  // Chars of the current reply already emitted as speech chunks (survives
  // re-renders; threaded through splitSpeechChunks across SSE frames).
  const speechConsumedRef = useRef(0);
  // Active fetch AbortController so barge-in or unmount can cancel the SSE stream.
  const abortControllerRef = useRef<AbortController | null>(null);
  // Mirror of `sending` so interruptStream() immediately unblocks a follow-up
  // sendMessage() even before React flushes the state update.
  const sendingRef = useRef(false);

  // Abort any in-flight stream if the hook unmounts mid-turn.
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, []);

  const interruptStream = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    sendingRef.current = false;
    setSending(false);
    setStreamingText('');
    setSpeechChunks([]);
    speechConsumedRef.current = 0;
  }, []);

  // ── 1. Load session on mount ────────────────────────────────────────────────
  useEffect(() => {
    fetch(`/api/chat?sessionId=${sessionId}`)
      .then(res => {
        if (!res.ok) throw new Error('Session not found');
        return res.json();
      })
      .then((data: Session) => {
        setSession(data);
        setMessages(data.messages);
        if (data.status === 'COMPLETED' || data.status === 'CANCELLED') {
          setEnded(true);
        }
        setLoading(false);
      })
      .catch(err => {
        setError(err instanceof Error ? err.message : 'Failed to load session');
        setLoading(false);
      });
  }, [sessionId]);

  // ── 2. Send message + consume SSE stream ────────────────────────────────────
  const sendMessage = useCallback(
    async (content: string, silent = false) => {
      if (sendingRef.current || !content.trim()) return;

      const controller = new AbortController();
      abortControllerRef.current = controller;
      sendingRef.current = true;

      setSending(true);
      setStreamingText('');
      setError(null);
      setLastAiMessage(null);
      setSpeechChunks([]);
      speechConsumedRef.current = 0;

      // Optimistic agent message (skip for silent system signals like [START])
      if (!silent) {
        setMessages(prev => [
          ...prev,
          {
            id: crypto.randomUUID(),
            role: 'AGENT',
            content: content.trim(),
            timestamp: new Date().toISOString(),
          },
        ]);
      }

      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId, content }),
          signal: controller.signal,
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({ error: 'Unknown error' }));
          throw new Error(errData.error ?? 'Failed to send message');
        }

        const contentType = res.headers.get('content-type') ?? '';

        if (contentType.includes('text/event-stream')) {
          const reader = res.body!.getReader();
          const decoder = new TextDecoder();
          let accumulated = '';
          let responseProcessed = false; // Prevent duplicate 'done' event handling

          // Speak whatever remains once the stream ends (the trailing partial
          // sentence, or a whole short reply that had no interior boundary).
          const flushSpeech = (full: string) => {
            const { chunks } = splitSpeechChunks(full, speechConsumedRef.current, true);
            speechConsumedRef.current = full.length;
            if (chunks.length) setSpeechChunks(prev => [...prev, ...chunks]);
          };

          // An explicit `error` SSE frame must surface to the caller. It is
          // captured here (not thrown inside the per-line try/catch, which
          // exists only to skip malformed JSON and would otherwise swallow it)
          // and re-thrown just below to reach the outer catch → setError.
          let streamError: Error | null = null;

          outer: while (true) {
            if (controller.signal.aborted) break;
            const { done, value } = await reader.read();
            if (done || controller.signal.aborted) break;

            const text = decoder.decode(value);
            const lines = text.split('\n').filter(l => l.startsWith('data:'));

            for (const line of lines) {
              try {
                const data = JSON.parse(line.slice(5).trim());

                if (data.type === 'chunk') {
                  accumulated += data.content;
                  setStreamingText(accumulated);
                  // Emit any sentences that just became complete so voice mode
                  // can speak them immediately (no whole-response dead air).
                  const { chunks, consumed } = splitSpeechChunks(
                    accumulated,
                    speechConsumedRef.current
                  );
                  if (chunks.length) {
                    speechConsumedRef.current = consumed;
                    setSpeechChunks(prev => [...prev, ...chunks]);
                  }
                } else if (data.type === 'done' && !responseProcessed) {
                  responseProcessed = true;
                  // Clear streaming text first to prevent flash of duplicate content
                  setStreamingText('');
                  flushSpeech(accumulated);

                  const aiMsg: Message = {
                    id: crypto.randomUUID(),
                    role: 'CUSTOMER',
                    content: data.content,
                    timestamp: new Date().toISOString(),
                  };
                  setMessages(prev => [...prev, aiMsg]);
                  setLastAiMessage(data.content);
                  if (data.timing) setLastTiming(data.timing as TurnTiming);
                } else if (data.type === 'session_ending' && !responseProcessed) {
                  responseProcessed = true;
                  // Clear streaming text first
                  setStreamingText('');
                  flushSpeech(accumulated);

                  const aiMsg: Message = {
                    id: crypto.randomUUID(),
                    role: 'CUSTOMER',
                    content: data.content,
                    timestamp: new Date().toISOString(),
                  };
                  setMessages(prev => [...prev, aiMsg]);
                  setLastAiMessage(data.content);
                  if (data.timing) setLastTiming(data.timing as TurnTiming);
                } else if (data.type === 'session_ended') {
                  const updated: Session = await fetch(
                    `/api/chat?sessionId=${sessionId}`
                  ).then(r => r.json());
                  setSession(updated);
                  setMessages(updated.messages);
                  setEnded(true);
                  break outer;
                } else if (data.type === 'error') {
                  streamError = new Error(
                    typeof data.message === 'string' && data.message
                      ? data.message
                      : 'Stream error'
                  );
                  break;
                }
              } catch {
                // skip malformed SSE lines
              }
            }

            // Re-thrown outside the per-line try/catch so it is not swallowed.
            if (streamError) throw streamError;
          }
        } else {
          // Non-streaming end-session response
          const data = await res.json();
          if (data.ended && data.session) {
            setSession(data.session);
            setMessages(data.session.messages);
            setEnded(true);
          }
        }
      } catch (err) {
        const isAbort =
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === 'AbortError') ||
          (err instanceof Error && err.name === 'AbortError');
        if (!isAbort) {
          setError(err instanceof Error ? err.message : 'An error occurred');
        }
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          sendingRef.current = false;
          setSending(false);
        }
      }
    },
    [sessionId]
  );

  const endConversation = useCallback(() => {
    sendMessage('[END]');
  }, [sendMessage]);

  return {
    session,
    setSession,
    messages,
    streamingText,
    loading,
    sending,
    error,
    ended,
    lastAiMessage,
    lastTiming,
    speechChunks,
    sendMessage,
    interruptStream,
    endConversation,
  };
}
