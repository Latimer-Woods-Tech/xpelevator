'use client';

/**
 * VoiceChatInterface — WebRTC browser-native voice mode for simulations.
 *
 * Uses the Web Speech API for both STT (SpeechRecognition) and TTS
 * (speechSynthesis), backed by the existing /api/chat SSE endpoint.
 * No Telnyx / no PSTN required. Works on localhost.
 *
 * Flow: AI speaks opening → user holds mic → speech recognised → text sent to
 *       /api/chat → SSE streams back → AI text spoken aloud → repeat.
 */

import { UserIcon } from './ui/icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import MessageBubble from './MessageBubble';
import type { ChatSessionState } from '@/hooks/useChatSession';
import {
  computeRmsEnergy,
  shouldTriggerBargeIn,
  DEFAULT_BARGE_IN_THRESHOLD,
} from '@/lib/voice-barge-in';

// ─── Web Speech API — self-contained type declarations ────────────────────────
// Defined here to avoid a dependency on @types/dom-speech-api; the Web Speech
// API is present in Chrome / Edge but not in the TypeScript DOM lib for all TS
// versions. These declarations match the subset of the API we actually use.

interface SpeechRecognitionAlternative {
  readonly transcript: string;
  readonly confidence: number;
}
interface SpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  item(index: number): SpeechRecognitionAlternative;
  [index: number]: SpeechRecognitionAlternative;
}
interface SpeechRecognitionResultList {
  readonly length: number;
  item(index: number): SpeechRecognitionResult;
  [index: number]: SpeechRecognitionResult;
}
interface SpeechRecognitionEvent extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultList;
}
interface SpeechRecognitionErrorEvent extends Event {
  readonly error: string;
}
interface ISpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type SpeechRecognitionCtor = new () => ISpeechRecognition;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  }
}

type VoicePhase =
  | 'starting'      // session loading / first AI opening on the way
  | 'ai-speaking'   // TTS playing AI response
  | 'idle'          // AI finished — waiting for trainee to tap mic
  | 'listening'     // SpeechRecognition active; trainee is speaking
  | 'processing'    // transcript submitted; waiting for AI SSE response
  | 'ended'         // session over
  | 'unsupported';  // Web Speech API not available in this browser

// Props are a direct slice of ChatSessionState (page lifts the hook).
// `interruptStream` is optional so existing callers/tests do not break.
export type VoiceChatInterfaceProps = Pick<
  ChatSessionState,
  | 'session'
  | 'messages'
  | 'streamingText'
  | 'sending'
  | 'error'
  | 'speechChunks'
  | 'sendMessage'
  | 'endConversation'
> & {
  interruptStream?: ChatSessionState['interruptStream'];
};

// ─── Waveform bars (purely decorative) ───────────────────────────────────────

