/**
 * Zero-Login 60-Second Interactive Sandbox Engine.
 *
 * Pure, Cloudflare Workers-safe module with 3 curated public-safe 3-turn
 * scenarios and deterministic scoring so the homepage challenge works reliably
 * with or without an upstream LLM key.
 *
 * Copy discipline: zero "AI" in any user-facing string.
 */

export const SANDBOX_MAX_TURNS = 3;
export const SANDBOX_MAX_MESSAGE_CHARS = 800;
export const SANDBOX_MAX_HISTORY_MESSAGES = 6;

export type SandboxScenarioId = 'angry-churn' | 'price-shock' | 'skeptical-client';

export interface SandboxMessage {
  role: 'customer' | 'user';
  content: string;
}

export interface SandboxCriterion {
  id: string;
  label: string;
  weight: number;
  description: string;
}

export interface PublicSandboxScenario {
  id: SandboxScenarioId;
  label: string;
  badge: string;
  customerName: string;
  customerRole: string;
  context: string;
  openingLine: string;
  criteria: SandboxCriterion[];
}

export interface SandboxCriterionScore {
  id: string;
  label: string;
  weight: number;
  score: number;
  feedback: string;
}

export interface SandboxScorecard {
  scenarioId: SandboxScenarioId;
  overallScore: number;
  criteriaScores: SandboxCriterionScore[];
  turningPointQuote: string;
  nextStepTip: string;
  shareText: string;
}

interface InternalSandboxScenario extends PublicSandboxScenario {
  systemPrompt: string;
  fallbackReplies: [string, string, string];
  criteriaSignals: [CriterionSignals, CriterionSignals, CriterionSignals];
}

interface CriterionSignals {
  positiveTerms: string[];
  negativeTerms: string[];
  rewardsQuestion: boolean;
  strongFeedback: string;
  midFeedback: string;
  weakFeedback: string;
  tip: string;
}

