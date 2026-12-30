'use client';

/**
 * VoiceChatInterface — Midnight Studio Call Stage for browser voice practice.
 *
 * Uses `useVoiceAudio` for ElevenLabs Flash neural voice streaming (with chunk
 * prefetch + AudioContext/AnalyserNode 60fps RMS) and automatic Web Speech
 * fallback, backed by `/api/chat` SSE with <50ms full-duplex barge-in.
 */

import { UserIcon } from './ui/icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import MessageBubble from './MessageBubble';
import AudioOrb, { type OrbMode } from './AudioOrb';
import type { ChatSessionState } from '@/hooks/useChatSession';
import { useVoiceAudio, transcribeAudioBlob } from '@/hooks/useVoiceAudio';
import {
  computeRmsEnergy,
  shouldTriggerBargeIn,
  DEFAULT_BARGE_IN_THRESHOLD,
} from '@/lib/voice-barge-in';
import { analyzeGameTape } from '@/lib/game-tape';
import type { VoicePersonaKey } from '@/lib/voice-personas';

// ─── Web Speech API — self-contained type declarations ────────────────────────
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
  | 'starting'
  | 'ai-speaking'
  | 'idle'
  | 'listening'
  | 'processing'
  | 'ended'
  | 'unsupported';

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

function formatCallDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function inferPersona(scenarioName?: string): VoicePersonaKey {
  const lower = (scenarioName ?? '').toLowerCase();
  if (lower.includes('angry') || lower.includes('heated') || lower.includes('cancel') || lower.includes('escalat')) {
    return 'angry';
  }
  if (lower.includes('skeptic') || lower.includes('objection') || lower.includes('price') || lower.includes('billing')) {
    return 'skeptical';
  }
  if (lower.includes('warm') || lower.includes('welcome') || lower.includes('onboard')) {
    return 'warm';
  }
  return 'default';
}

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
  const [showCaptions, setShowCaptions] = useState(true);
  const [callSeconds, setCallSeconds] = useState(0);

  const recognitionRef = useRef<ISpeechRecognition | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const finalTranscriptRef = useRef('');
  const phaseRef = useRef<VoicePhase>('starting');
  const handsFreeRef = useRef(false);
  const speechChunksRef = useRef<string[]>(speechChunks);
  const sendingRef = useRef(sending);
  const micButtonRef = useRef<HTMLButtonElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const [textInput, setTextInput] = useState('');
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceName, setSelectedVoiceName] = useState<string | null>(null);
  const [showVoicePicker, setShowVoicePicker] = useState(false);

  const persona = useMemo(() => inferPersona(session?.scenario?.name), [session?.scenario?.name]);

  // Live customer tension derived from the conversation arc
  const tensionLabel = useMemo(() => {
    if (messages.length === 0) return { label: 'Calm', dot: 'bg-emerald-400', text: 'text-emerald-300' };
    const tape = analyzeGameTape(
      messages.map((m) => ({
        role: m.role === 'AGENT' ? 'AGENT' : 'CUSTOMER',
        content: m.content,
      }))
    );
    const latest = tape.tensionArc.at(-1)?.state;
    if (latest === 'spike') return { label: 'Heated', dot: 'bg-rose-500', text: 'text-rose-300' };
    if (latest === 'elevated') return { label: 'Guarded', dot: 'bg-amber-400', text: 'text-amber-300' };
    if (latest === 'resolved') return { label: 'Resolved', dot: 'bg-sky-400', text: 'text-sky-300' };
    return { label: 'Calm', dot: 'bg-emerald-400', text: 'text-emerald-300' };
  }, [messages]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    handsFreeRef.current = handsFreeEnabled;
  }, [handsFreeEnabled]);

  useEffect(() => {
    speechChunksRef.current = speechChunks;
  }, [speechChunks]);

  useEffect(() => {
    sendingRef.current = sending;
  }, [sending]);

  // Live mono call timer
  useEffect(() => {
    if (phase === 'ended' || phase === 'unsupported') return;
    const timer = setInterval(() => {
      setCallSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [phase]);

  const handleSpeakingChange = useCallback((speaking: boolean) => {
    if (!speaking && !sendingRef.current) {
      setPhase((p) => (p === 'ai-speaking' ? 'idle' : p));
    }
  }, []);

  const { engineMode, isSpeaking, enqueueChunk, stopAll, unlockAudio, getAmplitude } = useVoiceAudio({
    persona,
    selectedVoiceName,
    onSpeakingChange: handleSpeakingChange,
  });

  // Feature detection (client-only): support either Web Speech STT or MediaRecorder -> Deepgram Nova-3
  useEffect(() => {
    const hasStt = !!(window.SpeechRecognition ?? window.webkitSpeechRecognition);
    const hasMediaRecorder =
      typeof window.MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
    const hasTts = !!window.speechSynthesis;
    if (!hasTts || (!hasStt && !hasMediaRecorder)) setPhase('unsupported');
  }, []);

  // Load available browser TTS voices for fallback picker
  useEffect(() => {
    if (!window.speechSynthesis) return;
    const loadVoices = () => {
      const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.startsWith('en'));
      setAvailableVoices(voices);
      if (voices.length > 0) {
        const scriptVoiceName = (
          session?.scenario?.script as Record<string, unknown> | undefined
        )?.ttsVoiceName as string | undefined;
        if (scriptVoiceName) {
          const match = voices.find((v) => v.name === scriptVoiceName);
          if (match) setSelectedVoiceName((prev) => prev ?? match.name);
        }
      }
    };
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
    return () => {
      if (window.speechSynthesis) window.speechSynthesis.onvoiceschanged = null;
    };
  }, [session]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingText]);

  // Enqueue streamed reply chunks for neural/Web-Speech playback
  const spokenChunkCountRef = useRef(0);
  useEffect(() => {
    if (phase === 'unsupported' || phase === 'listening') return;
    if (speechChunks.length < spokenChunkCountRef.current) spokenChunkCountRef.current = 0;
    if (speechChunks.length === spokenChunkCountRef.current) return;

    setPhase('ai-speaking');
    for (let i = spokenChunkCountRef.current; i < speechChunks.length; i++) {
      enqueueChunk(speechChunks[i]);
    }
    spokenChunkCountRef.current = speechChunks.length;
  }, [speechChunks, phase, enqueueChunk]);

  useEffect(() => {
    if (sending && phase !== 'ai-speaking' && phase !== 'listening') setPhase('processing');
  }, [sending]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (sending || phase !== 'ai-speaking') return;
    const synth = window.speechSynthesis;
    if (!isSpeaking && (!synth || (!synth.speaking && !synth.pending))) {
      setPhase('idle');
    }
  }, [sending, phase, isSpeaking]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.abort();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      if (mediaStreamRef.current) {
        for (const t of mediaStreamRef.current.getTracks()) t.stop();
        mediaStreamRef.current = null;
      }
      stopAll();
    };
  }, [stopAll]);

  const beginMediaRecorderRecognition = useCallback(() => {
    if (typeof window.MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setPhase('unsupported');
      return;
    }

    stopAll();
    finalTranscriptRef.current = '';
    setInterimText('');
    phaseRef.current = 'listening';
    setPhase('listening');

    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        if (phaseRef.current !== 'listening') {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        mediaStreamRef.current = stream;
        const preferredMime =
          typeof MediaRecorder.isTypeSupported === 'function' &&
          MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : typeof MediaRecorder.isTypeSupported === 'function' &&
              MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : undefined;
        const recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);
        mediaRecorderRef.current = recorder;
        const chunks: BlobPart[] = [];

        recorder.ondataavailable = (ev: BlobEvent) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };

        recorder.onstop = async () => {
          for (const t of stream.getTracks()) t.stop();
          if (mediaStreamRef.current === stream) mediaStreamRef.current = null;
          mediaRecorderRef.current = null;
          setBargedIn(false);

          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          if (blob.size === 0 || phaseRef.current !== 'listening') {
            if (phaseRef.current === 'listening') {
              phaseRef.current = 'idle';
              setPhase('idle');
            }
            return;
          }

          phaseRef.current = 'processing';
          setPhase('processing');
          const transcript = await transcribeAudioBlob(blob);
          if (transcript) {
            sendMessage(transcript);
          } else {
            phaseRef.current = 'idle';
            setPhase('idle');
          }
        };

        recorder.start();
      })
      .catch(() => {
        setBargedIn(false);
        phaseRef.current = 'idle';
        setPhase('idle');
      });
  }, [sendMessage, stopAll]);

  const beginRecognition = useCallback(() => {
    const SpeechRecognitionAPI =
      window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!SpeechRecognitionAPI) {
      beginMediaRecorderRecognition();
      return;
    }

    stopAll();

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
  }, [sendMessage, stopAll]);

  const startListening = useCallback(() => {
    if (phaseRef.current !== 'idle') return;
    setBargedIn(false);
    beginRecognition();
  }, [beginRecognition]);

  const handleBargeIn = useCallback(() => {
    if (phaseRef.current !== 'ai-speaking' && phaseRef.current !== 'processing') return;
    stopAll();
    interruptStream?.();
    spokenChunkCountRef.current = speechChunksRef.current.length;
    setBargedIn(true);
    beginRecognition();
  }, [interruptStream, beginRecognition, stopAll]);

  const handleMicPress = useCallback(() => {
    unlockAudio();
    if (phaseRef.current === 'ai-speaking' || phaseRef.current === 'processing') {
      handleBargeIn();
    } else if (phaseRef.current === 'idle') {
      startListening();
    }
  }, [handleBargeIn, startListening, unlockAudio]);

  const stopListening = useCallback(() => {
    recognitionRef.current?.stop();
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  }, []);

  // Global Spacebar push-to-talk / barge-in shortcut
  useEffect(() => {
    if (phase === 'unsupported' || phase === 'ended') return;

    const isEditableTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (target.isContentEditable) return true;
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

  // Hands-free VAD barge-in
  useEffect(() => {
    if (!handsFreeEnabled || phase !== 'ai-speaking') return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return;
    }
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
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
      .then((mediaStream) => {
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

  const handleTextSubmit = useCallback(() => {
    const msg = textInput.trim();
    if (!msg || sending) return;
    setTextInput('');
    sendMessage(msg);
  }, [textInput, sending, sendMessage]);

  useEffect(() => {
    if (phase !== 'idle' || !handsFreeRef.current) return;
    const timer = setTimeout(() => startListening(), 400);
    return () => clearTimeout(timer);
  }, [phase, startListening]);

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
  const isCustomerTalking = phase === 'ai-speaking' || (sending && !!streamingText);
  const canInterrupt = phase === 'ai-speaking' || phase === 'processing';
  const canSpeak = phase === 'idle' || canInterrupt;

  const orbMode: OrbMode = isMicActive
    ? 'trainee'
    : isCustomerTalking
    ? 'customer'
    : phase === 'processing'
    ? 'processing'
    : 'idle';

  const orbLabel = isMicActive
    ? 'Your mic is live'
    : isCustomerTalking
    ? engineMode === 'neural'
      ? 'Studio Voice'
      : 'Customer speaking'
    : phase === 'processing'
    ? 'Thinking'
    : 'Ready';

  return (
    <div className="h-dvh app-gradient text-slate-100 flex flex-col">
      {/* ── Top Midnight Studio Bar ─────────────────────────────────────────── */}
      <header className="studio-glass border-x-0 border-t-0 px-4 sm:px-6 py-3.5 flex-shrink-0">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-300/10 border border-amber-200/20 text-amber-300">
              <svg className="h-4 w-4" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 0 0 6-6v-1.5m-6 7.5a6 6 0 0 1-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 0 1-3-3V4.5a3 3 0 1 1 6 0v8.25a3 3 0 0 1-3 3Z" />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-semibold text-sm sm:text-base text-white truncate">
                  {session?.scenario.name}
                </h1>
                <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-slate-300">
                  <span className={`h-1.5 w-1.5 rounded-full ${tensionLabel.dot}`} />
                  <span className={tensionLabel.text}>{tensionLabel.label}</span>
                </span>
              </div>
              <p className="text-xs text-slate-400 truncate">{session?.jobTitle.name}</p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            <span className="font-mono text-xs tabular-nums text-slate-300 bg-white/5 border border-white/10 px-2.5 py-1 rounded-full">
              {formatCallDuration(callSeconds)}
            </span>
            <button
              onClick={endConversation}
              disabled={sending}
              className="bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-300 px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors disabled:opacity-50"
            >
              End Session
            </button>
          </div>
        </div>
      </header>

      {/* ── Center Call Stage (Reactive Orb + Collapsible Captions) ─────────── */}
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        {/* Reactive 60fps Audio Orb */}
        {phase !== 'unsupported' && (
          <div className="flex-shrink-0 pt-5 pb-3 px-4 flex flex-col items-center">
            <AudioOrb mode={orbMode} getAmplitude={getAmplitude} label={orbLabel} />
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                aria-expanded={showCaptions}
                onClick={() => setShowCaptions((prev) => !prev)}
                className="text-[11px] text-slate-400 hover:text-slate-200 px-2.5 py-1 rounded-full bg-white/5 border border-white/10 transition-colors"
              >
                {showCaptions ? 'Hide captions' : 'Show captions'}
              </button>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mx-auto mb-3 max-w-3xl w-[calc(100%-2rem)] text-center text-rose-300 text-xs py-2 bg-rose-950/40 border border-rose-500/30 rounded-lg px-4"
          >
            {error}
          </div>
        )}

        {/* Live Captions / Transcript Drawer */}
        {showCaptions && (
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 pb-4">
            <div className="max-w-3xl mx-auto space-y-3.5">
              {messages.length === 0 && !streamingText && (
                <div className="text-center text-slate-400 py-8">
                  <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-amber-300 mx-auto mb-3" />
                  <p className="text-xs">Connecting to your live caller…</p>
                </div>
              )}

              {messages.map((msg) => (
                <MessageBubble key={msg.id} message={msg} />
              ))}

              {streamingText && (
                <div className="flex items-start gap-3">
                  <UserIcon className="h-6 w-6 shrink-0 text-slate-400" />
                  <div className="studio-glass rounded-2xl rounded-tl-none px-4 py-3 max-w-[82%]">
                    <p className="text-slate-100 text-sm whitespace-pre-wrap">{streamingText}</p>
                    <span className="inline-block w-1 h-4 bg-amber-300 animate-pulse ml-0.5" />
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          </div>
        )}
      </div>

      {/* ── Tactile Bottom Studio Dock ──────────────────────────────────────── */}
      <div className="studio-glass border-x-0 border-b-0 px-4 sm:px-6 pt-4 pb-safe flex-shrink-0">
        <div className="max-w-3xl mx-auto">
          <p className="text-xs sm:text-sm text-center text-slate-300 mb-4 min-h-[1.25rem] transition-all duration-200">
            {statusMessages[phase]}
          </p>

          {availableVoices.length > 0 && engineMode === 'web-speech' && phase !== 'unsupported' && phase !== 'ended' && (
            <div className="relative flex justify-center mb-3">
              <button
                onClick={() => setShowVoicePicker((p) => !p)}
                className="flex items-center gap-1.5 px-3 py-1 text-xs text-slate-300 hover:text-white bg-white/5 border border-white/10 rounded-full transition-colors"
              >
                <span className="max-w-[160px] truncate">
                  {selectedVoiceName ?? 'Default voice'}
                </span>
                <svg className="w-3 h-3 flex-shrink-0" aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {showVoicePicker && (
                <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 bg-slate-900 border border-white/15 rounded-xl shadow-2xl z-20 max-h-52 overflow-y-auto w-72">
                  <button
                    onClick={() => { setSelectedVoiceName(null); setShowVoicePicker(false); }}
                    className={`w-full text-left px-4 py-2 text-xs hover:bg-white/10 transition-colors rounded-t-xl ${
                      !selectedVoiceName ? 'text-amber-300 bg-white/5' : 'text-slate-400'
                    }`}
                  >
                    Default (auto-select)
                  </button>
                  {availableVoices.map((v) => (
                    <button
                      key={v.name}
                      onClick={() => { setSelectedVoiceName(v.name); setShowVoicePicker(false); }}
                      className={`w-full text-left px-4 py-2 text-xs hover:bg-white/10 transition-colors last:rounded-b-xl truncate ${
                        selectedVoiceName === v.name ? 'text-amber-300 bg-white/5' : 'text-slate-300'
                      }`}
                    >
                      {v.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {phase === 'unsupported' ? (
            <form
              onSubmit={(e) => { e.preventDefault(); handleTextSubmit(); }}
              className="w-full max-w-xl mx-auto"
            >
              <div className="flex gap-2">
                <input
                  type="text"
                  value={textInput}
                  onChange={(e) => setTextInput(e.target.value)}
                  placeholder="Type your response…"
                  disabled={sending}
                  autoComplete="off"
                  className="flex-1 bg-slate-900/90 border border-white/15 rounded-xl px-4 py-3 text-white text-sm placeholder-slate-500 focus:border-amber-300/60 focus:outline-none disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={!textInput.trim() || sending}
                  className="px-5 py-3 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 rounded-xl text-sm font-medium text-white transition-colors"
                >
                  {sending ? '…' : 'Send'}
                </button>
              </div>
            </form>
          ) : (
            <div className="flex items-center justify-center gap-6">
              {/* Hands-free toggle */}
              <button
                onClick={() => setHandsFreeEnabled((prev) => !prev)}
                aria-pressed={handsFreeEnabled}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-full text-xs font-medium border transition-colors duration-200 ${
                  handsFreeEnabled
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                    : 'bg-white/5 border-white/10 text-slate-300 hover:border-white/25'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    handsFreeEnabled ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
                  }`}
                />
                Hands-free {handsFreeEnabled ? 'on' : 'off'}
              </button>

              {/* Primary tactile Push-to-Talk / Jump-In button */}
              <button
                ref={micButtonRef}
                onMouseDown={handleMicPress}
                onMouseUp={stopListening}
                onTouchStart={(e) => { e.preventDefault(); handleMicPress(); }}
                onTouchEnd={(e) => { e.preventDefault(); stopListening(); }}
                onKeyDown={(e) => {
                  if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
                    e.preventDefault();
                    handleMicPress();
                  }
                }}
                onKeyUp={(e) => {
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
                className={`relative w-20 h-20 rounded-full flex items-center justify-center border-2 transition-all duration-200 shadow-2xl select-none ${
                  isMicActive
                    ? 'bg-rose-600 border-rose-300 scale-110 shadow-rose-900/60 text-white'
                    : canInterrupt
                    ? 'bg-amber-400/20 border-amber-300 text-amber-200 hover:bg-amber-400/30 hover:scale-105 cursor-pointer'
                    : canSpeak
                    ? 'bg-emerald-500 border-emerald-300 text-slate-950 hover:bg-emerald-400 hover:scale-105 studio-call-pulse cursor-pointer'
                    : 'bg-slate-800/80 border-white/10 text-slate-500 opacity-50 cursor-not-allowed'
                }`}
              >
                {isMicActive ? (
                  <svg className="w-7 h-7" aria-hidden="true" fill="currentColor" viewBox="0 0 24 24">
                    <rect x="6" y="6" width="12" height="12" rx="2.5" />
                  </svg>
                ) : (
                  <svg className="w-7 h-7" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 0 0 6-6v-1.5m-6 7.5a6 6 0 0 1-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 0 1-3-3V4.5a3 3 0 1 1 6 0v8.25a3 3 0 0 1-3 3Z" />
                  </svg>
                )}
                {isMicActive && (
                  <span className="absolute inset-0 rounded-full border-2 border-rose-400 animate-ping opacity-50" />
                )}
              </button>

              {/* Subtle barge-in / Space hint */}
              <div className="hidden sm:flex flex-col items-start text-[11px] text-slate-400 w-28">
                <span className="font-medium text-slate-200">
                  {canInterrupt ? 'Jump in' : 'Hold Space'}
                </span>
                <span>Release to send</span>
              </div>
            </div>
          )}

          <p className="text-[11px] text-slate-400 text-center mt-3">
            {phase === 'unsupported'
              ? 'Speech recognition is unavailable in this browser. You can still practice using text input above.'
              : 'Hold the mic (or Space), speak your response, then release. You can jump in while the customer is talking.'}
          </p>
        </div>
      </div>
    </div>
  );
}
