'use client';

/**
 * AudioOrb — 60fps reactive Midnight Studio voice orb.
 *
 * Drives scale and halo glow directly from `getAmplitude()` inside
 * `requestAnimationFrame` (zero React re-renders per frame).
 */

import { useEffect, useRef } from 'react';

export type OrbMode = 'idle' | 'customer' | 'trainee' | 'processing';

interface AudioOrbProps {
  mode: OrbMode;
  getAmplitude: () => number;
  label?: string;
}

const MODE_COLORS: Record<
  OrbMode,
  { core: string; halo: string; ring: string }
> = {
  idle: {
    core: 'from-slate-700/80 via-slate-800/90 to-slate-900',
    halo: 'rgba(229, 181, 103, 0.22)',
    ring: 'border-amber-200/20',
  },
  customer: {
    core: 'from-amber-200/90 via-amber-400/75 to-indigo-500/80',
    halo: 'rgba(229, 181, 103, 0.55)',
    ring: 'border-amber-300/45',
  },
  trainee: {
    core: 'from-emerald-300/90 via-emerald-500/80 to-teal-700/85',
    halo: 'rgba(34, 197, 94, 0.55)',
    ring: 'border-emerald-400/50',
  },
  processing: {
    core: 'from-sky-300/80 via-blue-500/70 to-indigo-700/85',
    halo: 'rgba(96, 165, 250, 0.42)',
    ring: 'border-sky-300/35',
  },
};

export function AudioOrb({ mode, getAmplitude, label }: AudioOrbProps) {
  const coreRef = useRef<HTMLDivElement>(null);
  const haloRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) return;

    let rafId: number | null = null;
    let smoothed = 0;

    const frame = () => {
      const target =
        mode === 'customer'
          ? Math.max(0.14, getAmplitude())
          : mode === 'trainee'
          ? Math.max(0.22, getAmplitude() || 0.28 + 0.16 * Math.abs(Math.sin(performance.now() / 160)))
          : mode === 'processing'
          ? 0.12 + 0.08 * Math.sin(performance.now() / 240)
          : 0.03;

      smoothed += (target - smoothed) * 0.22;

      if (coreRef.current) {
        const scale = 1 + smoothed * 0.24;
        coreRef.current.style.transform = `scale(${scale.toFixed(3)})`;
      }
      if (haloRef.current) {
        const haloScale = 1.08 + smoothed * 0.48;
        const opacity = Math.min(0.92, 0.28 + smoothed * 0.65);
        haloRef.current.style.transform = `scale(${haloScale.toFixed(3)})`;
        haloRef.current.style.opacity = opacity.toFixed(3);
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [mode, getAmplitude]);

  const palette = MODE_COLORS[mode];

  return (
    <div
      className="relative flex flex-col items-center justify-center select-none"
      aria-hidden="true"
    >
      <div className="relative flex items-center justify-center w-32 h-32 sm:w-36 sm:h-36">
        {/* Outer reactive studio halo */}
        <div
          ref={haloRef}
          className="absolute inset-0 rounded-full blur-2xl transition-colors duration-300"
          style={{
            background: `radial-gradient(circle, ${palette.halo} 0%, transparent 72%)`,
          }}
        />
        {/* Outer glass ring */}
        <div
          className={`absolute inset-2 rounded-full border ${palette.ring} transition-colors duration-300`}
        />
        {/* Core reactive sphere */}
        <div
          ref={coreRef}
          className={`relative w-20 h-20 sm:w-24 sm:h-24 rounded-full bg-gradient-to-br ${palette.core} shadow-2xl border border-white/15 transition-colors duration-300 ${
            mode === 'idle' ? 'studio-orb-idle' : ''
          }`}
        >
          <div className="absolute inset-2 rounded-full bg-gradient-to-tr from-transparent via-white/10 to-white/30" />
        </div>
      </div>

      {label && (
        <span className="mt-2 text-[11px] font-medium uppercase tracking-[0.18em] text-slate-400">
          {label}
        </span>
      )}
    </div>
  );
}

export default AudioOrb;