const SANDBOX_SCENARIOS: Record<SandboxScenarioId, InternalSandboxScenario> = {
  'angry-churn': {
    id: 'angry-churn',
    label: 'Angry Churn Save',
    badge: 'Retention',
    customerName: 'Marcus Vance',
    customerRole: 'Operations Director · 14-month account',
    context: 'Two missed SLAs in three weeks. He called to cancel before renewal.',
    openingLine:
      'Save the apology script. Two outages in three weeks cost my team half a day. Just send me the cancellation form and let us end this cleanly.',
    criteria: [
      {
        id: 'de-escalation',
        label: 'De-escalation & Empathy',
        weight: 35,
        description: 'Acknowledge the real operational hit without getting defensive.',
      },
      {
        id: 'ownership',
        label: 'Direct Ownership',
        weight: 35,
        description: 'Own the miss plainly and name a concrete fix or timeline.',
      },
      {
        id: 'next-step',
        label: 'Clear Path Forward',
        weight: 30,
        description: 'Offer a verifiable next step instead of begging him to stay.',
      },
    ],
    systemPrompt:
      'You are Marcus Vance, an Operations Director on a 14-month contract who suffered two service outages in three weeks. Stay realistic, sharp, and impatient—soften slightly only if the rep takes direct ownership and proposes a concrete, verifiable fix. Reply in 1–3 natural sentences. Never break character.',
    fallbackReplies: [
      'My dispatch team missed four client pickups yesterday while your status page still showed green. What exactly is going to be different tomorrow morning?',
      'I have heard "we are escalating this" twice already this month. If I give you until Friday, what proof am I going to see in writing?',
      'Fine. Put that commitment in an email today with the incident log and your direct line. If Friday slips, we are done.',
    ],
    criteriaSignals: [
      {
        positiveTerms: [
          'understand',
          'frustrat',
          'unacceptable',
          'impact',
          'cost',
          'hear you',
          'fair',
          'right to be',
          'half a day',
          'outage',
        ],
        negativeTerms: ['calm down', 'our policy', 'nothing we can do', 'not my fault', 'actually'],
        rewardsQuestion: true,
        strongFeedback: 'Validated the business hit directly without sounding scripted.',
        midFeedback: 'Acknowledged the frustration, though naming the exact operational cost lands stronger.',
        weakFeedback: 'Skipped validating the operational impact—defensiveness pushes a churning buyer to hang up.',
        tip: 'Open by naming the exact operational cost they suffered before explaining any fix.',
      },
      {
        positiveTerms: [
          'on us',
          'own',
          'personally',
          'credit',
          'audit',
          'engineer',
          'fix',
          'today',
          'by ',
          'report',
          'root cause',
          'accountable',
        ],
        negativeTerms: ['maybe', 'try to', 'policy', 'standard', 'nothing'],
        rewardsQuestion: false,
        strongFeedback: 'Took clear accountability with a specific action and timeline.',
        midFeedback: 'Showed willingness to help, but a named owner and exact timestamp build real trust.',
        weakFeedback: 'Lacked concrete ownership—vague reassurances sound like another stall.',
        tip: 'Commit to one named action, one owner, and one clock deadline (e.g., "by 3 PM today").',
      },
      {
        positiveTerms: [
          'friday',
          'check-in',
          'call',
          'email',
          'writing',
          '15-minute',
          'send',
          'if not',
          'cancel',
          'follow up',
          'review',
          'next step',
        ],
        negativeTerms: ['fine', 'ok', 'whatever'],
        rewardsQuestion: true,
        strongFeedback: 'Set a verifiable checkpoint that puts control back in the buyer’s hands.',
        midFeedback: 'Suggested a follow-up; adding a clear exit guarantee removes the remaining friction.',
        weakFeedback: 'No concrete next step was locked in to earn back the renewal.',
        tip: 'Close with a short, verifiable checkpoint and put the cancellation option cleanly on the table if you miss.',
      },
    ],
  },

  'price-shock': {
    id: 'price-shock',
    label: 'Price Shock Objection',
    badge: 'Sales',
    customerName: 'Elena Brooks',
    customerRole: 'VP of Sales · 40-seat evaluation',
    context: 'She likes the demo, but her CFO pushed back on the annual quote.',
    openingLine:
      'I like what I saw, honestly, but your quote is nearly double what our current vendor charges. My CFO is going to laugh me out of the room if I bring this in.',
    criteria: [
      {
        id: 'discovery',
        label: 'Status-Quo Discovery',
        weight: 35,
        description: 'Uncover what the cheaper vendor is quietly costing her team.',
      },
      {
        id: 'value-framing',
        label: 'Value Over Discounting',
        weight: 35,
        description: 'Anchor the price to measurable outcomes instead of cutting price fast.',
      },
      {
        id: 'cfo-alignment',
        label: 'CFO-Ready Next Step',
        weight: 30,
        description: 'Equip her with a business case or phased rollout finance can approve.',
      },
    ],
    systemPrompt:
      'You are Elena Brooks, VP of Sales evaluating a 40-seat rollout. You like the product but your CFO is pushing back because the annual quote is nearly double your current vendor. Push back realistically on budget and ask what you can actually show finance. Reply in 1–3 natural sentences. Never break character.',
    fallbackReplies: [
      'Fair question—our current tool is cheap, sure, but half the reps stopped using it after month two and ramp time is still stuck at 90 days.',
      'My CFO only looks at payback inside two quarters. If I walk in with soft benefits, it is an instant no.',
      'A tight pilot with hard numbers I can hand finance actually gives me a shot. Send me the one-page breakdown and let us review Thursday.',
    ],
    criteriaSignals: [
      {
        positiveTerms: [
          'cost',
          'current',
          'vendor',
          'lost',
          'ramp',
          'quota',
          'what',
          'how much',
          'why',
          'gap',
          'compare',
        ],
        negativeTerms: ['cheapest', 'everyone pays', 'non-negotiable'],
        rewardsQuestion: true,
        strongFeedback: 'Dug into the real cost of staying with the current vendor before defending price.',
        midFeedback: 'Touched on the gap, though a sharper question on lost deals or ramp time strengthens leverage.',
        weakFeedback: 'Jumped straight into defending price without uncovering what the cheap tool is costing her.',
        tip: 'Ask one crisp question about what the current vendor is costing in ramp time or missed deals before talking numbers.',
      },
      {
        positiveTerms: [
          'roi',
          'payback',
          'outcome',
          'revenue',
          'deal',
          'save',
          'return',
          'value',
          'result',
          'margin',
          'win rate',
          '60 day',
          'quarter',
        ],
        negativeTerms: ['50% off', 'slash the price', 'huge discount', 'whatever you want'],
        rewardsQuestion: false,
        strongFeedback: 'Anchored the quote to concrete revenue and payback instead of caving on price.',
        midFeedback: 'Defended value reasonably; tying it to a specific payback window makes it CFO-proof.',
        weakFeedback: 'Did not connect the price difference to measurable business return.',
        tip: 'Translate the price delta into one simple payback metric (e.g., one saved deal covers the entire year).',
      },
      {
        positiveTerms: [
          'cfo',
          'finance',
          'pilot',
          'phase',
          '15-seat',
          '30 day',
          'one-page',
          'business case',
          'proof',
          'proposal',
          'review',
          'walk through',
        ],
        negativeTerms: ['just sign', 'take it or leave it'],
        rewardsQuestion: true,
        strongFeedback: 'Armed her with a finance-ready path (business case or phased pilot).',
        midFeedback: 'Proposed a next step; co-building a one-page CFO sheet makes saying yes much easier.',
        weakFeedback: 'Left her alone to sell the price jump internally to her CFO.',
        tip: 'Offer to co-build a one-page CFO payback sheet or a 30-day pilot with clear exit criteria.',
      },
    ],
  },

  'skeptical-client': {
    id: 'skeptical-client',
    label: 'Skeptical New Client',
    badge: 'Practitioner',
    customerName: 'Dana Ortiz',
    customerRole: 'First-time coaching client',
    context: 'Burned by two past programs. Unsure if this work is worth her time.',
    openingLine:
      'I am going to be blunt with you—I have paid for two coaches before and got a binder of clichés. Why is sitting here with you going to be any different?',
    criteria: [
      {
        id: 'empathy-grounding',
        label: 'Grounded Empathy',
        weight: 35,
        description: 'Validate her skepticism calmly without hype or big promises.',
      },
      {
        id: 'curiosity',
        label: 'Real Curiosity',
        weight: 35,
        description: 'Ask what actually fell flat before or what shift she wants now.',
      },
      {
        id: 'clear-contract',
        label: 'Honest First-Session Contract',
        weight: 30,
        description: 'Set a clear, concrete expectation for how the work actually runs.',
      },
    ],
    systemPrompt:
      'You are Dana Ortiz, a smart, guarded prospective client who paid for two previous coaches and felt sold generic clichés. You respect directness, grounded questions, and honest boundaries—and you recoil at hype or slick sales talk. Reply in 1–3 natural sentences. Never break character.',
    fallbackReplies: [
      'Honestly, both of them talked at me for an hour and handed me worksheets I never opened. I do not need another pep talk—I need to stop freezing when my board pushes back.',
      'That actually sounds different. What does the first session look like if we are not doing worksheets?',
      'Okay, I can respect that. Let us book the first session and test it against a real board conversation next week.',
    ],
    criteriaSignals: [
      {
        positiveTerms: [
          'fair',
          'skeptic',
          'blunt',
          'appreciate',
          'understand',
          'burned',
          'cliché',
          'honest',
          'no hype',
          'right to ask',
          'makes sense',
        ],
        negativeTerms: ['guarantee', 'life-changing', 'magic', 'trust me', 'best in the world'],
        rewardsQuestion: false,
        strongFeedback: 'Met her skepticism with calm honesty instead of defensive sales hype.',
        midFeedback: 'Stayed grounded, though directly validating why past binders felt hollow builds faster rapport.',
        weakFeedback: 'Sounded either dismissive or overly promotional—guarded clients pull back from hype.',
        tip: 'Validate her skepticism outright ("You are right to be skeptical after two binders of clichés") before explaining your approach.',
      },
      {
        positiveTerms: [
          'what',
          'where',
          'tell me',
          'happened',
          'failed',
          'change',
          'different',
          'goal',
          'matter',
          'stuck',
          'situation',
        ],
        negativeTerms: ['everyone needs', 'my method works for all'],
        rewardsQuestion: true,
        strongFeedback: 'Asked a grounded, specific question that turned the spotlight onto her real situation.',
        midFeedback: 'Showed curiosity; asking specifically what broke down in past sessions unlocks the real need.',
        weakFeedback: 'Talked about yourself before asking what she actually wants to be different.',
        tip: 'Ask one focused question about the exact real-world moment she wants to handle differently.',
      },
      {
        positiveTerms: [
          'first session',
          'practice',
          'real',
          'concrete',
          'one',
          'together',
          'decide',
          'no binder',
          'test',
          'start with',
          'walk out',
          'fit',
        ],
        negativeTerms: ['lock in', '12-month', 'non-refundable'],
        rewardsQuestion: true,
        strongFeedback: 'Set a clear, low-pressure expectation for what the first session will actually produce.',
        midFeedback: 'Outlined the work clearly; naming one concrete takeaway from session one seals trust.',
        weakFeedback: 'Left how you actually work too vague for a skeptical buyer to picture.',
        tip: 'Describe one concrete thing you will do in the first 30 minutes and let her judge the fit after.',
      },
    ],
  },
};

