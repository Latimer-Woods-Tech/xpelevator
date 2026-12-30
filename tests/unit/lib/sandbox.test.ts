import { describe, it, expect } from 'vitest';
import {
  SANDBOX_MAX_TURNS,
  getPublicSandboxScenarios,
  getDeterministicSandboxReply,
  scoreSandboxTranscript,
  isSandboxScenarioId,
  type SandboxMessage,
} from '@/lib/sandbox';

describe('sandbox engine', () => {
  it('exposes exactly 3 curated public-safe scenarios with criteria totaling 100%', () => {
    const scenarios = getPublicSandboxScenarios();
    expect(scenarios).toHaveLength(3);

    const ids = scenarios.map((s) => s.id);
    expect(ids).toEqual(['angry-churn', 'price-shock', 'skeptical-client']);

    for (const s of scenarios) {
      expect(isSandboxScenarioId(s.id)).toBe(true);
      expect(s.label.length).toBeGreaterThan(0);
      expect(s.customerName.length).toBeGreaterThan(0);
      expect(s.customerRole.length).toBeGreaterThan(0);
      expect(s.openingLine.length).toBeGreaterThan(10);
      expect(s.criteria).toHaveLength(3);

      const weightSum = s.criteria.reduce((sum, c) => sum + c.weight, 0);
      expect(weightSum).toBe(100);

      // Must never expose internal prompt instructions on the public shape
      expect('systemPrompt' in s).toBe(false);
      expect('fallbackReplies' in s).toBe(false);
    }

    expect(SANDBOX_MAX_TURNS).toBe(3);
  });

  it('produces deterministic fallback replies for all 3 turns of each scenario', () => {
    const scenarios = getPublicSandboxScenarios();
    for (const s of scenarios) {
      for (let turn = 0; turn < SANDBOX_MAX_TURNS; turn++) {
        const reply = getDeterministicSandboxReply(s.id, turn, 'I hear you. Can we walk through what happened?');
        expect(typeof reply).toBe('string');
        expect(reply.trim().length).toBeGreaterThan(15);
      }
    }
  });

  it('scores transcripts deterministically within 0–10 bounds with turning-point quote and share text', () => {
    const strongTranscript: SandboxMessage[] = [
      { role: 'customer', content: 'Save the apology script. Just send me the cancellation form.' },
      {
        role: 'user',
        content:
          'I completely understand why you are frustrated—losing half a day twice in three weeks is unacceptable. Before I send anything, what impact did yesterday hit hardest?',
      },
      { role: 'customer', content: 'My dispatch team missed four client pickups.' },
      {
        role: 'user',
        content:
          'That is on us. I will personally assign our senior engineer to audit your alerts by 3 PM today and credit this month.',
      },
      { role: 'customer', content: 'I have heard promises before.' },
      {
        role: 'user',
        content:
          'Fair. Let us put a 15-minute check-in on Friday at 10 AM with the incident log in writing—if it is not rock solid, I will process the cancellation myself.',
      },
    ];

    const weakTranscript: SandboxMessage[] = [
      { role: 'customer', content: 'Save the apology script. Just send me the cancellation form.' },
      { role: 'user', content: 'Calm down, that is our policy.' },
      { role: 'customer', content: 'Unbelievable.' },
      { role: 'user', content: 'Ok.' },
      { role: 'customer', content: 'Send the form.' },
      { role: 'user', content: 'Fine.' },
    ];

    const strong = scoreSandboxTranscript('angry-churn', strongTranscript);
    const weak = scoreSandboxTranscript('angry-churn', weakTranscript);

    // Deterministic
    expect(scoreSandboxTranscript('angry-churn', strongTranscript)).toEqual(strong);

    // Bounds 0–10
    expect(strong.overallScore).toBeGreaterThanOrEqual(0);
    expect(strong.overallScore).toBeLessThanOrEqual(10);
    expect(weak.overallScore).toBeGreaterThanOrEqual(0);
    expect(weak.overallScore).toBeLessThanOrEqual(10);

    // Strong response must clearly outscore a dismissive response
    expect(strong.overallScore).toBeGreaterThan(weak.overallScore + 2);

    // Criteria scores bounded 0–10
    expect(strong.criteriaScores).toHaveLength(3);
    for (const c of strong.criteriaScores) {
      expect(c.score).toBeGreaterThanOrEqual(0);
      expect(c.score).toBeLessThanOrEqual(10);
      expect(c.feedback.length).toBeGreaterThan(0);
    }

    // Turning point quote & next step tip & share text
    expect(strong.turningPointQuote.length).toBeGreaterThan(10);
    expect(strong.nextStepTip.length).toBeGreaterThan(10);
    expect(strong.shareText).toContain('/10');
    expect(strong.shareText).toContain('XPElevator');
  });

  it('contains zero "AI" in any user-facing scenario copy, replies, or scorecard text', () => {
    const aiPattern = /\bAI\b/i;
    const scenarios = getPublicSandboxScenarios();

    for (const s of scenarios) {
      expect(s.label).not.toMatch(aiPattern);
      expect(s.badge).not.toMatch(aiPattern);
      expect(s.customerName).not.toMatch(aiPattern);
      expect(s.customerRole).not.toMatch(aiPattern);
      expect(s.context).not.toMatch(aiPattern);
      expect(s.openingLine).not.toMatch(aiPattern);

      for (const c of s.criteria) {
        expect(c.label).not.toMatch(aiPattern);
        expect(c.description).not.toMatch(aiPattern);
      }

      for (let turn = 0; turn < SANDBOX_MAX_TURNS; turn++) {
        const reply = getDeterministicSandboxReply(s.id, turn, 'Let us talk through the details.');
        expect(reply).not.toMatch(aiPattern);
      }

      const scorecard = scoreSandboxTranscript(s.id, [
        { role: 'customer', content: s.openingLine },
        { role: 'user', content: 'I hear your concern—can you tell me what matters most right now?' },
      ]);
      expect(scorecard.nextStepTip).not.toMatch(aiPattern);
      expect(scorecard.shareText).not.toMatch(aiPattern);
      for (const cs of scorecard.criteriaScores) {
        expect(cs.label).not.toMatch(aiPattern);
        expect(cs.feedback).not.toMatch(aiPattern);
      }
    }
  });
});
