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
      // Restore input and roll back the optimistic user bubble on error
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

  return (
    <section
      id="sandbox"
      aria-label="60-second tough customer challenge"
      className="mx-auto max-w-4xl rounded-2xl border border-slate-700/80 bg-slate-900/90 p-5 shadow-2xl shadow-black/40 sm:p-7"
    >
      {/* Top header & scenario tabs */}
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-blue-400">
            60-Second Live Challenge · No Sign-In Required
          </p>
          <h2 className="mt-1 text-lg font-semibold text-white sm:text-xl">
            Step into the call. Three replies. Honest score out of 10.
          </h2>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-300">
          <span className="rounded-full border border-slate-700 bg-slate-800 px-3 py-1 font-medium">
            {done
              ? 'Scored'
              : `Turn ${Math.min(turn + 1, SANDBOX_MAX_TURNS)} of ${SANDBOX_MAX_TURNS}`}
          </span>
          {(turn > 0 || done) && (
            <button
              type="button"
              onClick={() => selectScenario(scenario.id)}
              className="rounded-full border border-slate-700 px-3 py-1 text-slate-300 transition hover:border-slate-500 hover:text-white"
            >
              Restart
            </button>
          )}
        </div>
      </div>

      {/* 3 scenario tabs */}
      <div
        role="tablist"
        aria-label="Choose a tough customer scenario"
        className="mb-5 grid grid-cols-1 gap-2 sm:grid-cols-3"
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
              className={`rounded-xl border px-3.5 py-2.5 text-left transition ${
                active
                  ? 'border-blue-500 bg-blue-950/50 text-white shadow-sm'
                  : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700 hover:text-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">{item.label}</span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide ${
                    active ? 'bg-blue-500/20 text-blue-300' : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {item.badge}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-400">{item.customerName}</p>
            </button>
          );
        })}
      </div>

      {/* Customer brief bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-4 py-2.5 text-xs">
        <div>
          <span className="font-semibold text-white">{scenario.customerName}</span>
          <span className="mx-1.5 text-slate-600">·</span>
          <span className="text-slate-400">{scenario.customerRole}</span>
        </div>
        <p className="text-slate-300">{scenario.context}</p>
      </div>

      {/* Conversation thread */}
      <div
        ref={transcriptRef}
        aria-live="polite"
        className="mb-4 max-h-80 space-y-3 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/80 p-4"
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
                    ? 'bg-blue-600 text-white'
                    : 'border border-slate-800 bg-slate-900 text-slate-100'
                }`}
              >
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide opacity-75">
                  {isUser ? 'You' : scenario.customerName}
                </p>
                <p>{msg.content}</p>
              </div>
            </div>
          );
        })}
        {sending && (
          <div className="flex justify-start">
            <div className="rounded-2xl border border-slate-800 bg-slate-900 px-4 py-2.5 text-sm text-slate-400">
              {scenario.customerName} is responding…
            </div>
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className="mb-3 rounded-lg border border-red-800/70 bg-red-950/50 px-3 py-2 text-xs text-red-200">
          {error}
        </p>
      )}

      {/* Input form while in progress */}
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
              placeholder={`Type how you would answer ${scenario.customerName} right now…`}
              disabled={sending}
              className="flex-1 resize-none rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={sending || input.trim().length === 0}
              className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50 sm:self-end"
            >
              {sending ? 'Sending…' : remainingTurns === 1 ? 'Send & Score' : 'Send Reply'}
            </button>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>
              {remainingTurns} {remainingTurns === 1 ? 'reply' : 'replies'} left until your /10 scorecard
            </span>
            <span>
              {input.length}/{SANDBOX_MAX_MESSAGE_CHARS}
            </span>
          </div>
        </form>
      )}

      {/* Instant /10 Scorecard */}
      {done && scorecard && (
        <div className="mt-5 rounded-xl border border-blue-500/40 bg-slate-950/95 p-5">
          <div className="flex flex-col gap-4 border-b border-slate-800 pb-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-blue-400">
                Your Tough Customer Scorecard
              </p>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-4xl font-bold tracking-tight text-white">
                  {scorecard.overallScore.toFixed(1)}
                </span>
                <span className="text-lg font-medium text-slate-400">/ 10</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleCopyScore}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-white transition hover:border-blue-500 hover:bg-slate-700"
              >
                {copied ? 'Copied Score!' : 'Copy Score'}
              </button>
              <a
                href="/auth/signin?intent=operator"
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-blue-500"
              >
                Launch Under Your Brand →
              </a>
              <a
                href="/pricing"
                className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-500 hover:text-white"
              >
                Wholesale Plans
              </a>
            </div>
          </div>

          {/* 3 weighted criteria */}
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {scorecard.criteriaScores.map((c) => (
              <div
                key={c.id}
                className="rounded-lg border border-slate-800 bg-slate-900/70 p-3"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">{c.label}</span>
                  <span className="font-mono font-bold text-blue-300">
                    {c.score.toFixed(1)}/10
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-blue-500"
                    style={{ width: `${Math.min(100, Math.max(0, c.score * 10))}%` }}
                  />
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-300">{c.feedback}</p>
              </div>
            ))}
          </div>

          {/* Turning point + next-step coaching tip */}
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Turning-Point Line
              </p>
              <p className="mt-1 text-xs italic text-slate-200">
                &ldquo;{scorecard.turningPointQuote}&rdquo;
              </p>
            </div>
            <div className="rounded-lg border border-blue-900/60 bg-blue-950/30 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-300">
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