const SCENARIO_ORDER: SandboxScenarioId[] = ['angry-churn', 'price-shock', 'skeptical-client'];

export function isSandboxScenarioId(id: unknown): id is SandboxScenarioId {
  return typeof id === 'string' && id in SANDBOX_SCENARIOS;
}

/**
 * Returns public-safe scenario metadata for the UI.
 * Never exposes internal prompt instructions or fallback scripts.
 */
export function getPublicSandboxScenarios(): PublicSandboxScenario[] {
  return SCENARIO_ORDER.map((id) => {
    const s = SANDBOX_SCENARIOS[id];
    return {
      id: s.id,
      label: s.label,
      badge: s.badge,
      customerName: s.customerName,
      customerRole: s.customerRole,
      context: s.context,
      openingLine: s.openingLine,
      criteria: s.criteria.map((c) => ({ ...c })),
    };
  });
}

/** Server-only helper returning full scenario config including system prompt. */
export function getSandboxScenarioInternal(id: SandboxScenarioId): InternalSandboxScenario {
  return SANDBOX_SCENARIOS[id];
}

/**
 * Deterministic, realistic customer reply for a given turn index (0, 1, or 2).
 * Used when GROQ_API_KEY is absent, in tests, or if the upstream model errors.
 */
export function getDeterministicSandboxReply(
  scenarioId: SandboxScenarioId,
  turnIndex: number,
  userMessage: string
): string {
  const scenario = SANDBOX_SCENARIOS[scenarioId];
  const clampedIndex = Math.max(0, Math.min(scenario.fallbackReplies.length - 1, turnIndex));
  const baseReply = scenario.fallbackReplies[clampedIndex];

  const trimmed = userMessage.trim();
  if (trimmed.length < 18 && clampedIndex === 0) {
    return `That is not much to go on. ${baseReply}`;
  }
  return baseReply;
}

