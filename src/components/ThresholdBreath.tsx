'use client';

import { useEffect, useState } from 'react';

const INHALE_SECONDS = 4;
const EXHALE_SECONDS = 6;
const TOTAL_SECONDS = INHALE_SECONDS + EXHALE_SECONDS;

export function ThresholdBreath() {
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!active) return;

    const startedAt = Date.now();
    const interval = setInterval(() => {
      const next = Date.now() - startedAt;
      if (next >= TOTAL_SECONDS * 1000) {
        setElapsedMs(TOTAL_SECONDS * 1000);
        setActive(false);
        clearInterval(interval);
      } else {
        setElapsedMs(next);
      }
    }, 100);

    return () => clearInterval(interval);
  }, [active]);

  if (dismissed) return null;

  const elapsedSec = elapsedMs / 1000;
  const completed = !active && elapsedMs >= TOTAL_SECONDS * 1000;
  const isInhale = elapsedSec < INHALE_SECONDS;
  const phaseRemaining = isInhale
    ? Math.max(1, Math.ceil(INHALE_SECONDS - elapsedSec))
    : Math.max(1, Math.ceil(TOTAL_SECONDS - elapsedSec));
  const progressPct = Math.min(100, Math.round((elapsedMs / (TOTAL_SECONDS * 1000)) * 100));

  return (
    <div
      role="region"
      aria-label="10-second grounding breath"
      className="bg-slate-900/90 border-b border-slate-800 px-4 py-2.5 text-slate-200"
    >
      <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span
            className="inline-flex h-2.5 w-2.5 rounded-full bg-teal-400 shrink-0"
            aria-hidden="true"
          />
          <div className="text-sm leading-snug">
            <span className="font-medium text-white">
              Drop your shoulders. Let them finish their first sentence.
            </span>
            {active && (
              <span className="ml-2 text-teal-300 font-medium">
                {isInhale
                  ? `Inhale slowly… ${phaseRemaining}s`
                  : `Exhale slowly… ${phaseRemaining}s`}
              </span>
            )}
            {completed && (
              <span className="ml-2 text-teal-300 font-medium">
                10-second reset complete. Ready when you are.
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!active && !completed && (
            <button
              type="button"
              onClick={() => {
                setElapsedMs(0);
                setActive(true);
              }}
              className="text-xs font-medium px-3 py-1.5 rounded-md bg-teal-600 hover:bg-teal-500 text-white transition-colors"
            >
              Start 10s Breath (4s in / 6s out)
            </button>
          )}
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="text-xs font-medium px-2.5 py-1.5 rounded-md border border-slate-700 hover:border-slate-500 text-slate-300 hover:text-white transition-colors"
          >
            Dismiss
          </button>
        </div>
      </div>

      {active && (
        <div className="max-w-4xl mx-auto mt-2 h-1 w-full bg-slate-800 rounded-full overflow-hidden">
          <div
            className="h-full bg-teal-400 transition-all duration-100"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      )}
    </div>
  );
}

export default ThresholdBreath;
