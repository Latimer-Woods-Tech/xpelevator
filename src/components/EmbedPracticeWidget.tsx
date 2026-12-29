'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { EmbedTurnMessage, PublicEmbedScenario } from '@/lib/embed-token';

interface EmbedPracticeWidgetProps {
  scenarioId: string;
}

const SIGNIN_URL = 'https://xpelevator.com/auth/signin';
const MAX_CHARS = 1000;

const DIFFICULTY_STYLES: Record<string, string> = {
  easy: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  medium: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  hard: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
};

export function EmbedPracticeWidget({ scenarioId }: EmbedPracticeWidgetProps) {
  const [scenario, setScenario] = useState<PublicEmbedScenario | null>(null);
  const [stateToken, setStateToken] = useState<string>('');
  const [messages, setMessages] = useState<EmbedTurnMessage[]>([]);
  const [turnCount, setTurnCount] = useState<number>(0);
  const [maxTurns, setMaxTurns] = useState<number>(3);
  const [done, setDone] = useState<boolean>(false);
  const [input, setInput] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [sending, setSending] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const loadScenario = useCallback(async () => {
    setLoading(true);
    setError(null);
    setDone(false);
    setTurnCount(0);
    setInput('');
    try {
      const res = await fetch(`/api/embed/${encodeURIComponent(scenarioId)}`, {
        cache: 'no-store',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.scenario || typeof data.stateToken !== 'string') {
        throw new Error(data?.error || 'Could not load this practice scenario.');
      }
      setScenario(data.scenario as PublicEmbedScenario);
      setStateToken(data.stateToken);
      setMaxTurns(typeof data.maxTurns === 'number' ? data.maxTurns : 3);
      setMessages([{ role: 'customer', content: data.scenario.openingPrompt }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load this practice scenario.');
    } finally {
      setLoading(false);
    }
  }, [scenarioId]);

  useEffect(() => {
    void loadScenario();
  }, [loadScenario]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending]);

  async function submitTurn() {
    const trimmed = input.trim();
    if (!trimmed || sending || done || !stateToken) return;

    setSending(true);
    setError(null);

    const snapshot = [...messages];
    setMessages((prev) => [...prev, { role: 'user', content: trimmed }]);
    setInput('');

    try {
      const res = await fetch(`/api/embed/${encodeURIComponent(scenarioId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          stateToken,
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data || typeof data.reply !== 'string') {
        throw new Error(data?.error || 'Could not send your reply. Please try again.');
      }

      setMessages((prev) => [...prev, { role: 'customer', content: data.reply }]);
      setTurnCount(typeof data.turnCount === 'number' ? data.turnCount : turnCount + 1);
      if (typeof data.stateToken === 'string') {
        setStateToken(data.stateToken);
      }
      if (data.done) {
        setDone(true);
      } else {
        inputRef.current?.focus();
      }
    } catch (err) {
      setMessages(snapshot);
      setInput(trimmed);
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSending(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void submitTurn();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitTurn();
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-3 text-slate-300">
        <div className="w-full max-w-xl rounded-xl border border-slate-800 bg-slate-900 p-5 text-center text-sm">
          Loading practice conversation...
        </div>
      </div>
    );
  }

  if (!scenario) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-3 text-slate-200">
        <div className="w-full max-w-xl rounded-xl border border-slate-800 bg-slate-900 p-5 text-center">
          <p className="text-sm font-medium text-rose-300">
            {error || 'This practice scenario could not be found.'}
          </p>
          <button
            type="button"
            onClick={() => void loadScenario()}
            className="mt-3 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-700"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  const turnsRemaining = Math.max(0, maxTurns - turnCount);
  const badgeClass =
    DIFFICULTY_STYLES[scenario.difficulty] ?? 'bg-slate-800 text-slate-300 border-slate-700';

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 p-3 text-slate-100">
      <section
        aria-label="Practice customer conversation"
        className="mx-auto flex w-full max-w-xl flex-1 flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900 shadow-lg"
      >
        {/* Compact header */}
        <header className="flex items-start justify-between gap-3 border-b border-slate-800 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-[11px] font-medium uppercase tracking-wider text-slate-400">
              {scenario.packName}
            </p>
            <h1 className="truncate text-sm font-semibold text-white">{scenario.title}</h1>
            <p className="truncate text-xs text-slate-400">{scenario.customerRole}</p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span
              className={`rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize ${badgeClass}`}
            >
              {scenario.difficulty}
            </span>
            <span className="text-[11px] text-slate-400">
              {done
                ? 'Practice complete'
                : `${turnsRemaining} ${turnsRemaining === 1 ? 'turn' : 'turns'} left`}
            </span>
          </div>
        </header>

        {/* Conversation transcript */}
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
          {messages.map((msg, idx) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={idx}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                <span className="mb-1 text-[10px] font-medium uppercase tracking-wide text-slate-500">
                  {isUser ? 'You' : 'Customer'}
                </span>
                <div
                  className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                    isUser
                      ? 'bg-blue-600 text-white'
                      : 'border border-slate-700/80 bg-slate-800/90 text-slate-100'
                  }`}
                >
                  {msg.content}
                </div>
              </div>
            );
          })}

          {sending && (
            <div className="flex items-start">
              <div className="rounded-xl border border-slate-700/80 bg-slate-800/70 px-3.5 py-2 text-xs text-slate-400">
                Customer is replying...
              </div>
            </div>
          )}

          <div ref={listEndRef} />
        </div>

        {/* Error banner */}
        {error && (
          <div
            role="alert"
            className="mx-4 mb-2 rounded-lg border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200"
          >
            {error}
          </div>
        )}

        {/* Footer: input form or completion CTA */}
        {done ? (
          <div className="border-t border-slate-800 bg-slate-900/95 px-4 py-3.5">
            <p className="text-xs font-medium text-emerald-300">
              Nice work! You finished this 3-turn practice round.
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Sign in to XPElevator to get full scorecards, voice calls, and your full team library.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <a
                href={SIGNIN_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-blue-500"
              >
                Continue on XPElevator
              </a>
              <button
                type="button"
                onClick={() => void loadScenario()}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
              >
                Practice again
              </button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="border-t border-slate-800 bg-slate-900/95 px-3 py-2.5"
          >
            <div className="flex items-end gap-2">
              <textarea
                id="embed-reply-input"
                name="reply"
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value.slice(0, MAX_CHARS))}
                onKeyDown={handleKeyDown}
                rows={2}
                disabled={sending}
                placeholder="Type how you would respond to the customer..."
                aria-label="Your reply to the customer"
                className="flex-1 resize-none rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-blue-500 focus:outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={sending || input.trim().length === 0}
                className="shrink-0 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {sending ? 'Sending...' : 'Send'}
              </button>
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
              <span className="hidden sm:inline">Press Enter to send</span>
              <span className="ml-auto">
                {input.length}/{MAX_CHARS}
              </span>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