function clampScore(value: number): number {
  const clamped = Math.max(0, Math.min(10, value));
  return Math.round(clamped * 10) / 10;
}

function scoreCriterion(
  userMessages: string[],
  signals: CriterionSignals
): { score: number; feedback: string } {
  if (userMessages.length === 0) {
    return { score: 0, feedback: signals.weakFeedback };
  }

  const combined = userMessages.join(' ').toLowerCase();
  const totalWords = combined.split(/\s+/).filter(Boolean).length;
  const avgWords = totalWords / userMessages.length;

  let positiveHits = 0;
  for (const term of signals.positiveTerms) {
    if (combined.includes(term)) positiveHits += 1;
  }

  let negativeHits = 0;
  for (const term of signals.negativeTerms) {
    if (combined.includes(term)) negativeHits += 1;
  }

  const askedQuestion = userMessages.some((m) => m.includes('?'));

  // Base score reflects substance vs one-word brush-offs
  let raw = avgWords >= 22 ? 4.8 : avgWords >= 12 ? 3.8 : avgWords >= 6 ? 2.6 : 1.5;

  // Reward relevant positive signals (diminishing returns so 3-4 hits reach strong scores)
  raw += Math.min(4.0, positiveHits * 1.15);

  // Reward curiosity/questions where the criterion calls for it
  if (signals.rewardsQuestion && askedQuestion) {
    raw += 0.9;
  }

  // Penalize defensive/dismissive language
  raw -= negativeHits * 1.8;

  // Slight cap if user gave only 1 very short turn
  if (totalWords < 12) {
    raw = Math.min(raw, 3.2);
  }

  const score = clampScore(raw);
  const feedback =
    score >= 7.5
      ? signals.strongFeedback
      : score >= 5.0
        ? signals.midFeedback
        : signals.weakFeedback;

  return { score, feedback };
}

