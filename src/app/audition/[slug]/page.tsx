'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useParams } from 'next/navigation';
import { ThresholdBreath } from '@/components/ThresholdBreath';
import type {
  PublicSandboxScenario,
  SandboxMessage,
  SandboxScorecard,
} from '@/lib/sandbox';

interface PublicAuditionData {
  slug: string;
  title: string;
  roleName: string;
  scenario: PublicSandboxScenario;
}

export default function AuditionPage() {
  const params = useParams<{ slug: string }>();
  const slug = typeof params?.slug === 'string' ? params.slug : '';

  const [audition, setAudition] = useState<PublicAuditionData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [candidateName, setCandidateName] = useState('');
  const [candidateEmail, setCandidateEmail] = useState('');
  const [intakeError, setIntakeError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);

  const [messages, setMessages] = useState<SandboxMessage[]>([]);
  const [stateToken, setStateToken] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [turn, setTurn] = useState(0);
  const [maxTurns, setMaxTurns] = useState(3);
  const [submitting, setSubmitting] = useState(false);
  const [turnError, setTurnError] = useState<string | null>(null);

  const [scorecard, setScorecard] = useState<SandboxScorecard | null>(null);
  const [submissionId, setSubmissionId] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;

    async function loadAudition() {
      setLoading(true);
      setLoadError(null);
      try {
        const res = await fetch(`/api/audition/${encodeURIComponent(slug)}`, {
          cache: 'no-store',
        });
        if (!res.ok) {
          const data = (await res.json().catch(() => null)) as { error?: string } | null;
          if (!cancelled) {
            setLoadError(
              data?.error || 'This audition link is not active right now. Please check with the hiring team.'
            );
          }
          return;
        }
        const data = (await res.json()) as PublicAuditionData;
        if (!cancelled) {
          setAudition(data);
        }
      } catch {
        if (!cancelled) {
          setLoadError('We could not load this audition right now. Please refresh and try again.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadAudition();
    return () => {
      cancelled = true;
    };
  }, [slug]);

  function handleStart(event: FormEvent) {
    event.preventDefault();
    setIntakeError(null);

    const trimmedName = candidateName.trim();
    const trimmedEmail = candidateEmail.trim();

    if (trimmedName.length < 2 || trimmedName.length > 80) {
      setIntakeError('Please enter your full name (2 to 80 characters).');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setIntakeError('Please enter a valid email address.');
      return;
    }
    if (!audition) return;

    setMessages([{ role: 'customer', content: audition.scenario.openingLine }]);
    setStarted(true);
  }

  async function handleSendTurn(event: FormEvent) {
    event.preventDefault();
    if (!audition || submitting || scorecard) return;

    const trimmed = draft.trim();
    if (!trimmed) {
      setTurnError('Please write a response before sending.');
      return;
    }

    setSubmitting(true);
    setTurnError(null);

    try {
      const res = await fetch(`/api/audition/${encodeURIComponent(audition.slug)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidateName: candidateName.trim(),
          candidateEmail: candidateEmail.trim(),
          message: trimmed,
          ...(stateToken ? { stateToken } : {}),
        }),
      });

      const data = (await res.json().catch(() => null)) as {
        error?: string;
        reply?: string;
        turn?: number;
        maxTurns?: number;
        done?: boolean;
        stateToken?: string;
        scorecard?: SandboxScorecard;
        submissionId?: string | null;
      } | null;

      if (!res.ok || !data?.reply) {
        setTurnError(data?.error || 'Could not send your reply. Please try again.');
        return;
      }

      if (data.stateToken) {
        setStateToken(data.stateToken);
      }

      setMessages([
        ...messages,
        { role: 'user', content: trimmed },
        { role: 'customer', content: data.reply },
      ]);
      setDraft('');
      setTurn(data.turn ?? turn + 1);
      if (data.maxTurns) setMaxTurns(data.maxTurns);
      if (data.done && data.scorecard) {
        setScorecard(data.scorecard);
        setSubmissionId(data.submissionId ?? null);
      }
    } catch {
      setTurnError('Connection issue while sending your reply. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <ThresholdBreath />

      <main className="max-w-3xl mx-auto px-4 py-10">
        {loading && (
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-8 text-center text-slate-300">
            Loading your role audition...
          </div>
        )}

        {!loading && loadError && (
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-8 space-y-3">
            <h1 className="text-2xl font-semibold text-white">Audition unavailable</h1>
            <p className="text-slate-300 leading-relaxed">{loadError}</p>
          </div>
        )}

        {!loading && audition && !started && (
          <section className="rounded-xl border border-slate-800 bg-slate-900/80 p-6 sm:p-8 space-y-6">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                Role Audition · {audition.roleName}
              </p>
              <h1 className="text-2xl sm:text-3xl font-semibold text-white">
                {audition.title}
              </h1>
              <p className="text-slate-300 leading-relaxed">
                This short practice conversation takes about three minutes. You will reply to a
                simulated customer across three turns, just like you would on the job. There are no
                trick questions — respond clearly, calmly, and in your own words.
              </p>
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-white">
                  {audition.scenario.customerName}
                </span>
                <span className="text-xs text-slate-400">
                  {audition.scenario.customerRole}
                </span>
              </div>
              <p className="text-sm text-slate-300">{audition.scenario.context}</p>
            </div>

            <form onSubmit={handleStart} className="space-y-4">
              <div>
                <label
                  htmlFor="candidate-name"
                  className="block text-sm font-medium text-slate-200 mb-1"
                >
                  Your full name
                </label>
                <input
                  id="candidate-name"
                  type="text"
                  required
                  maxLength={80}
                  value={candidateName}
                  onChange={(e) => setCandidateName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="candidate-email"
                  className="block text-sm font-medium text-slate-200 mb-1"
                >
                  Your email address
                </label>
                <input
                  id="candidate-email"
                  type="email"
                  required
                  value={candidateEmail}
                  onChange={(e) => setCandidateEmail(e.target.value)}
                  placeholder="alex@example.com"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              {intakeError && (
                <p role="alert" className="text-sm text-rose-400">
                  {intakeError}
                </p>
              )}

              <button
                type="submit"
                className="w-full sm:w-auto rounded-lg bg-emerald-500 px-6 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition-colors"
              >
                Start 3-turn conversation
              </button>
            </form>
          </section>
        )}

        {!loading && audition && started && (
          <section className="space-y-6">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                  {audition.roleName}
                </p>
                <h1 className="text-xl font-semibold text-white">{audition.title}</h1>
              </div>
              <span className="rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-medium text-slate-200">
                {scorecard ? 'Completed' : `Turn ${Math.min(turn + 1, maxTurns)} of ${maxTurns}`}
              </span>
            </header>

            <div className="space-y-3">
              {messages.map((msg, idx) => (
                <div
                  key={`${msg.role}-${idx}`}
                  className={`rounded-xl p-4 border ${
                    msg.role === 'customer'
                      ? 'border-slate-800 bg-slate-900/80 text-slate-100'
                      : 'border-emerald-800/60 bg-emerald-950/40 text-emerald-50 ml-6'
                  }`}
                >
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1">
                    {msg.role === 'customer' ? audition.scenario.customerName : candidateName.trim()}
                  </p>
                  <p className="text-sm leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                </div>
              ))}
            </div>

            {!scorecard && (
              <form onSubmit={handleSendTurn} className="space-y-3">
                <label htmlFor="candidate-reply" className="block text-sm font-medium text-slate-200">
                  Your reply
                </label>
                <textarea
                  id="candidate-reply"
                  rows={4}
                  maxLength={800}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  disabled={submitting}
                  placeholder="Write how you would respond in real life..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs text-slate-400">{draft.length} / 800 characters</span>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="rounded-lg bg-emerald-500 px-5 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50 transition-colors"
                  >
                    {submitting ? 'Sending...' : 'Send reply'}
                  </button>
                </div>
                {turnError && (
                  <p role="alert" className="text-sm text-rose-400">
                    {turnError}
                  </p>
                )}
              </form>
            )}

            {scorecard && (
              <div className="rounded-xl border border-emerald-700/60 bg-slate-900/90 p-6 space-y-5">
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                      Audition complete
                    </p>
                    <h2 className="text-2xl font-semibold text-white">
                      Thank you, {candidateName.trim()}
                    </h2>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-slate-400">Overall score</p>
                    <p className="text-3xl font-bold text-emerald-400">
                      {scorecard.overallScore.toFixed(1)}
                      <span className="text-base font-normal text-slate-400"> / 10</span>
                    </p>
                  </div>
                </div>

                <p className="text-sm text-slate-300 leading-relaxed">
                  Your responses have been recorded for the hiring team. Here is a clear summary of
                  how your conversation landed.
                </p>

                <div className="grid gap-3 sm:grid-cols-3">
                  {scorecard.criteriaScores.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-lg border border-slate-800 bg-slate-950/70 p-3.5 space-y-1.5"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-200">{c.label}</span>
                        <span className="text-sm font-bold text-emerald-400">
                          {c.score.toFixed(1)}/10
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">{c.feedback}</p>
                    </div>
                  ))}
                </div>

                <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-4 space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Turning point in your conversation
                  </p>
                  <p className="text-sm italic text-slate-200">
                    &ldquo;{scorecard.turningPointQuote}&rdquo;
                  </p>
                  <p className="text-xs text-slate-300 pt-1">
                    <span className="font-semibold text-emerald-400">Coaching note:</span>{' '}
                    {scorecard.nextStepTip}
                  </p>
                </div>

                {submissionId && (
                  <p className="text-xs text-slate-500">Receipt reference: {submissionId}</p>
                )}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
