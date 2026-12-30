import { describe, it, expect } from 'vitest';
import { analyzeGameTape, type GameTapeMessage } from '@/lib/game-tape';

describe('analyzeGameTape', () => {
  it('handles an empty transcript safely without throwing', () => {
    const result = analyzeGameTape([]);
    expect(result.tensionArc).toEqual([]);
    expect(result.talkToListenRatio).toBe(0);
    expect(result.longestMonologueWords).toBe(0);
    expect(result.fillerWordCount).toBe(0);
    expect(result.turningPoints).toEqual([]);
  });

  it('classifies tension arc states (calm, elevated, spike, resolved)', () => {
    const messages: GameTapeMessage[] = [
      { id: '1', role: 'CUSTOMER', content: 'Hi, I have a quick question about my bill.' },
      { id: '2', role: 'AGENT', content: 'Happy to help, let me look into that for you.' },
      { id: '3', role: 'CUSTOMER', content: 'I am frustrated because I have been waiting and it is still wrong.' },
      { id: '4', role: 'CUSTOMER', content: 'This is UNACCEPTABLE! Cancel my account and get your manager!!' },
      { id: '5', role: 'AGENT', content: 'I hear you. Let me credit that charge right now.' },
      { id: '6', role: 'CUSTOMER', content: 'Thank you, I appreciate that. Sounds good, that works for me.' },
    ];

    const result = analyzeGameTape(messages);
    expect(result.tensionArc.map((t) => t.state)).toEqual([
      'calm',
      'calm',
      'elevated',
      'spike',
      'calm',
      'resolved',
    ]);
  });

  it('computes talk-to-listen ratio, longest monologue, and filler word count for trainee turns', () => {
    const messages: GameTapeMessage[] = [
      { role: 'CUSTOMER', content: 'one two three four five six seven eight nine ten' }, // 10 words
      { role: 'AGENT', content: 'Um, like, basically sorry you know actually uh now' }, // 9 words, 7 fillers
      { role: 'AGENT', content: 'one' }, // 1 word
    ];
    // Trainee words = 10, total words = 20 -> 50%
    const result = analyzeGameTape(messages);
    expect(result.talkToListenRatio).toBe(50);
    expect(result.longestMonologueWords).toBe(9);
    expect(result.fillerWordCount).toBe(7);
  });

  it('returns up to 2 turning points and is never empty when at least 1 trainee message exists', () => {
    const singleTrainee: GameTapeMessage[] = [
      { role: 'CUSTOMER', content: 'Hello there.' },
      { role: 'USER', content: 'Hi, how can I help?' },
    ];
    const singleResult = analyzeGameTape(singleTrainee);
    expect(singleResult.turningPoints.length).toBe(1);
    expect(singleResult.turningPoints[0].forkTurn).toBeGreaterThanOrEqual(1);
    expect(singleResult.turningPoints[0].forkTurn).toBeLessThanOrEqual(singleTrainee.length);

    const multiTurn: GameTapeMessage[] = [
      { role: 'CUSTOMER', content: 'This is ridiculous! You overcharged me!!' },
      { role: 'AGENT', content: 'Unfortunately our policy says I cannot refund this. Calm down please.' },
      { role: 'CUSTOMER', content: 'I am furious, I want to cancel right now!' },
      { role: 'AGENT', content: 'Um, like, basically you know I actually cannot do anything about that sorry.' },
      { role: 'CUSTOMER', content: 'Still waiting for a real answer.' },
      { role: 'AGENT', content: 'Let me check your account history and see what options we have.' },
    ];
    const multiResult = analyzeGameTape(multiTurn);
    expect(multiResult.turningPoints.length).toBe(2);
    for (const tp of multiResult.turningPoints) {
      expect(tp.forkTurn).toBeGreaterThanOrEqual(1);
      expect(tp.forkTurn).toBeLessThanOrEqual(multiTurn.length);
      expect(tp.quote.length).toBeGreaterThan(0);
      expect(tp.note.length).toBeGreaterThan(0);
      expect(tp.strongerPhrasing.length).toBeGreaterThan(0);
    }
  });

  it('contains zero "AI" references in any user-facing strings', () => {
    const messages: GameTapeMessage[] = [
      { role: 'CUSTOMER', content: 'This is unacceptable! I want a refund!!' },
      { role: 'AGENT', content: 'Unfortunately our policy says we cannot do that, sorry, um, basically.' },
      { role: 'CUSTOMER', content: 'Why is this still broken?' },
      { role: 'AGENT', content: 'word '.repeat(60).trim() },
    ];
    const result = analyzeGameTape(messages);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toMatch(/\bAI\b/);
  });
});
