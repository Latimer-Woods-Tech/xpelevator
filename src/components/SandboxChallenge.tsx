'use client';

import { useState, useRef, useEffect, type FormEvent } from 'react';
import {
  SANDBOX_MAX_TURNS,
  SANDBOX_MAX_MESSAGE_CHARS,
  type PublicSandboxScenario,
  type SandboxMessage,
  type SandboxScorecard,
  type SandboxScenarioId,
} from '@/lib/sandbox';

interface SandboxChallengeProps {
  scenarios: PublicSandboxScenario[];
}

export function SandboxChallenge({ scenarios }: SandboxChallengeProps) {
  const [selectedId, setSelectedId] = useState<SandboxScenarioId>(
    scenarios[0]?.id ?? 'angry-churn'
  );
  const scenario = scenarios.find((s) => s.id === selectedId) ?? scenarios[0];

  const [messages, setMessages] = useState<SandboxMessage[]>(() =>
    scenario ? [{ role: 'customer', content: scenario.openingLine }] : []
  );
  const [input, setInput] = useState('');
  const [turn, setTurn] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scorecard, setScorecard] = useState<SandboxScorecard | null>(null);
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const transcriptRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = transcriptRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, sending, scorecard]);

  if (!scenario) return null;

  const done = scorecard !== null;

  function selectScenario(nextId: SandboxScenarioId) {
    const next = scenarios.find((s) => s.id === nextId);
    if (!next) return;
    setSelectedId(nextId);
    setMessages([{ role: 'customer', content: next.openingLine }]);
    setInput('');
    setTurn(0);
    setSending(false);
    setError(null);
    setScorecard(null);
    setCopied(false);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending || done) return;

    setSending(true);
    setError(null);

    const historySnapshot = [...messages];
    setMessages((prev) => [...prev, { role: 'user', content: trimmed }]);
    setInput('');

    try {
      const res = await fetch('/api/sandbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenarioId: scenario.id,
          history: historySnapshot,
          message: trimmed,
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data || typeof data.reply !== 'string') {
        throw new Error(data?.error || 'Could not send your reply. Please try again.');
      }

      setMessages((prev) => [...prev, { role: 'customer', content: data.reply }]);
      setTurn(typeof data.turn === 'number' ? data.turn : turn + 1);
      if (data.done && data.scorecard) {
        setScorecard(data.scorecard as SandboxScorecard);
      } else {
        inputRef.current?.focus();
      }
    } catch (err) {
      setMessages(historySnapshot);
      setInput(trimmed);
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSending(false);
    }
  }

  async function handleCopyScore() {
    if (!scorecard) return;
    try {
      await navigator.clipboard.writeText(scorecard.shareText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setError('Could not copy automatically—select and copy your score above.');
    }
  }

  const remainingTurns = Math.max(0, SANDBOX_MAX_TURNS - turn);
  const scoreRingPct = scorecard ? Math.min(100, Math.max(0, scorecard.overallScore * 10)) : 0;

  return (
    <section
      id="sandbox"
      aria-label="60-second tough customer challenge"
      className="mx-auto max-w-4xl rounded-3xl studio-glass skin-pin-dark p-5 shadow-2xl shadow-black/60 sm:p-7"
    >
      {/* Top Incoming Call header */}
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
            <span className="h-2 w-2 rounded-full bg-emerald-400 studio-call-pulse" />
            <span>Incoming Call · No Sign-In Required</span>
          </div>
          <h2 className="mt-1.5 text-lg font-semibold text-white sm:text-xl">
            Step into the call. Three replies. Honest score out of 10.
          </h2>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-300">
          <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 font-mono tabular-nums font-medium">
            {done
              ? 'Scored'
              : `Turn ${Math.min(turn + 1, SANDBOX_MAX_TURNS)} of ${SANDBOX_MAX_TURNS}`}
          </span>
          {(turn > 0 || done) && (
            <button
              type="button"
              onClick={() => selectScenario(scenario.id)}
              className="rounded-full border border-white/10 px-3 py-1 text-slate-300 transition hover:border-white/25 hover:text-white"
            >
              Restart
            </button>
          )}
        </div>
      </div>

      {/* 3 scenario caller cards */}
      <div
        role="tablist"
        aria-label="Choose a tough customer scenario"
        className="mb-5 grid grid-cols-1 gap-2.5 sm:grid-cols-3"
      >
        {scenarios.map((item) => {
          const active = item.id === scenario.id;
          return (
            <button
              key={item.id}
              role="tab"
              type="button"
              aria-selected={active}
              onClick={() => selectScenario(item.id)}
              className={`rounded-2xl border px-4 py-3 text-left transition ${
                active
                  ? 'border-amber-300/50 bg-amber-300/10 text-white shadow-lg shadow-black/30'
                  : 'border-white/10 bg-black/25 text-slate-300 hover:border-white/20 hover:text-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">{item.label}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${
                    active ? 'bg-amber-300/20 text-amber-200' : 'bg-white/5 text-slate-400'
                  }`}
                >
                  {item.badge}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-400">{item.customerName}</p>
            </button>
          );
        })}
      </div>

      {/* Caller brief bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-black/35 px-4 py-3 text-xs">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300">
            <svg className="h-3.5 w-3.5" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 0 0 2.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 0 1-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 0 0-1.091-.852H4.5A2.25 2.25 0 0 0 2.25 4.5v2.25Z" />
            </svg>
          </span>
          <span className="font-semibold text-white">{scenario.customerName}</span>
          <span className="text-slate-400">·</span>
          <span className="text-slate-400">{scenario.customerRole}</span>
        </div>
        <p className="text-slate-300">{scenario.context}</p>
      </div>

      {/* Live conversation thread */}
      <div
        ref={transcriptRef}
        aria-live="polite"
        className="mb-4 max-h-80 space-y-3 overflow-y-auto rounded-2xl border border-white/10 bg-black/45 p-4"
      >
        {messages.map((msg, idx) => {
          const isUser = msg.role === 'user';
          return (
            <div
              key={`${idx}-${msg.role}`}
              className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                  isUser
                    ? 'bg-emerald-700 text-white'
                    : 'border border-white/10 bg-slate-900/90 text-slate-100'
                }`}
              >
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide">
                  {isUser ? 'You' : scenario.customerName}
                </p>
                <p>{msg.content}</p>
              </div>
            </div>
          );
        })}
        {sending && (
          <div className="flex justify-start">
            <div className="rounded-2xl border border-white/10 bg-slate-900/90 px-4 py-2.5 text-sm text-amber-200/90">
              {scenario.customerName} is responding…
            </div>
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className="mb-3 rounded-xl border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
          {error}
        </p>
      )}

      {/* Tactile reply bar */}
      {!done && (
        <form onSubmit={handleSubmit} className="space-y-2">
          <label htmlFor="sandbox-reply" className="sr-only">
            Your reply to {scenario.customerName}
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <textarea
              ref={inputRef}
              id="sandbox-reply"
              rows={2}
              maxLength={SANDBOX_MAX_MESSAGE_CHARS}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSubmit(e);
                }
              }}
              placeholder={`Answer ${scenario.customerName} right now…`}
              disabled={sending}
              className="flex-1 resize-none rounded-2xl border border-white/15 bg-black/50 px-4 py-3 text-sm text-white placeholder-slate-300 focus:border-emerald-400/60 focus:outline-none disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={sending || input.trim().length === 0}
              className="min-h-[48px] rounded-2xl bg-emerald-500 px-6 py-3 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45 sm:self-end"
            >
              {sending ? 'Sending…' : remainingTurns === 1 ? 'Send & Score' : 'Answer Caller'}
            </button>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>
              {remainingTurns} {remainingTurns === 1 ? 'reply' : 'replies'} left until your /10 Game Tape
            </span>
            <span className="font-mono tabular-nums">
              {input.length}/{SANDBOX_MAX_MESSAGE_CHARS}
            </span>
          </div>
        </form>
      )}

      {/* Instant /10 Game Tape Scorecard */}
      {done && scorecard && (
        <div className="mt-5 rounded-2xl border border-amber-300/35 bg-black/60 p-5">
          <div className="flex flex-col gap-4 border-b border-white/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <div
                className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-full"
                style={{
                  background: `conic-gradient(#e5b567 ${scoreRingPct}%, rgba(255,255,255,0.08) 0)`,
                }}
              >
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#07090f] font-mono tabular-nums text-lg font-bold text-white">
                  {scorecard.overallScore.toFixed(1)}
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
                  Game Tape Scorecard
                </p>
                <p className="mt-0.5 text-sm text-slate-300">
                  Scored out of 10 on tone, ownership, and next step.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleCopyScore}
                className="rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-semibold text-white transition hover:border-amber-300/50 hover:bg-white/10"
              >
                {copied ? 'Copied Score!' : 'Copy Score'}
              </button>
              <a
                href="/auth/signin?intent=operator"
                className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
              >
                Launch Under Your Brand →
              </a>
              <a
                href="/pricing"
                className="rounded-xl border border-white/15 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-white/30 hover:text-white"
              >
                Wholesale Plans
              </a>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {scorecard.criteriaScores.map((c) => (
              <div
                key={c.id}
                className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">{c.label}</span>
                  <span className="font-mono tabular-nums font-bold text-amber-300">
                    {c.score.toFixed(1)}/10
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-300 to-emerald-400"
                    style={{ width: `${Math.min(100, Math.max(0, c.score * 10))}%` }}
                  />
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-300">{c.feedback}</p>
              </div>
            ))}
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Turning-Point Line
              </p>
              <p className="mt-1 text-xs italic text-slate-200">
                &ldquo;{scorecard.turningPointQuote}&rdquo;
              </p>
            </div>
            <div className="rounded-xl border border-amber-300/25 bg-amber-300/5 p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                One Thing to Try Next Round
              </p>
              <p className="mt-1 text-xs text-slate-200">{scorecard.nextStepTip}</p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
