import { describe, it, expect } from 'vitest';
import {
  compileScenarioDeterministic,
  parseCompiledScenarioJson,
} from '@/lib/scenario-compiler';

const SAMPLE_PLAYBOOK = `
Playbook: Handling Annual Subscription Renewal Objections
When a customer calls upset about an automatic renewal charge:
- Acknowledge their frustration before explaining the renewal policy.
- Check whether the renewal happened within the last 14 days.
- Offer either a prorated credit or a downgrade to the monthly plan.
Customer: "I just saw a charge on my statement and nobody warned me it was renewing!"
`;

describe('compileScenarioDeterministic', () => {
  it('compiles a structured draft offline with 3 criteria summing to 100, realistic opening line, and hidden hints', () => {
    const draft = compileScenarioDeterministic(SAMPLE_PLAYBOOK, {
      vertical: 'SaaS Support',
      modality: 'VOICE',
      difficulty: 'hard',
    });

    expect(draft.name.length).toBeGreaterThan(3);
    expect(draft.description.length).toBeGreaterThan(10);
    expect(draft.difficulty).toBe('hard');
    expect(draft.type).toBe('VOICE');
    expect(draft.learningObjective.length).toBeGreaterThan(10);
    expect(draft.openingLine.length).toBeGreaterThan(10);
    expect(draft.script.persona.length).toBeGreaterThan(10);
    expect(draft.script.objective.length).toBeGreaterThan(10);
    expect(draft.script.hints.length).toBeGreaterThanOrEqual(2);
    expect(draft.criteria).toHaveLength(3);

    const totalWeight = draft.criteria.reduce((sum, c) => sum + c.weight, 0);
    expect(totalWeight).toBe(100);
  });

  it('never includes standalone "AI" tokens in compiled copy', () => {
    const draft = compileScenarioDeterministic(
      'AI playbook for AI agents handling AI billing questions about renewal.'
    );
    const serialized = JSON.stringify(draft);
    expect(serialized).not.toMatch(/\bAI\b/);
  });
});

describe('parseCompiledScenarioJson', () => {
  const fallback = compileScenarioDeterministic(SAMPLE_PLAYBOOK, {
    modality: 'CHAT',
    difficulty: 'medium',
  });

  it('parses fenced JSON, normalizes criteria weights to 100, and strips standalone AI tokens', () => {
    const raw = [
      '```json',
      JSON.stringify({
        name: 'AI Billing Renewal Pushback',
        description: 'Practice de-escalating a surprise renewal charge with AI coaching.',
        difficulty: 'hard',
        type: 'PHONE',
        learningObjective: 'Calm the caller and present clear AI-free options.',
        openingLine: 'Why did you charge my card without telling me first?',
        script: {
          persona: 'A busy clinic manager who missed the renewal notice.',
          objective: 'Get a full refund or switch to monthly billing.',
          hints: ['Account renewed 5 days ago', 'Prefers monthly billing'],
        },
        criteria: [
          { name: 'Empathy', description: 'Validates frustration first', weight: 10 },
          { name: 'Policy Clarity', description: 'Explains the 14-day window clearly', weight: 10 },
          { name: 'Resolution', description: 'Confirms next step clearly', weight: 10 },
        ],
      }),
      '```',
    ].join('\n');

    const parsed = parseCompiledScenarioJson(raw, fallback);

    expect(parsed.difficulty).toBe('hard');
    expect(parsed.type).toBe('PHONE');
    expect(parsed.openingLine).toBe('Why did you charge my card without telling me first?');
    expect(parsed.criteria.reduce((sum, c) => sum + c.weight, 0)).toBe(100);
    expect(JSON.stringify(parsed)).not.toMatch(/\bAI\b/);
  });

  it('falls back cleanly on malformed JSON', () => {
    const parsed = parseCompiledScenarioJson('{not valid json at all', fallback);
    expect(parsed).toEqual(fallback);
    expect(parsed.criteria.reduce((sum, c) => sum + c.weight, 0)).toBe(100);
  });
});
