/**
 * Pure, Workers-safe deterministic Game Tape analyzer.
 *
 * Extracts an emotional tension arc, speaking-balance metrics, filler-word
 * counts, and up to two highest-leverage turning points from a rehearsal
 * transcript so trainees can rewind and retry specific moments.
 */

export interface GameTapeMessage {
  id?: string;
  role: string;
  content: string;
  timestamp?: string | Date;
}

export type TensionState = 'calm' | 'elevated' | 'spike' | 'resolved';

export interface TensionPoint {
  turnIndex: number;
  role: string;
  state: TensionState;
}

export interface TurningPoint {
  turnNumber: number;
  forkTurn: number;
  quote: string;
  note: string;
  strongerPhrasing: string;
}

export interface GameTapeAnalysis {
  tensionArc: TensionPoint[];
  talkToListenRatio: number;
  longestMonologueWords: number;
  fillerWordCount: number;
  turningPoints: TurningPoint[];
}

const FILLER_REGEX = /\b(?:you\s+know|um|uh|like|basically|actually|sorry)\b/gi;

const SPIKE_KEYWORDS =
  /\b(?:unacceptable|cancel|lawyer|sue|furious|ridiculous|manager|supervisor|scam|terrible|worst|outrageous|angry|escalate|fed up|refund now)\b/i;

const RESOLVED_KEYWORDS =
  /\b(?:thank you|thanks|appreciate|makes sense|sounds good|resolved|fixed|that works|happy with|glad|helpful|sorted|understood)\b/i;

const ELEVATED_KEYWORDS =
  /\b(?:frustrated|upset|problem|issue|waiting|still|delayed|broken|wrong|confused|concern|unfortunately|policy|can't|cannot)\b/i;

const DEFENSIVE_PHRASES =
  /\b(?:policy|can't|cannot|not my|calm down|you should|unfortunately|nothing i can do|as i said)\b/i;

function isTraineeRole(role: string): boolean {
  const normalized = role.trim().toUpperCase();
  return normalized === 'AGENT' || normalized === 'USER' || normalized === 'TRAINEE';
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function countFillers(text: string): number {
  const matches = text.match(FILLER_REGEX);
  return matches ? matches.length : 0;
}

function hasAllCapsEmphasis(text: string): boolean {
  const tokens = text.split(/\s+/);
  return tokens.some((token) => {
    const lettersOnly = token.replace(/[^A-Za-z]/g, '');
    return lettersOnly.length >= 4 && lettersOnly === lettersOnly.toUpperCase();
  });
}

function classifyTension(content: string): TensionState {
  const text = content.trim();
  if (!text) return 'calm';

  const exclamations = (text.match(/!/g) ?? []).length;
  if (SPIKE_KEYWORDS.test(text) || exclamations >= 2 || hasAllCapsEmphasis(text)) {
    return 'spike';
  }

  if (RESOLVED_KEYWORDS.test(text) && !ELEVATED_KEYWORDS.test(text)) {
    return 'resolved';
  }

  if (ELEVATED_KEYWORDS.test(text) || (text.includes('?') && text.length > 70)) {
    return 'elevated';
  }

  return 'calm';
}

function truncateQuote(content: string, maxLength = 140): string {
  const cleaned = content.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength - 1).trimEnd()}…`;
}

function buildCoachingGuidance(
  content: string,
  wordCount: number,
  fillers: number,
  nearHighTension: boolean
): { note: string; strongerPhrasing: string } {
  if (DEFENSIVE_PHRASES.test(content)) {
    return {
      note: 'Leading with policy limits or pushback can raise tension before the other person feels heard.',
      strongerPhrasing:
        'I hear how frustrating this has been. Let me look at what we can do right now to make this right for you.',
    };
  }

  if (fillers >= 2) {
    return {
      note: `Used ${fillers} filler words here, which can soften confidence during a pivotal moment.`,
      strongerPhrasing:
        'Here is the exact next step I am taking for you right now, and when you will see it confirmed.',
    };
  }

  if (wordCount > 45) {
    return {
      note: `This reply ran ${wordCount} words. Shorter turns make it easier for the other person to absorb your point.`,
      strongerPhrasing:
        'Let me summarize the fastest option first, and then tell me which part matters most to you.',
    };
  }

  if (nearHighTension) {
    return {
      note: 'This turn landed right beside a tension spike—an opportunity to validate first and anchor one clear action.',
      strongerPhrasing:
        'You are right to expect better here. Let us focus on fixing the immediate issue first, step by step.',
    };
  }

  return {
    note: 'A solid checkpoint to test a sharper opening question or clearer next-step commitment.',
    strongerPhrasing:
      'To make sure I solve the right thing first, could you walk me through what outcome would feel fair today?',
  };
}

export function analyzeGameTape(messages: GameTapeMessage[]): GameTapeAnalysis {
  if (!Array.isArray(messages) || messages.length === 0) {
    return {
      tensionArc: [],
      talkToListenRatio: 0,
      longestMonologueWords: 0,
      fillerWordCount: 0,
      turningPoints: [],
    };
  }

  const tensionArc: TensionPoint[] = messages.map((msg, index) => ({
    turnIndex: index,
    role: msg.role,
    state: classifyTension(msg.content ?? ''),
  }));

  let totalWords = 0;
  let traineeWords = 0;
  let longestMonologueWords = 0;
  let fillerWordCount = 0;

  interface Candidate {
    index: number;
    score: number;
    wordCount: number;
    fillers: number;
    nearHighTension: boolean;
    content: string;
  }

  const candidates: Candidate[] = [];

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    const content = msg.content ?? '';
    const words = countWords(content);
    totalWords += words;

    if (!isTraineeRole(msg.role)) continue;

    traineeWords += words;
    if (words > longestMonologueWords) {
      longestMonologueWords = words;
    }

    const fillers = countFillers(content);
    fillerWordCount += fillers;

    const prevState = i > 0 ? tensionArc[i - 1].state : 'calm';
    const nextState = i + 1 < tensionArc.length ? tensionArc[i + 1].state : 'calm';
    const nearHighTension =
      prevState === 'spike' ||
      nextState === 'spike' ||
      prevState === 'elevated' ||
      nextState === 'elevated';

    let score = 1;
    if (prevState === 'spike' || nextState === 'spike') score += 4;
    else if (prevState === 'elevated' || nextState === 'elevated') score += 2;
    if (DEFENSIVE_PHRASES.test(content)) score += 3;
    if (fillers >= 2) score += 2;
    if (words > 45) score += 2;

    candidates.push({
      index: i,
      score,
      wordCount: words,
      fillers,
      nearHighTension,
      content,
    });
  }

  const talkToListenRatio =
    totalWords > 0 ? Math.round((traineeWords / totalWords) * 100) : 0;

  const topTwo = [...candidates]
    .sort((a, b) => b.score - a.score || b.wordCount - a.wordCount || a.index - b.index)
    .slice(0, 2)
    .sort((a, b) => a.index - b.index);

  const turningPoints: TurningPoint[] = topTwo.map((c) => {
    const { note, strongerPhrasing } = buildCoachingGuidance(
      c.content,
      c.wordCount,
      c.fillers,
      c.nearHighTension
    );
    return {
      turnNumber: c.index + 1,
      // Fork right before this trainee turn (at least 1) so the trainee can retry their reply
      forkTurn: Math.max(1, c.index),
      quote: truncateQuote(c.content),
      note,
      strongerPhrasing,
    };
  });

  return {
    tensionArc,
    talkToListenRatio,
    longestMonologueWords,
    fillerWordCount,
    turningPoints,
  };
}