function Waveform({ active, color }: { active: boolean; color: string }) {
  const heights = [3, 6, 8, 5, 7, 4, 6];
  return (
    <div
      className={`flex items-end gap-[3px] w-14 h-10 transition-opacity duration-300 ${
        active ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {heights.map((h, i) => (
        <span
          key={i}
          className={`flex-1 rounded-full ${color}`}
          style={{
            height: `${h * 4}px`,
            transformOrigin: 'bottom',
            animation: active
              ? `bar-wave ${0.45 + i * 0.07}s ease-in-out infinite alternate`
              : 'none',
          }}
        />
      ))}
    </div>
  );
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function VoiceChatInterface({
  session,
  messages,
  streamingText,
  sending,
  error,
  speechChunks,
  sendMessage,
  interruptStream,
  endConversation,
}: VoiceChatInterfaceProps) {
  const [phase, setPhase] = useState<VoicePhase>('starting');
  const [interimText, setInterimText] = useState('');
  const [handsFreeEnabled, setHandsFreeEnabled] = useState(false);
  const [bargedIn, setBargedIn] = useState(false);

  const recognitionRef = useRef<ISpeechRecognition | null>(null);
  const finalTranscriptRef = useRef('');
  const phaseRef = useRef<VoicePhase>('starting');
  const handsFreeRef = useRef(false);
  const speechChunksRef = useRef<string[]>(speechChunks);
  const micButtonRef = useRef<HTMLButtonElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // ── BL-072: text fallback for unsupported browsers ─────────────────────────
  const [textInput, setTextInput] = useState('');
  // ── BL-073: TTS voice selection ────────────────────────────────────────────
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceName, setSelectedVoiceName] = useState<string | null>(null);
  const [showVoicePicker, setShowVoicePicker] = useState(false);

  // Keep ref in sync with state (ref is used inside SpeechRecognition callbacks)
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  // Keep hands-free ref in sync
  useEffect(() => {
    handsFreeRef.current = handsFreeEnabled;
  }, [handsFreeEnabled]);

  // Keep speechChunks ref in sync so barge-in can advance the cursor immediately
  useEffect(() => {
    speechChunksRef.current = speechChunks;
  }, [speechChunks]);

  // ── Feature detection (client-only) ────────────────────────────────────────
  useEffect(() => {
    const hasStt = !!(window.SpeechRecognition ?? window.webkitSpeechRecognition);
    const hasTts = !!window.speechSynthesis;
    if (!hasStt || !hasTts) setPhase('unsupported');
  }, []);

  // ── BL-073: Load available TTS voices + auto-select from scenario script ───
  useEffect(() => {
    if (!window.speechSynthesis) return;
    const loadVoices = () => {
      const voices = window.speechSynthesis.getVoices().filter(v => v.lang.startsWith('en'));
      setAvailableVoices(voices);
      // Auto-select voice specified in the scenario script (first load only)
      if (voices.length > 0) {
        const scriptVoiceName = (session?.scenario?.script as Record<string, unknown> | undefined)?.ttsVoiceName as string | undefined;
        if (scriptVoiceName) {
          const match = voices.find(v => v.name === scriptVoiceName);
          if (match) setSelectedVoiceName(prev => prev ?? match.name);
        }
      }
    };
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
    return () => {
      if (window.speechSynthesis) window.speechSynthesis.onvoiceschanged = null;
    };
  }, [session]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Auto-scroll ─────────────────────────────────────────────────────────────
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingText]);

  // ── Keep `sending` reachable from TTS callbacks without re-binding them ─────
  const sendingRef = useRef(sending);
  useEffect(() => {
    sendingRef.current = sending;
  }, [sending]);

  // ── Speak one sentence with the persona-/script-selected voice ─────────────
  const speakSentence = useCallback(
    (text: string) => {
      const synth = window.speechSynthesis;
      if (!synth) return;

      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 1.0;
      utter.pitch = 1.0;
      utter.volume = 1.0;

      // User-/script-selected voice, falling back to best available English one.
      const pickBest = (voiceList: SpeechSynthesisVoice[]) =>
        voiceList.find(v => v.lang.startsWith('en') &&
          (v.name.includes('Natural') || v.name.includes('Neural') || v.name.includes('Online'))) ??
        voiceList.find(v => v.lang.startsWith('en-US')) ??
        voiceList.find(v => v.lang.startsWith('en')) ??
        null;
      const voices = synth.getVoices();
      const voice = selectedVoiceName
        ? (voices.find(v => v.name === selectedVoiceName) ?? pickBest(voices))
        : pickBest(voices);
      if (voice) utter.voice = voice;

      // Return to idle only once the whole reply has been spoken AND the stream
      // has finished — never between the customer's sentences (that would let
      // hands-free grab the mic mid-reply).
      const settle = () => {
        if (!synth.speaking && !synth.pending && !sendingRef.current) {
          setPhase(p => (p === 'ai-speaking' ? 'idle' : p));
        }
      };
      utter.onend = settle;
      utter.onerror = settle;

      synth.speak(utter);
    },
    [selectedVoiceName]
  );

  // ── Speak reply sentences incrementally as they stream in ──────────────────
  // (Previously: wait for the full response, then speak it all at once — the
  // multi-second dead air every turn. First audio now lands on the first
  // complete clause.)
  const spokenChunkCountRef = useRef(0);
  useEffect(() => {
    if (phase === 'unsupported' || phase === 'listening') return;
    // A new send resets the chunk list to []; re-sync our cursor.
    if (speechChunks.length < spokenChunkCountRef.current) spokenChunkCountRef.current = 0;
    if (speechChunks.length === spokenChunkCountRef.current) return;

    setPhase('ai-speaking');
    for (let i = spokenChunkCountRef.current; i < speechChunks.length; i++) {
      speakSentence(speechChunks[i]);
    }
    spokenChunkCountRef.current = speechChunks.length;
  }, [speechChunks, phase, speakSentence]);

  // ── Track sending state ─────────────────────────────────────────────────────
  useEffect(() => {
    if (sending && phase !== 'ai-speaking' && phase !== 'listening') setPhase('processing');
  }, [sending]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Land in idle if the stream ends after the last sentence finished speaking ─
  useEffect(() => {
    if (sending || phase !== 'ai-speaking') return;
    const synth = window.speechSynthesis;
    if (synth && !synth.speaking && !synth.pending) setPhase('idle');
  }, [sending, phase]);

  // ── Cleanup on unmount ──────────────────────────────────────────────────────
  useEffect(() => {
    return () => {
      recognitionRef.current?.abort();
      window.speechSynthesis?.cancel();
    };
  }, []);

  // ── Core SpeechRecognition launcher ─────────────────────────────────────────
  const beginRecognition = useCallback(() => {
    const SpeechRecognitionAPI =
      window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!SpeechRecognitionAPI) return;

    // Interrupt any ongoing TTS
    window.speechSynthesis?.cancel();

    finalTranscriptRef.current = '';
    setInterimText('');
    phaseRef.current = 'listening';
    setPhase('listening');

    const recognition = new SpeechRecognitionAPI();
    recognitionRef.current = recognition;

    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = 'en-US';
    recognition.maxAlternatives = 1;

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const t = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalTranscriptRef.current += t;
          setInterimText('');
        } else {
          interim += t;
        }
      }
      if (interim) setInterimText(interim);
    };

    recognition.onend = () => {
      setBargedIn(false);
      const transcript = finalTranscriptRef.current.trim();
      if (transcript && phaseRef.current === 'listening') {
        phaseRef.current = 'processing';
        setPhase('processing');
        setInterimText('');
        finalTranscriptRef.current = '';
        sendMessage(transcript);
      } else if (phaseRef.current === 'listening') {
        // No speech detected — return to idle
        phaseRef.current = 'idle';
        setPhase('idle');
      }
    };

    recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
      if (event.error !== 'aborted') {
        setBargedIn(false);
        phaseRef.current = 'idle';
        setPhase('idle');
      }
    };

    recognition.start();
  }, [sendMessage]);

  // ── Start listening from idle ───────────────────────────────────────────────
  const startListening = useCallback(() => {
    if (phaseRef.current !== 'idle') return;
    setBargedIn(false);
    beginRecognition();
  }, [beginRecognition]);

  // ── Full-duplex barge-in: cut off TTS + SSE stream and start listening ──────
  const handleBargeIn = useCallback(() => {
    if (phaseRef.current !== 'ai-speaking' && phaseRef.current !== 'processing') return;
    window.speechSynthesis?.cancel();
    interruptStream?.();
    // Bump cursor past any already-received chunks so stale audio never replays.
    spokenChunkCountRef.current = speechChunksRef.current.length;
    setBargedIn(true);
    beginRecognition();
  }, [interruptStream, beginRecognition]);

  // ── Unified mic press handler (idle → listen, speaking/processing → barge-in)
  const handleMicPress = useCallback(() => {
    if (phaseRef.current === 'ai-speaking' || phaseRef.current === 'processing') {
      handleBargeIn();
    } else if (phaseRef.current === 'idle') {
      startListening();
    }
  }, [handleBargeIn, startListening]);

  // ── Stop listening (release mic button) ─────────────────────────────────────
  const stopListening = useCallback(() => {
    recognitionRef.current?.stop();
  }, []);

  // ── Global Spacebar push-to-talk / barge-in shortcut ────────────────────────
  useEffect(() => {
    if (phase === 'unsupported' || phase === 'ended') return;

    const isEditableTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (target.isContentEditable) return true;
      // Let other buttons keep native Spacebar activation; mic button handles its own key events
      if (tag === 'BUTTON') return true;
      return false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.code !== 'Space' && e.key !== ' ') || e.repeat) return;
      if (isEditableTarget(e.target)) return;
      if (
        phaseRef.current === 'idle' ||
        phaseRef.current === 'ai-speaking' ||
        phaseRef.current === 'processing'
      ) {
        e.preventDefault();
        handleMicPress();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space' && e.key !== ' ') return;
      if (isEditableTarget(e.target)) return;
      if (phaseRef.current === 'listening') {
        e.preventDefault();
        stopListening();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [phase, handleMicPress, stopListening]);

  // ── Hands-free VAD barge-in: monitor mic energy while customer is speaking ──
  useEffect(() => {
    if (!handsFreeEnabled || phase !== 'ai-speaking') return;
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      return;
    }
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    let cancelled = false;
    let stream: MediaStream | null = null;
    let audioCtx: AudioContext | null = null;
    let rafId: number | null = null;

    const cleanup = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (stream) {
        for (const track of stream.getTracks()) track.stop();
        stream = null;
      }
      if (audioCtx) {
        audioCtx.close().catch(() => {});
        audioCtx = null;
      }
    };

    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then(mediaStream => {
        if (cancelled) {
          for (const track of mediaStream.getTracks()) track.stop();
          return;
        }
        stream = mediaStream;
        audioCtx = new AudioCtx();
        const source = audioCtx.createMediaStreamSource(mediaStream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);

        const buffer = new Float32Array(analyser.fftSize);
        let consecutiveFrames = 0;

        const tick = () => {
          if (cancelled || phaseRef.current !== 'ai-speaking') {
            cleanup();
            return;
          }
          analyser.getFloatTimeDomainData(buffer);
          const rms = computeRmsEnergy(buffer);
          if (rms >= DEFAULT_BARGE_IN_THRESHOLD) {
            consecutiveFrames += 1;
          } else {
            consecutiveFrames = 0;
          }

          if (
            shouldTriggerBargeIn({
              phase: phaseRef.current,
              rms,
              consecutiveFrames,
            })
          ) {
            cleanup();
            handleBargeIn();
            return;
          }

          rafId = requestAnimationFrame(tick);
        };

        rafId = requestAnimationFrame(tick);
      })
      .catch(() => {
        // Mic permission denied or unavailable — gracefully no-op
      });

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [handsFreeEnabled, phase, handleBargeIn]);

  // ── BL-072: Text submit for unsupported-mode fallback ───────────────────────
  const handleTextSubmit = useCallback(() => {
    const msg = textInput.trim();
    if (!msg || sending) return;
    setTextInput('');
    sendMessage(msg);
  }, [textInput, sending, sendMessage]);
  // ── Hands-free: auto-start listening after AI finishes speaking ───────────
  // Placed after startListening/stopListening to satisfy the no-use-before-
  // declare rule. A short delay lets the TTS audio fully complete.
  useEffect(() => {
    if (phase !== 'idle' || !handsFreeRef.current) return;
    const timer = setTimeout(() => startListening(), 400);
    return () => clearTimeout(timer);
  }, [phase, startListening]);
  // ── Derived UI state ────────────────────────────────────────────────────────
  const statusMessages: Record<VoicePhase, string> = {
    starting: 'Starting conversation…',
    'ai-speaking': 'Virtual customer is speaking… hold mic or Space to jump in',
    idle: 'Tap and hold the mic to respond',
    listening: interimText
      ? `"${interimText}"`
      : bargedIn
      ? 'You jumped in — listening…'
      : 'Listening… speak clearly',
    processing: 'Sending your response…',
    ended: 'Session ended',
    unsupported: 'Voice not available in this browser — reply by text below',
  };

  const isMicActive = phase === 'listening';
  const isAiTalking = phase === 'ai-speaking' || (sending && !!streamingText);
  const canInterrupt = phase === 'ai-speaking' || phase === 'processing';
  const canSpeak = phase === 'idle' || canInterrupt;
  const waveColor = isMicActive ? 'bg-red-400' : 'bg-purple-400';

  return (
    <div className="h-dvh bg-gradient-to-br from-slate-900 via-purple-950 to-slate-900 text-white flex flex-col">
      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div className="border-b border-slate-800 px-6 py-4 flex-shrink-0">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xl" aria-hidden="true">🎙️</span>
              <h1 className="font-semibold">{session?.scenario.name}</h1>
              <span className="text-xs px-2 py-0.5 rounded-full bg-purple-900/60 border border-purple-700/60 text-purple-300 font-medium tracking-wide uppercase">
                Voice
              </span>
            </div>
            <p className="text-sm text-slate-400">{session?.jobTitle.name}</p>
          </div>

          <div className="flex items-center gap-3">
            <span
              className={`h-2 w-2 rounded-full ${
                isMicActive ? 'bg-red-500 animate-pulse' : 'bg-green-500 animate-pulse'
              }`}
            />
            <span className={`text-sm ${isMicActive ? 'text-red-400' : 'text-green-400'}`}>
              {isMicActive ? 'Recording' : 'Live'}
            </span>
            <button
              onClick={endConversation}
              disabled={sending}
              className="ml-4 bg-red-900/30 hover:bg-red-900/50 border border-red-800 text-red-400 px-4 py-1.5 rounded-lg text-sm transition-colors disabled:opacity-50"
            >
              End Session
            </button>
          </div>
        </div>
      </div>

      {/* ── Transcript ─────────────────────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="max-w-3xl mx-auto space-y-4">
          {messages.length === 0 && !streamingText && (
            <div className="text-center text-slate-400 py-12">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-purple-500 mx-auto mb-4" />
              <p className="text-sm">Starting voice simulation…</p>
            </div>
          )}

          {messages.map(msg => (
            <MessageBubble key={msg.id} message={msg} />
          ))}

          {/* Streaming AI text (visible alongside TTS) */}
          {streamingText && (
            <div className="flex items-start gap-3">
              <UserIcon className="h-6 w-6 shrink-0 text-slate-400" />
              <div className="bg-slate-700/60 border border-slate-600 rounded-2xl rounded-tl-none px-4 py-3 max-w-[80%]">
                <p className="text-white text-sm whitespace-pre-wrap">{streamingText}</p>
                <span className="inline-block w-1 h-4 bg-purple-400 animate-pulse ml-0.5" />
              </div>
            </div>
          )}

          {error && (
            <div className="text-center text-red-400 text-sm py-2 bg-red-950/20 rounded-lg px-4">
              {error}
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* ── Voice control panel ─────────────────────────────────────────────── */}
      <div className="border-t border-slate-800/60 bg-slate-900/60 backdrop-blur-sm px-6 py-8 flex-shrink-0">
        <div className="max-w-3xl mx-auto">
          {/* Status text */}
          <p className="text-sm text-center text-slate-400 mb-8 min-h-[1.25rem] transition-all duration-200">
            {statusMessages[phase]}
          </p>

          {/* BL-073: Voice selector — only when voices are available and voice mode is active */}
          {availableVoices.length > 0 && phase !== 'unsupported' && phase !== 'ended' && (
            <div className="relative flex justify-center mb-4">
              <button
                onClick={() => setShowVoicePicker(p => !p)}
                className="flex items-center gap-1.5 px-3 py-1 text-xs text-slate-400 hover:text-slate-200 bg-slate-800/50 border border-slate-700/50 rounded-full transition-colors"
              >
                <span aria-hidden="true">🔊</span>
                <span className="max-w-[160px] truncate">
                  {selectedVoiceName ?? 'Default voice'}
                </span>
                <svg className="w-3 h-3 flex-shrink-0" aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {showVoicePicker && (
                <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 bg-slate-800 border border-slate-700 rounded-xl shadow-2xl z-20 max-h-52 overflow-y-auto w-72">
                  <button
                    onClick={() => { setSelectedVoiceName(null); setShowVoicePicker(false); }}
                    className={`w-full text-left px-4 py-2 text-xs hover:bg-slate-700 transition-colors rounded-t-xl ${
                      !selectedVoiceName ? 'text-purple-300 bg-slate-700/50' : 'text-slate-400'
                    }`}
                  >
                    Default (auto-select)
                  </button>
                  {availableVoices.map(v => (
                    <button
                      key={v.name}
                      onClick={() => { setSelectedVoiceName(v.name); setShowVoicePicker(false); }}
                      className={`w-full text-left px-4 py-2 text-xs hover:bg-slate-700 transition-colors last:rounded-b-xl truncate ${
                        selectedVoiceName === v.name ? 'text-purple-300 bg-slate-700/50' : 'text-slate-300'
                      }`}
                    >
                      {v.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Controls row — mic button (voice mode) or text input (unsupported fallback) */}
          {phase === 'unsupported' ? (
            <form
              onSubmit={e => { e.preventDefault(); handleTextSubmit(); }}
              className="w-full max-w-xl mx-auto"
            >
              <div className="flex gap-2">
                <input
                  type="text"
                  value={textInput}
                  onChange={e => setTextInput(e.target.value)}
                  placeholder="Type your response…"
                  disabled={sending}
                  autoComplete="off"
                  className="flex-1 bg-slate-800 border border-slate-600 rounded-xl px-4 py-3 text-white text-sm placeholder-slate-500 focus:border-purple-500 focus:outline-none disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={!textInput.trim() || sending}
                  className="px-5 py-3 bg-purple-700 hover:bg-purple-600 disabled:bg-slate-700 disabled:text-slate-500 rounded-xl text-sm font-medium transition-colors"
                >
                  {sending ? '…' : 'Send'}
                </button>
              </div>
            </form>
          ) : (
            <div className="flex items-center justify-center gap-10">
              <Waveform active={isAiTalking} color={waveColor} />

              {/* Microphone button */}
              <button
                ref={micButtonRef}
                onMouseDown={handleMicPress}
                onMouseUp={stopListening}
                onTouchStart={e => { e.preventDefault(); handleMicPress(); }}
                onTouchEnd={e => { e.preventDefault(); stopListening(); }}
                // Keyboard hold-to-talk / barge-in (a11y): hold Space/Enter to
                // speak or jump in, release to send. `!e.repeat` stops key
                // auto-repeat from re-triggering while held.
                onKeyDown={e => {
                  if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
                    e.preventDefault();
                    handleMicPress();
                  }
                }}
                onKeyUp={e => {
                  if (e.key === ' ' || e.key === 'Enter') {
                    e.preventDefault();
                    stopListening();
                  }
                }}
                disabled={!canSpeak && !isMicActive}
                aria-label={
                  isMicActive
                    ? 'Recording — release to send'
                    : canInterrupt
                    ? 'Hold to speak — jump in now (or hold Space)'
                    : 'Hold to speak (or hold Space)'
                }
                className={`
                  relative w-24 h-24 rounded-full flex items-center justify-center text-4xl
                  border-4 transition-all duration-200 shadow-2xl select-none
                  ${
                    isMicActive
                      ? 'bg-red-600 border-red-400 scale-110 shadow-red-900/60'
                      : canSpeak
                      ? 'bg-purple-700 border-purple-500 hover:bg-purple-600 hover:scale-105 active:scale-110 active:bg-red-600 active:border-red-400 cursor-pointer'
                      : 'bg-slate-800 border-slate-600 opacity-40 cursor-not-allowed'
                  }
                `}
              >
                <span aria-hidden="true">{isMicActive ? '⏺' : '🎙️'}</span>
                {/* Ripple ring when recording */}
                {isMicActive && (
                  <span className="absolute inset-0 rounded-full border-2 border-red-400 animate-ping opacity-50" />
                )}
              </button>

              <Waveform active={isAiTalking || isMicActive} color={waveColor} />
            </div>
          )}

          {/* Hands-free toggle */}
          {phase !== 'unsupported' && (
            <div className="flex items-center justify-center gap-2 mt-6">
              <button
                onClick={() => setHandsFreeEnabled(prev => !prev)}
                aria-pressed={handsFreeEnabled}
                className={`
                  flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-medium
                  border transition-colors duration-200
                  ${
                    handsFreeEnabled
                      ? 'bg-purple-700/50 border-purple-500 text-purple-200'
                      : 'bg-slate-800/60 border-slate-600 text-slate-400 hover:border-slate-500'
                  }
                `}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    handsFreeEnabled ? 'bg-purple-400 animate-pulse' : 'bg-slate-600'
                  }`}
                />
                Hands-free {handsFreeEnabled ? 'on' : 'off'}
              </button>
            </div>
          )}

          <p className="text-xs text-slate-400 text-center mt-6">
            {phase === 'unsupported'
              ? 'Speech recognition is unavailable in this browser. You can still practice using text input above.'
              : 'Hold the mic (or Space), speak your response, then release. You can jump in while the customer is talking.'}
          </p>
        </div>
      </div>
    </div>
  );
}
