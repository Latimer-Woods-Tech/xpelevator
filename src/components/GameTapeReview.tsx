'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  analyzeGameTape,
  type GameTapeMessage,
  type TensionState,
} from '@/lib/game-tape';

interface GameTapeReviewProps {
  sessionId: string;
  messages: GameTapeMessage[];
}

const TENSION_STYLES: Record<TensionState, { label: string; badgeClass: string }> = {
  calm: {
    label: 'Calm',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  elevated: {
    label: 'Elevated',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  spike: {
    label: 'Spike',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  },
  resolved: {
    label: 'Resolved',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
};

export function GameTapeReview({ sessionId, messages }: GameTapeReviewProps) {
  const router = useRouter();
  const analysis = useMemo(() => analyzeGameTape(messages), [messages]);
  const [rewindingTurn, setRewindingTurn] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!messages || messages.length === 0) {
    return null;
  }

  async function handleRewind(forkTurn: number) {
    setError(null);
    setRewindingTurn(forkTurn);
    try {
      const response = await fetch(`/api/sessions/${sessionId}/rewind`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forkTurn }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        sessionId?: string;
        error?: string;
      };

      if (!response.ok || !data.sessionId) {
        setError(data.error ?? 'Could not create a practice rewind right now.');
        setRewindingTurn(null);
        return;
      }

      router.push(`/simulate/${data.sessionId}`);
    } catch {
      setError('Network issue while starting your rewind drill. Please try again.');
      setRewindingTurn(null);
    }
  }

  return (
    <section
      aria-label="Game Tape Review"
      className="mb-8 bg-slate-800/50 border border-slate-700 rounded-xl p-5 space-y-5"
    >
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-lg font-semibold text-white">Game Tape Review</h2>
          <p className="text-xs text-slate-400">
            Spot the turning points and rewind straight to a moment for a focused retry.
          </p>
        </div>
      </div>

      {/* Speaking metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-slate-900/60 border border-slate-700/80 rounded-lg p-3">
          <div className="text-xs text-slate-400">Talk-to-Listen</div>
          <div className="text-xl font-bold text-white mt-0.5">
            {analysis.talkToListenRatio}%
          </div>
        </div>
        <div className="bg-slate-900/60 border border-slate-700/80 rounded-lg p-3">
          <div className="text-xs text-slate-400">Longest Monologue</div>
          <div className="text-xl font-bold text-white mt-0.5">
            {analysis.longestMonologueWords} words
          </div>
        </div>
        <div className="bg-slate-900/60 border border-slate-700/80 rounded-lg p-3">
          <div className="text-xs text-slate-400">Filler Words</div>
          <div className="text-xl font-bold text-white mt-0.5">
            {analysis.fillerWordCount}
          </div>
        </div>
      </div>

      {/* Emotional tension arc */}
      <div>
        <div className="text-xs font-medium text-slate-400 uppercase tracking-wide mb-2">
          Emotional Tension Arc
        </div>
        <div className="flex flex-wrap gap-1.5">
          {analysis.tensionArc.map((point) => {
            const style = TENSION_STYLES[point.state];
            return (
              <span
                key={point.turnIndex}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border ${style.badgeClass}`}
              >
                <span className="opacity-75">T{point.turnIndex + 1}</span>
                <span className="font-medium">{style.label}</span>
              </span>
            );
          })}
        </div>
      </div>

      {/* Turning points */}
      {analysis.turningPoints.length > 0 && (
        <div className="space-y-3">
          <div className="text-xs font-medium text-slate-400 uppercase tracking-wide">
            Key Turning Points
          </div>
          <div className="grid grid-cols-1 gap-3">
            {analysis.turningPoints.map((tp) => {
              const isBusy = rewindingTurn === tp.forkTurn;
              return (
                <div
                  key={`${tp.turnNumber}-${tp.forkTurn}`}
                  className="bg-slate-900/70 border border-slate-700 rounded-lg p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <span className="text-xs font-semibold uppercase tracking-wide text-blue-300">
                      Turn {tp.turnNumber}
                    </span>
                    <button
                      type="button"
                      disabled={rewindingTurn !== null}
                      onClick={() => handleRewind(tp.forkTurn)}
                      className="text-xs font-medium px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white transition-colors"
                    >
                      {isBusy
                        ? 'Starting rewind…'
                        : `Rewind to Turn ${tp.forkTurn} & Retry`}
                    </button>
                  </div>

                  <blockquote className="text-sm text-slate-200 border-l-2 border-slate-600 pl-3 italic">
                    &ldquo;{tp.quote}&rdquo;
                  </blockquote>

                  <p className="text-xs text-slate-300 leading-relaxed">{tp.note}</p>

                  <div className="bg-slate-800/80 border border-slate-700/80 rounded-md p-2.5">
                    <div className="text-[11px] font-medium uppercase tracking-wide text-teal-300 mb-1">
                      Stronger Phrasing to Try
                    </div>
                    <p className="text-xs text-slate-200 leading-relaxed">
                      &ldquo;{tp.strongerPhrasing}&rdquo;
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-rose-400">
          {error}
        </p>
      )}
    </section>
  );
}

export default GameTapeReview;
