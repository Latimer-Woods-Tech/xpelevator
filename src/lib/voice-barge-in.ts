/**
 * Pure voice barge-in (full-duplex interruption) helpers.
 *
 * Kept framework-free so VAD thresholds and RMS energy math can be tested
 * deterministically without browser audio mocks.
 */

export type BargeInVoicePhase =
  | 'starting'
  | 'ai-speaking'
  | 'idle'
  | 'listening'
  | 'processing'
  | 'ended'
  | 'unsupported';

export const DEFAULT_BARGE_IN_THRESHOLD = 0.08;
export const DEFAULT_BARGE_IN_MIN_FRAMES = 3;

export interface BargeInCheckInput {
  phase: BargeInVoicePhase | string;
  rms: number;
  threshold?: number;
  consecutiveFrames: number;
  minFrames?: number;
}

/**
 * Compute root-mean-square (RMS) energy for a frame of normalized PCM audio
 * samples (typically in [-1, 1] from `AnalyserNode.getFloatTimeDomainData`).
 */
export function computeRmsEnergy(samples: Float32Array): number {
  if (samples.length === 0) return 0;

  let sumSquares = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (!Number.isFinite(s)) continue;
    sumSquares += s * s;
  }

  return Math.sqrt(sumSquares / samples.length);
}

/**
 * Deterministic VAD barge-in decision.
 *
 * Only triggers while the virtual customer is actively speaking (`ai-speaking`),
 * when frame RMS meets or exceeds `threshold` (default 0.08) for at least
 * `minFrames` consecutive frames (default 3) so brief clicks/pops do not
 * false-trigger.
 */
export function shouldTriggerBargeIn({
  phase,
  rms,
  threshold = DEFAULT_BARGE_IN_THRESHOLD,
  consecutiveFrames,
  minFrames = DEFAULT_BARGE_IN_MIN_FRAMES,
}: BargeInCheckInput): boolean {
  if (phase !== 'ai-speaking') return false;
  if (!Number.isFinite(rms) || rms < 0) return false;
  if (!Number.isFinite(threshold) || threshold < 0) return false;

  const requiredFrames = Math.max(1, Math.floor(minFrames));
  if (!Number.isFinite(consecutiveFrames) || consecutiveFrames < requiredFrames) {
    return false;
  }

  return rms >= threshold;
}
