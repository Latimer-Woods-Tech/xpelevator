import { describe, it, expect } from 'vitest';
import {
  computeRmsEnergy,
  shouldTriggerBargeIn,
  DEFAULT_BARGE_IN_THRESHOLD,
  DEFAULT_BARGE_IN_MIN_FRAMES,
} from '@/lib/voice-barge-in';

describe('computeRmsEnergy', () => {
  it('returns 0 for an empty buffer', () => {
    expect(computeRmsEnergy(new Float32Array(0))).toBe(0);
  });

  it('returns 0 for silence', () => {
    expect(computeRmsEnergy(new Float32Array([0, 0, 0, 0]))).toBe(0);
  });

  it('computes exact RMS for constant-magnitude alternating samples', () => {
    expect(computeRmsEnergy(new Float32Array([0.5, -0.5, 0.5, -0.5]))).toBeCloseTo(0.5, 6);
  });

  it('computes exact RMS for a single impulse', () => {
    // sqrt((1^2 + 0 + 0 + 0) / 4) = 0.5
    expect(computeRmsEnergy(new Float32Array([1, 0, 0, 0]))).toBeCloseTo(0.5, 6);
  });

  it('ignores non-finite samples without returning NaN', () => {
    expect(computeRmsEnergy(new Float32Array([NaN, 0.5, -0.5, Infinity]))).toBeCloseTo(
      Math.sqrt(0.5 / 4),
      6
    );
  });
});

describe('shouldTriggerBargeIn', () => {
  it('exports safe defaults (threshold = 0.08, minFrames = 3)', () => {
    expect(DEFAULT_BARGE_IN_THRESHOLD).toBe(0.08);
    expect(DEFAULT_BARGE_IN_MIN_FRAMES).toBe(3);
  });

  it('triggers when phase is ai-speaking and rms/frames meet defaults', () => {
    expect(
      shouldTriggerBargeIn({
        phase: 'ai-speaking',
        rms: 0.08,
        consecutiveFrames: 3,
      })
    ).toBe(true);

    expect(
      shouldTriggerBargeIn({
        phase: 'ai-speaking',
        rms: 0.25,
        consecutiveFrames: 5,
      })
    ).toBe(true);
  });

  it('does not trigger on brief clicks/pops below minFrames', () => {
    expect(
      shouldTriggerBargeIn({
        phase: 'ai-speaking',
        rms: 0.5,
        consecutiveFrames: 1,
      })
    ).toBe(false);

    expect(
      shouldTriggerBargeIn({
        phase: 'ai-speaking',
        rms: 0.5,
        consecutiveFrames: 2,
      })
    ).toBe(false);
  });

  it('does not trigger when rms is below threshold', () => {
    expect(
      shouldTriggerBargeIn({
        phase: 'ai-speaking',
        rms: 0.079,
        consecutiveFrames: 10,
      })
    ).toBe(false);
  });

  it('never triggers outside the ai-speaking phase', () => {
    for (const phase of ['starting', 'idle', 'listening', 'processing', 'ended', 'unsupported']) {
      expect(
        shouldTriggerBargeIn({
          phase,
          rms: 0.5,
          consecutiveFrames: 10,
        })
      ).toBe(false);
    }
  });

  it('respects custom threshold and minFrames overrides', () => {
    expect(
      shouldTriggerBargeIn({
        phase: 'ai-speaking',
        rms: 0.04,
        threshold: 0.03,
        consecutiveFrames: 2,
        minFrames: 2,
      })
    ).toBe(true);

    expect(
      shouldTriggerBargeIn({
        phase: 'ai-speaking',
        rms: 0.1,
        threshold: 0.15,
        consecutiveFrames: 4,
        minFrames: 2,
      })
    ).toBe(false);
  });

  it('rejects NaN or negative rms values', () => {
    expect(
      shouldTriggerBargeIn({
        phase: 'ai-speaking',
        rms: NaN,
        consecutiveFrames: 5,
      })
    ).toBe(false);

    expect(
      shouldTriggerBargeIn({
        phase: 'ai-speaking',
        rms: -0.2,
        consecutiveFrames: 5,
      })
    ).toBe(false);
  });
});