function pickTurningPointQuote(userMessages: string[]): string {
  if (userMessages.length === 0) {
    return 'No response recorded yet.';
  }
  // Pick the most substantive user turn (preferring one with a question or concrete detail)
  let best = userMessages[0];
  let bestWeight = -1;
  for (const msg of userMessages) {
    const clean = msg.trim().replace(/\s+/g, ' ');
    const weight = Math.min(clean.length, 160) + (clean.includes('?') ? 25 : 0);
    if (weight > bestWeight) {
      bestWeight = weight;
      best = clean;
    }
  }
  const normalized = best.trim().replace(/\s+/g, ' ');
  return normalized.length > 140 ? `${normalized.slice(0, 137)}...` : normalized;
}

/**
 * Deterministic, honest /10 scorecard for a completed sandbox transcript.
 */
export function scoreSandboxTranscript(
  scenarioId: SandboxScenarioId,
  transcript: SandboxMessage[]
): SandboxScorecard {
  const scenario = SANDBOX_SCENARIOS[scenarioId];
  const userMessages = transcript
    .filter((m) => m.role === 'user' && m.content.trim().length > 0)
    .map((m) => m.content.trim());

  const criteriaScores: SandboxCriterionScore[] = scenario.criteria.map((criterion, idx) => {
    const { score, feedback } = scoreCriterion(userMessages, scenario.criteriaSignals[idx]);
    return {
      id: criterion.id,
      label: criterion.label,
      weight: criterion.weight,
      score,
      feedback,
    };
  });

  const weightedSum = criteriaScores.reduce((acc, c) => acc + c.score * (c.weight / 100), 0);
  const overallScore = clampScore(weightedSum);

  // Target the next-step tip at the lowest-scoring criterion
  let lowestIdx = 0;
  for (let i = 1; i < criteriaScores.length; i++) {
    if (criteriaScores[i].score < criteriaScores[lowestIdx].score) {
      lowestIdx = i;
    }
  }

  const turningPointQuote = pickTurningPointQuote(userMessages);
  const nextStepTip = scenario.criteriaSignals[lowestIdx].tip;
  const shareText = `I scored ${overallScore.toFixed(1)}/10 on XPElevator's Tough Customer Challenge (${scenario.label}). Think you can beat it? https://xpelevator.com/#sandbox`;

  return {
    scenarioId,
    overallScore,
    criteriaScores,
    turningPointQuote,
    nextStepTip,
    shareText,
  };
}
