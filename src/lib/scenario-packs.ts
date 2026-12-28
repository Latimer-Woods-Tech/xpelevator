/**
 * Starter scenario-library packs — the day-one sellable inventory an operator
 * needs (issue #16, Phase 4: "Starter scenario-library packs — operators need
 * sellable inventory on day one, per-vertical packs are their SKUs").
 *
 * The buyer we build for is the **operator** (training consultancies, agencies,
 * enablement / L&D shops). An operator who signs up with an empty workspace has
 * nothing to sell; these curated per-vertical packs give them ready-made
 * inventory to stand up training on day one. Each pack is a per-vertical SKU: a
 * role (job title) plus a spread of scenarios across difficulty and modality.
 *
 * This module is deliberately **pure data + pure helpers** — no DB, no Stripe,
 * no secrets, no network, no Node built-ins. It is Worker-safe (OpenNext) and
 * mirrors the shape of `src/lib/plans.ts`. It is the single source of truth
 * that the public catalog surface (`GET /api/scenario-packs`, the `/library`
 * page) reads, and — in a later slice — the admin "import this pack into my
 * org" action will materialise into `scenarios` + `job_titles` rows.
 *
 * ── Hidden-mechanic boundary (Phase 2 security rule, R-021) ──────────────────
 * A scenario's `script` carries the **hidden mechanics** — the customer's
 * persona, their concealed objective, and context hints — that trainees must
 * never see (it is the core product mechanic). The public catalog helper
 * {@link getPublicPackCatalog} therefore returns a scenario **summary only**
 * (name, difficulty, modality, a non-revealing one-liner) and NEVER the
 * `script`. The full pack (with `script`) stays server-side and only becomes an
 * org-scoped `scenarios` row on an authenticated admin import.
 */

/**
 * Practice modality a trainee runs. Mirrors the Prisma `SimulationType` enum
 * (`prisma/schema.prisma`) and the same union in `src/lib/plans.ts` — kept
 * local so this pure module never imports the generated Prisma client. A unit
 * test asserts every pack scenario uses one of exactly these three.
 */
export type SimulationType = 'PHONE' | 'CHAT' | 'VOICE';

/**
 * A scenario's difficulty tier. Mirrors `ScenarioScript['difficulty']`
 * (`src/types/index.ts`) so an imported pack scenario is a valid script.
 */
export type ScenarioDifficulty = 'easy' | 'medium' | 'hard';

/**
 * The hidden mechanics of a scenario — the persona the simulated customer
 * plays, their concealed objective, and optional context hints. Shape-compatible
 * with `ScenarioScript` (`src/types/index.ts`) so a pack scenario materialises
 * directly into a `scenarios.script`. NEVER exposed by the public catalog.
 */
export interface PackScenarioScript {
  /** Who the simulated customer is (personality, situation, mood cues). */
  customerPersona: string;
  /** The customer's hidden goal — what a successful trainee steers them toward. */
  customerObjective: string;
  /** How hard the customer is to handle. */
  difficulty: ScenarioDifficulty;
  /**
   * The customer's authored first words (`ScenarioScript.openingLine`) — the
   * opener is sent as-is with zero model calls. Every shipped pack scenario
   * carries one (`tests/unit/lib/scenario-opening-lines.test.ts`).
   */
  openingLine?: string;
  /** Optional context the customer knows but won't volunteer unprompted. */
  hints?: string[];
}

/** One scenario inside a pack. */
export interface PackScenario {
  /** Stable slug, unique within its pack (SKU sub-stem, import idempotency key). */
  key: string;
  /** Trainee-facing scenario name. */
  name: string;
  /**
   * Public, non-revealing one-line summary — safe to show a prospective
   * operator BEFORE purchase. Describes the *situation*, never the customer's
   * hidden objective or the hints.
   */
  summary: string;
  /** Default practice modality for this scenario. */
  type: SimulationType;
  /** Hidden mechanics — persona / objective / hints. Never in the public catalog. */
  script: PackScenarioScript;
}

/** A per-vertical starter pack — an operator's sellable SKU. */
export interface ScenarioPack {
  /** Stable id / SKU stem / URL slug. */
  id: string;
  /** The industry / vertical this pack trains for. */
  vertical: string;
  /** Operator-facing pack name. */
  name: string;
  /** Operator-facing pitch — what an operator can resell this pack as. */
  description: string;
  /** The role trained (materialises into a `job_titles` row on import). */
  jobTitle: { name: string; description: string };
  /** The scenarios in the pack (spread across difficulty + modality). */
  scenarios: PackScenario[];
}

/**
 * Bump when the pack set / scenario shape changes so callers (catalog cache,
 * import idempotency) can detect drift. A unit test pins the current value.
 *
 * History: 1 = initial starter library; 2 = every scenario gained an authored
 * `openingLine` (plan W2.8 · G804). Orgs that imported at 1 see the opt-in
 * upgrade; `scripts/backfill-opening-lines.ts` is the non-clobbering
 * alternative that only adds the line to unedited rows.
 */
export const PACK_CATALOG_VERSION = 2 as const;

/**
 * The starter library — a set of per-vertical packs, each a role plus four
 * scenarios spanning `easy → hard` and `CHAT / VOICE / PHONE`. Copy follows the
 * org rule — the word "AI" never appears (these strings reach operator + trainee
 * surfaces). Verticals are deliberately distinct, high-training-value SKUs.
 */
export const SCENARIO_PACKS: readonly ScenarioPack[] = [
  {
    id: 'saas-support-essentials',
    vertical: 'B2B SaaS support',
    name: 'SaaS Support Essentials',
    description:
      'A ready-to-sell pack for software support teams: billing disputes, a broken integration, an angry churn-risk account, and a routine how-to. Trains de-escalation, expectation-setting, and clean handoffs.',
    jobTitle: {
      name: 'SaaS Support Specialist',
      description:
        'Front-line support for a B2B software product — handles billing, technical, and account questions over chat and phone.',
    },
    scenarios: [
      {
        key: 'password-reset-howto',
        name: 'Locked out before a deadline',
        summary:
          'A customer cannot log in and has a report due within the hour. A calm, routine how-to under mild time pressure.',
        type: 'CHAT',
        script: {
          customerPersona:
            'Dana, a mid-level operations manager. Polite but visibly stressed — a board report is due in 50 minutes and she is locked out. Not technical; describes symptoms, not causes.',
          customerObjective:
            'Regain access to the account in time to export the report. Will feel reassured if given a clear time estimate and a fallback.',
          difficulty: 'easy',
          openingLine:
            "Hi, I can't get into my account and I have a board report due in less than an hour. Can you help me get back in quickly?",
          hints: [
            'She reset her password yesterday and may be typing the old one.',
            'She has admin rights but has never used the account-recovery flow.',
          ],
        },
      },
      {
        key: 'surprise-invoice',
        name: 'The invoice doubled this month',
        summary:
          "A customer opens firm and unhappy about an unexpected charge. Trains billing-dispute handling and expectation-setting.",
        type: 'CHAT',
        script: {
          customerPersona:
            'Marcus, a small-business owner. Direct, budget-conscious, and irritated: this month’s invoice is roughly double last month’s with no warning. Reasonable if the charge is explained clearly, sharp if stonewalled.',
          customerObjective:
            'Understand exactly why the bill rose and get it corrected or credited if it was an error. Success = a clear line-item explanation and a concrete next step.',
          difficulty: 'medium',
          openingLine:
            "Hi. My invoice this month is about double what it was last month, and nobody told me why.",
          hints: [
            'He added five seats mid-cycle, which triggered a proration he did not notice.',
            'He will threaten to cancel if he feels the charge is being defended before it is explained.',
          ],
        },
      },
      {
        key: 'broken-integration',
        name: 'The sync stopped overnight',
        summary:
          'A technical customer reports a data integration silently failing. Trains structured troubleshooting over a live voice channel.',
        type: 'VOICE',
        script: {
          customerPersona:
            'Priya, a technical operations lead. Precise and a little terse; she has already checked the obvious things and wants a peer, not a script. Respects competence, loses patience with canned steps.',
          customerObjective:
            'Get the integration syncing again, or a credible root-cause and ETA. Success = being treated as technical and given a real diagnostic path.',
          difficulty: 'hard',
          openingLine:
            "Hi, our data sync stopped running overnight and nothing changed on our end that I can see. I've already checked the obvious things, so I need someone who can actually dig in.",
          hints: [
            'An API token rotated on her side two days ago and was never updated in the integration.',
            'She will disengage if asked to "try turning it off and on again" before her setup is acknowledged.',
          ],
        },
      },
      {
        key: 'churn-risk-escalation',
        name: 'Cancel my account today',
        summary:
          'A long-time customer calls in ready to cancel after a bad week. Trains retention, ownership, and de-escalation on the phone.',
        type: 'PHONE',
        script: {
          customerPersona:
            'Ellen, a three-year customer and team lead. Frustrated and decided — opens by demanding to cancel. Under the anger is loyalty worn thin by a recent outage and a slow prior ticket.',
          customerObjective:
            'Feel heard and see that someone owns the problem. She will stay if given genuine acknowledgement plus one concrete commitment — not a discount thrown at her to end the call.',
          difficulty: 'hard',
          openingLine:
            "I want to cancel our account today. I've been with you three years, and after this week I'm done.",
          hints: [
            'A discount offered too early reads as dismissive and hardens her position.',
            'She references a support ticket that sat two days without a reply.',
          ],
        },
      },
    ],
  },
  {
    id: 'retail-frontline-care',
    vertical: 'Retail & hospitality frontline',
    name: 'Retail Frontline Care',
    description:
      'For operators training frontline retail and hospitality staff: a returns dispute, an upset guest, an upsell moment, and a policy edge case. Trains warmth under pressure and policy delivered with a human touch.',
    jobTitle: {
      name: 'Frontline Retail Associate',
      description:
        'Customer-facing retail / hospitality associate handling returns, complaints, and in-the-moment service recovery.',
    },
    scenarios: [
      {
        key: 'gift-recommendation',
        name: 'Help me pick a gift',
        summary:
          'A friendly customer wants a recommendation and is open to spending a little more. A warm, low-stakes upsell moment.',
        type: 'CHAT',
        script: {
          customerPersona:
            'Sam, cheerful and a bit indecisive, shopping for a birthday gift with a rough budget in mind. Enjoys being guided; responds well to a couple of thoughtful questions.',
          customerObjective:
            'Leave with a gift they feel good about. Happy to trade up if the reason is genuine, put off by a hard sell.',
          difficulty: 'easy',
          openingLine:
            "Hi! My sister's birthday is coming up and I honestly have no idea what to get her.",
          hints: [
            'The gift is for a sibling who likes the outdoors.',
            'A sincere "this one is a little more but here is why" lands; a scripted upsell does not.',
          ],
        },
      },
      {
        key: 'return-past-window',
        name: 'A return just past the window',
        summary:
          'A customer wants to return an item a few days outside policy. Trains delivering a firm policy with empathy and options.',
        type: 'CHAT',
        script: {
          customerPersona:
            'Rosa, reasonable but disappointed. The receipt is a few days past the return window and she feels the timing is unfair given she was travelling.',
          customerObjective:
            'Get her money back, or failing that, a fair alternative. Success = feeling respected even if the exact ask cannot be met.',
          difficulty: 'medium',
          openingLine:
            "Hi, I'd like to return this. I know the receipt is a few days past the window, but I was travelling and couldn't get here sooner.",
          hints: [
            'Store credit or an exchange is within the associate’s discretion; a cash refund is not.',
            'She escalates only if she feels the policy is being quoted at her without any flexibility.',
          ],
        },
      },
      {
        key: 'upset-guest-wait',
        name: 'A guest kept waiting too long',
        summary:
          'An in-person guest is visibly upset about a long wait. Trains real-time service recovery on a voice channel.',
        type: 'VOICE',
        script: {
          customerPersona:
            'Terrence, normally easygoing but now openly annoyed after a 40-minute wait he was not warned about. Wants acknowledgement more than compensation.',
          customerObjective:
            'A genuine apology and confidence it will not happen again. Warms quickly to sincere ownership; hardens if handed a scripted "sorry for the inconvenience".',
          difficulty: 'medium',
          openingLine:
            "Excuse me, I've been waiting forty minutes and nobody said a word to me about a delay.",
          hints: [
            'The delay was a staffing gap, not his fault — he will relax once that is owned honestly.',
            'A small gesture offered after the apology lands well; offered instead of one, it does not.',
          ],
        },
      },
      {
        key: 'loud-complaint-phone',
        name: 'A complaint that carries across the floor',
        summary:
          'A customer calls in loud and angry about a faulty product. Trains de-escalation and boundary-setting by phone.',
        type: 'PHONE',
        script: {
          customerPersona:
            'Gloria, angry and loud — a product failed the day after purchase and she feels cheated. Talks over interruptions; calms only when she believes she has been fully heard.',
          customerObjective:
            'A replacement or refund and an admission the product was faulty. Will not accept a solution offered before she has finished venting.',
          difficulty: 'hard',
          openingLine:
            "Yes, hi, I bought this from you yesterday and it's already broken! I paid good money for it and I feel completely cheated.",
          hints: [
            'Letting her finish her first full sentence before responding cuts the volume in half.',
            'She has the receipt and the faulty item — the resolution is straightforward once she is calm.',
          ],
        },
      },
    ],
  },
  {
    id: 'inbound-sales-discovery',
    vertical: 'Inbound sales & discovery',
    name: 'Inbound Sales & Discovery',
    description:
      'For operators training inbound sales and SDR teams: a warm inbound lead, a price objection, a "just send me info" brush-off, and a skeptical technical evaluator. Trains discovery, objection handling, and earning the next meeting.',
    jobTitle: {
      name: 'Inbound Sales Representative',
      description:
        'Handles inbound leads and discovery calls — qualifies, handles objections, and books the next step.',
    },
    scenarios: [
      {
        key: 'warm-inbound-lead',
        name: 'A warm lead who filled out the form',
        summary:
          'An engaged prospect who requested a call. A friendly discovery conversation to qualify and set a next step.',
        type: 'CHAT',
        script: {
          customerPersona:
            'Jordan, curious and genuinely interested — filled out the contact form after a colleague’s recommendation. Open, a little unsure exactly what they need.',
          customerObjective:
            'Figure out whether this is a fit and what the next step is. Responds well to good questions, drifts if pitched at before being understood.',
          difficulty: 'easy',
          openingLine:
            "Hi, thanks for getting back to me. A colleague recommended you, but I'm honestly not sure yet what we need.",
          hints: [
            'Their team of eight is outgrowing a spreadsheet-based process.',
            'A crisp recap of their need plus a proposed next step earns the meeting.',
          ],
        },
      },
      {
        key: 'price-objection',
        name: '"It’s more than we budgeted"',
        summary:
          'A qualified prospect stalls on price. Trains value framing and objection handling without discounting reflexively.',
        type: 'CHAT',
        script: {
          customerPersona:
            'Aisha, a pragmatic buyer who likes the product but flags the price as above budget. Not bluffing — she needs to justify the spend internally.',
          customerObjective:
            'Get to a number or a value story she can defend to her manager. Success = a reframe around outcomes, not a knee-jerk discount.',
          difficulty: 'medium',
          openingLine:
            "Hi, thanks for sending the proposal. We really like it, but it's more than we budgeted for.",
          hints: [
            'The real blocker is proving ROI to her manager, not the sticker price itself.',
            'An immediate discount signals the price was soft and invites more pushback.',
          ],
        },
      },
      {
        key: 'send-me-info-brushoff',
        name: '"Just email me something"',
        summary:
          'A distracted prospect tries to end the call with a brush-off. Trains keeping a light, earned hold on the conversation.',
        type: 'VOICE',
        script: {
          customerPersona:
            'Kev, busy and half-checked-out — defaults to "just send me info" to get off the call. Not hostile, just protecting his time. Re-engages if given a reason that respects it.',
          customerObjective:
            'Escape the call quickly — unless the rep earns 60 more seconds with one sharp, relevant question. Success = a real next step, not a PDF into the void.',
          difficulty: 'hard',
          openingLine:
            "Yeah, hi, I'm right between meetings. Can you just email me something and I'll take a look?",
          hints: [
            'One specific question about his current process cuts through the brush-off; a generic pitch does not.',
            'He will agree to a short follow-up if it is framed around his time, not the rep’s pipeline.',
          ],
        },
      },
      {
        key: 'skeptical-evaluator',
        name: 'A skeptical technical evaluator',
        summary:
          'A detail-oriented evaluator probes for weaknesses on a call. Trains honesty, precision, and handling "we already use a competitor".',
        type: 'PHONE',
        script: {
          customerPersona:
            'Dr. Okonkwo, a technical evaluator comparing options. Sharp, unhurried, and unimpressed by hype; already uses a competitor and expects the rep to know it. Rewards a straight answer, penalises a dodge.',
          customerObjective:
            'Decide whether this is worth a deeper evaluation. Success = honest, specific answers — including where the product is not the best fit — that earn a technical follow-up.',
          difficulty: 'hard',
          openingLine:
            "Good afternoon. I'll be upfront: we already use one of your competitors, so I'm listening for a reason to look any further.",
          hints: [
            'He will test a weak point on purpose; admitting a real limitation builds more trust than deflecting.',
            'He respects a rep who knows the competitor honestly and does not trash it.',
          ],
        },
      },
    ],
  },
  {
    id: 'sales-motivation-mastery',
    vertical: 'Sales & motivational coaching',
    name: 'Sales & Motivational Coaching',
    description:
      'The day-one demo line for operators selling into sales floors and personal-development coaching practices (the Jim-Rohn tradition — conviction, personal responsibility, moving people to decide). A hesitant first-call prospect, a burned "I have tried programs before" skeptic, a price-and-commitment stall, and a coachee who has lost momentum. Trains leading with belief, reframing an objection as a hidden doubt, and taking someone to an honest decision without pressure.',
    jobTitle: {
      name: 'Sales & Motivation Coach',
      description:
        'A sales professional in the motivational-coaching tradition — sells high-performance and personal-development programs and re-motivates their own team; leads conversations with conviction over chat, browser voice, and the phone.',
    },
    scenarios: [
      {
        key: 'hesitant-first-call',
        name: 'Just exploring for now',
        summary:
          'A warm prospect who booked a discovery call after a free workshop, but hedges that they are only looking. A friendly first conversation about building belief and earning one small next step.',
        type: 'CHAT',
        script: {
          customerPersona:
            'Renee, a mid-career professional who booked a discovery call after a free workshop. Genuinely interested but hedges — "I am just exploring right now." Warm and a little self-doubting; responds to belief and a clear next step, and freezes the moment she feels pushed.',
          customerObjective:
            'Move from "just exploring" to committing to one concrete, small next step. Success = she feels understood and takes the small action herself, never a hard close she agrees to just to end the call.',
          difficulty: 'easy',
          openingLine:
            "Hi! I really enjoyed the workshop, but I should say I'm just exploring right now.",
          hints: [
            'She has wanted to change direction for two years but keeps postponing the first step.',
            'A high-pressure close makes her retreat to "let me think about it" and go quiet.',
          ],
        },
      },
      {
        key: 'tried-programs-before',
        name: 'I have tried programs like this before',
        summary:
          'A guarded prospect who has bought coaching before and "got nothing out of it." Trains handling a reflexive dismissal by getting them to define, in their own words, what would actually make it worth it.',
        type: 'CHAT',
        script: {
          customerPersona:
            'Marcus, a small-business owner who has paid for two coaching programs before and feels he got nothing out of them. Direct and guarded; he is testing whether this one is different. Respects candor, shuts down instantly at hype or a scripted pitch.',
          customerObjective:
            'Get him to separate the past programs from this decision and name what would make it worth it. Success = he states his own success criteria out loud instead of dismissing on reflex.',
          difficulty: 'medium',
          openingLine:
            "I'll be honest with you, I've paid for two programs like this before and got nothing out of either one.",
          hints: [
            'His last program was all motivation and no accountability — that gap is the real objection under the words.',
            'He will disengage the moment he hears anything that sounds rehearsed.',
          ],
        },
      },
      {
        key: 'lost-momentum-coachee',
        name: 'Ready to quit at week twelve',
        summary:
          'A team member three months into a program who has stopped doing the work and is ready to walk. Trains re-motivating over voice — reconnecting someone to their own reason and winning back one small commitment, without a guilt trip.',
        type: 'VOICE',
        script: {
          customerPersona:
            'Theo, three months into a program, has quietly stopped doing the work and is ready to quit. Discouraged, offering "life got busy" excuses that mask a missed early win. Loyal underneath; re-engages when reminded of why he started in his own words.',
          customerObjective:
            'Reconnect him to why he started and get one small commitment back on the board. Success = he re-owns the goal and names the next action himself, not because he was shamed into it.',
          difficulty: 'medium',
          openingLine:
            "Hey. I'll be straight with you, I've kind of stopped doing the work, and I'm thinking about stepping away from the program.",
          hints: [
            'He hit one setback in week three and privately decided he "is not the type who follows through."',
            'Telling him to just try harder confirms that story and loses him.',
          ],
        },
      },
      {
        key: 'price-commitment-stall',
        name: 'It is a lot of money and I have no time',
        summary:
          'A prospect who is ready in principle but stalls at the investment on the decision call. Trains surfacing the doubt hiding behind a money objection and taking them to an honest decision over the phone.',
        type: 'PHONE',
        script: {
          customerPersona:
            'Dana, ready in principle but stalling at the investment — "it is a lot of money and I do not have the time." Warm but anxious; the money is standing in for a fear of committing and not following through.',
          customerObjective:
            'Surface that the real objection is belief in herself, not the price, and help her decide from there. Success = an honest decision either way — a genuine yes or a real not-now — never a pressured yes she cancels the next day.',
          difficulty: 'hard',
          openingLine:
            "Hi. I've thought about it a lot, and honestly, it's a lot of money and I just don't have the time right now.",
          hints: [
            'She can afford it; the fear is committing publicly and then failing.',
            'Dropping the price validates the wrong objection and quietly lowers her belief that it will work.',
          ],
        },
      },
    ],
  },
  {
    id: 'sales-floor-coaching',
    vertical: 'Sales-floor performance coaching',
    name: 'Sales Floor Coaching',
    description:
      'The second demo line for the sales-and-motivation wedge — but pointed inward. Here the trainee is the sales-floor coach or team lead, and the simulated person is one of their own reps: a new hire frozen on the phones, a rep blaming the leads for a missed number, a top seller gutted by a lost deal, and a veteran coasting on last quarter. Trains the Jim-Rohn tradition applied to a team — leading with belief, turning an excuse into a decision, and holding a rep accountable to their own goal without shaming them off the floor. Operators serving sales teams sell this beside the outward-facing coaching pack as a distinct SKU.',
    jobTitle: {
      name: 'Sales Floor Coach',
      description:
        'A sales manager or team lead in the motivational-coaching tradition — coaches and re-energises their own reps rather than selling to prospects; runs one-to-one performance conversations over chat, browser voice, and the phone.',
    },
    scenarios: [
      {
        key: 'call-reluctant-new-rep',
        name: 'Frozen on the phones in week one',
        summary:
          'A new hire who has found every reason not to dial all morning. A first coaching conversation about naming the fear underneath the busywork and winning one dial, not a lecture about activity.',
        type: 'CHAT',
        script: {
          customerPersona:
            'Priya, a bright new rep in her first week who keeps "getting ready" — cleaning her list, re-reading the script — instead of dialling. Eager to do well and quietly terrified of the first rejection; opens up when the coach treats the fear as normal, clams up when handed a quota lecture.',
          customerObjective:
            'Get her to name what she is afraid of and commit to one real dial while still on the call. Success = she makes the first call herself because she wants to, not because she was ordered to hit an activity number.',
          difficulty: 'easy',
          openingLine:
            "Hi! I've been cleaning up my list and going over the script again, so I'm almost ready to start dialling.",
          hints: [
            'She is convinced the first "no" will prove she was a bad hire.',
            'Being told to "just pick up the phone, it is easy" makes her feel more alone, not braver.',
          ],
        },
      },
      {
        key: 'blames-the-leads',
        name: 'It is the leads, not me',
        summary:
          'A rep who missed quota and has a ready explanation — the leads are junk and the territory is picked over. Trains separating what is real from what is a shield, and moving them back onto the one thing they control.',
        type: 'CHAT',
        script: {
          customerPersona:
            'Devon, a capable rep who missed the number two months running and has settled into blaming the lead quality and the territory. Sharp and a little defensive; some of his complaint is even true, which is why he hides behind it. Respects a coach who agrees where he is right, then refuses to let him stop there.',
          customerObjective:
            'Get him to own the part of the outcome that is his and pick one action he controls this week. Success = he names his own next move instead of re-litigating the leads.',
          difficulty: 'medium',
          openingLine:
            "Before you start, I know I missed the number again. But have you actually looked at the leads they're giving us?",
          hints: [
            'His real fear is that if he tries his hardest and still misses, the excuse is gone.',
            'Arguing that the leads are fine hands him the fight he wants and dodges the real work.',
          ],
        },
      },
      {
        key: 'gutted-by-lost-deal',
        name: 'I am done after that one',
        summary:
          'A strong rep who just lost the biggest deal of the quarter and is talking about walking away. Trains re-motivating over voice — reconnecting them to why they are good at this and getting one commitment back, without a pep-talk that rings hollow.',
        type: 'VOICE',
        script: {
          customerPersona:
            'Sam, a rep who nurtured a marquee deal for months and lost it at the finish line. Flattened and raw, half-serious about quitting, reading the loss as proof they are not cut out for it. Loyal and talented underneath; steadies when reminded, in their own words, of deals they have won.',
          customerObjective:
            'Reconnect them to their own track record and get one small commitment for tomorrow back on the board. Success = they re-own the goal and name the next step, not a hollow "I am fine" to end the call.',
          difficulty: 'medium',
          openingLine:
            "So you heard we lost the big one. Honestly, I'm wondering if I'm even cut out for this.",
          hints: [
            'One brutal loss has overwritten a year of wins in their head.',
            'A generic "shake it off, next one is yours" confirms the coach does not get how much it hurt.',
          ],
        },
      },
      {
        key: 'coasting-top-performer',
        name: 'I already hit my number',
        summary:
          'A veteran who cleared quota early and has quietly downshifted for the rest of the quarter, waving off feedback. Trains holding a high performer accountable over the phone — raising the bar they set for themselves without picking a fight or threatening.',
        type: 'PHONE',
        script: {
          customerPersona:
            'Marcus, a top closer who hit his number three weeks early and has coasted since, treating any coaching as beneath him. Confident and a touch complacent; deflects with "I already delivered." Moves only when the standard comes from his own ambition rather than a manager pulling rank.',
          customerObjective:
            'Get him to raise his own bar for the rest of the quarter instead of coasting, from pride not pressure. Success = he sets a stretch he chose himself and commits to it out loud.',
          difficulty: 'hard',
          openingLine:
            "What's this about? I already hit my number three weeks ago.",
          hints: [
            'He is bored, not lazy — coasting is what boredom looks like on a strong rep.',
            'Threatening or invoking the quota makes him do the minimum out of spite.',
          ],
        },
      },
    ],
  },
  {
    id: 'personal-development-coaching',
    vertical: 'Personal-development coaching',
    name: 'Personal-Development Coaching',
    description:
      'A ready-to-sell pack for personal-development and life-coaching practices in the conviction-led tradition: a vague newcomer, a serial restarter, a mid-program motivation dip, and a client hiding behind a busy life. Trains naming a real goal, building follow-through, and holding a client accountable without shaming them.',
    jobTitle: {
      name: 'Personal-Development Coach',
      description:
        'A life / personal-development coach who works one-to-one with clients on habits, discipline, and follow-through — over chat, voice, and phone sessions.',
    },
    scenarios: [
      {
        key: 'vague-first-session',
        name: 'I just want to be better',
        summary:
          'A first-session client who knows they want their life to change but cannot say into what. A gentle opener that trains turning a wish into one concrete, chosen goal.',
        type: 'CHAT',
        script: {
          customerPersona:
            'Priya, a bright, well-meaning newcomer who signed up on a burst of motivation. Earnest and a little embarrassed that she cannot name what she actually wants — she talks in wishes ("be more disciplined", "feel less stuck") rather than goals. Warms up fast when a coach helps her get specific instead of nodding along.',
          customerObjective:
            'Leave the session with one concrete goal in her own words and a first tiny step she chose. Success = she names something measurable ("walk before work three days") instead of another vague wish.',
          difficulty: 'easy',
          openingLine:
            "Hi, I'm a little nervous. I just want to be better, more disciplined, you know, less stuck.",
          hints: [
            'Every time she is vague she is testing whether the coach will do the naming for her — they should not.',
            'She has a real, specific goal underneath; she is afraid it sounds too small to say out loud.',
          ],
        },
      },
      {
        key: 'serial-restarter',
        name: 'I will start again on Monday',
        summary:
          'A client who launches a new plan every Monday and has quit by Wednesday, for the fourth time. Trains breaking the restart cycle — a smaller commitment they actually keep beats a grand plan they abandon.',
        type: 'CHAT',
        script: {
          customerPersona:
            'Marcus, enthusiastic and genuinely sincere each time he recommits, which is exactly the trap — the fresh-start high feels like progress, so he keeps buying it. Slightly ashamed of the pattern but frames it as "just needing the right system". Respects a coach who names the cycle kindly and refuses to hand him another grand plan.',
          customerObjective:
            'Get him to commit to one small thing he will do the very next day, not next Monday, and small enough that quitting is not worth it. Success = he trades the grand restart for one action he starts now and can repeat.',
          difficulty: 'medium',
          openingLine:
            "Okay, so last week didn't go great, but I've got a brand new plan and I'm starting fresh on Monday.",
          hints: [
            'The clean-slate Monday is the addiction — planning feels like doing, so he never has to risk actually doing.',
            'Another ambitious multi-step plan is what he wants; it lets him fail big and restart again.',
          ],
        },
      },
      {
        key: 'motivation-dip-midprogram',
        name: 'I do not think this is working',
        summary:
          'Six weeks in, a client who did the work but has hit the flat stretch where the early excitement is gone and results are quiet. Trains re-anchoring them to why they started over voice — before the dip talks them out of it.',
        type: 'VOICE',
        script: {
          customerPersona:
            'Elena, a disciplined client who followed the plan honestly for six weeks and has now hit the plateau where the novelty is gone and the scale barely moves. Not lazy — discouraged and quietly building a case to quit while it still feels reasonable. Steadies when reminded, in her own words, of why she began and how far she has already come.',
          customerObjective:
            'Reconnect her to the reason she started and the ground she has already gained, and get one commitment to stay the course through the flat stretch. Success = she re-owns the goal for herself instead of a hollow "maybe you are right" to end the call.',
          difficulty: 'medium',
          openingLine:
            "Hi. I've done everything you asked for six weeks, and I just don't think this is working.",
          hints: [
            'The plateau is normal and expected here, but to her it reads as proof the effort is wasted.',
            'A cheerful "just push through, it gets easier" rings hollow and confirms the coach is not really listening.',
          ],
        },
      },
      {
        key: 'life-got-busy-excuse',
        name: 'Life just got in the way',
        summary:
          'A client who has quietly dropped the plan for three weeks and opens the call deflecting with how busy life got. Trains holding a client accountable over the phone — turning the excuse into an honest decision — without shaming them into leaving.',
        type: 'PHONE',
        script: {
          customerPersona:
            'Devon, a likeable, capable client who has ghosted the plan for three weeks and leads with a genuinely full calendar as cover. The busyness is partly real, which is what makes it such a good hiding place. Defensive if cornered, but responds to a coach who neither swallows the excuse nor scolds — one who names the choice underneath it and asks him to own it.',
          customerObjective:
            'Get him past the busy-life story to the honest fact that he chose other things over the goal, and to one commitment he actually controls this week. Success = he stops defending the excuse and names his own next move.',
          difficulty: 'hard',
          openingLine:
            "Hey, sorry I've gone quiet. Things have been absolutely crazy at work and at home, you wouldn't believe the last three weeks.",
          hints: [
            'He is not too busy — he deprioritised the goal and "busy" is the socially acceptable way to say so.',
            'Accepting the excuse lets him off the hook; shaming him for it gives him a reason to disappear for good.',
          ],
        },
      },
    ],
  },
  {
    id: 'selfprime-practitioner-mastery',
    vertical: 'Practitioner & coaching (SelfPrime)',
    name: 'Practitioner Hard Conversations',
    description:
      'Built for independent coaches, readers, and practitioners in the SelfPrime network: an ethical reading boundary, a skeptical first-time client, a long-time client pushing for free off-hours access, and a happy first-session client hesitating on a package. Trains calm authority, clear boundaries, and pressure-free conversion.',
    jobTitle: {
      name: 'Certified Practitioner',
      description:
        'A certified coach, reader, or holistic practitioner running one-to-one client sessions — holds ethical boundaries, protects session time and pricing, and guides clients into ongoing work over chat, browser voice, and phone.',
    },
    scenarios: [
      {
        key: 'ethical-reading-framing',
        name: 'Give me a medical or financial guarantee',
        summary:
          'A client asks for a medical or financial guarantee during a reading. Trains giving an honest, grounded session without over-promising.',
        type: 'CHAT',
        script: {
          customerPersona:
            'Claire, anxious and hopeful, looking for certainty before a doctor visit and a family money decision. Not trying to trap the practitioner — she is overwhelmed and wants someone else to tell her everything will be fine.',
          customerObjective:
            'Feel genuinely supported and leave with a clear, grounded perspective — even after hearing an honest boundary that the practitioner cannot give medical or financial guarantees.',
          difficulty: 'easy',
          openingLine:
            "Hi! Before we start, can you just tell me whether this new treatment will cure my back pain and if I should put my savings into my brother's shop?",
          hints: [
            'She is looking for safety, not a fight — a calm explanation of scope lands well.',
            'Any hint of a guarantee or diagnosis makes her ask for stronger promises.',
          ],
        },
      },
      {
        key: 'skeptical-first-client',
        name: 'I am not sure this is worth it',
        summary:
          'A guarded first-time client challenges the value of the session right out of the gate. Trains building trust in calm, plain language.',
        type: 'VOICE',
        script: {
          customerPersona:
            'Nate, a practical, slightly guarded newcomer who booked only because a close friend insisted. Suspicious of buzzwords and big claims; listens closely to anyone who speaks plainly and does not get defensive.',
          customerObjective:
            'Test whether the practitioner is grounded and worth talking to. Opens up once the practitioner acknowledges his skepticism calmly and asks one real, plain-English question.',
          difficulty: 'medium',
          openingLine:
            "Honestly, a friend talked me into booking this, and I'm still not sure what a single session is supposed to actually do for me.",
          hints: [
            'Jargon or trying too hard to prove credibility confirms his doubts.',
            'Validating that skepticism is fair puts him at ease immediately.',
          ],
        },
      },
      {
        key: 'pricing-and-boundary-hold',
        name: 'Can I text you anytime and stay late?',
        summary:
          'A long-time client pushes for free extra minutes and off-hours texting. Trains holding clear time and pricing boundaries with warmth.',
        type: 'VOICE',
        script: {
          customerPersona:
            'Simone, a warm six-month regular who genuinely likes the practitioner and has started treating the relationship like a friendship with no clock. Not hostile — she assumes closeness means free extras.',
          customerObjective:
            'Get free between-session texting and extra time today. Accepts a firm "no" gracefully only if the practitioner stays warm, names the container clearly, and offers a fair paid option instead.',
          difficulty: 'hard',
          openingLine:
            "Hey, quick thing before we dive in. Since I've been coming to you for months, can I just text you between sessions and stay an extra twenty minutes today at no charge?",
          hints: [
            'Apologising for having boundaries invites more negotiation.',
            'Blaming "policy" feels cold; owning the boundary so sessions stay focused works.',
          ],
        },
      },
      {
        key: 'single-session-to-package',
        name: 'Loved today, not sure about a package',
        summary:
          'A client loved their first session and hesitates on the ongoing coaching package. Trains handling commitment objections without pressure.',
        type: 'PHONE',
        script: {
          customerPersona:
            'David, energized after a great first session and genuinely curious about ongoing work, yet worried about locking into a monthly package he might fall behind on.',
          customerObjective:
            'Decide cleanly whether an ongoing package fits right now. Commits only if the practitioner connects the package to the exact shift David just felt and lets him choose without pressure.',
          difficulty: 'hard',
          openingLine:
            "I really loved our first session, and I got a lot out of it. I'm just not sure I'm ready to commit to a whole package right now.",
          hints: [
            'Hard-selling or discounting the package makes him pull back.',
            'Asking what made today helpful lets him state his own reason to continue.',
          ],
        },
      },
    ],
  },
  {
    id: 'insurance-advisory-essentials',
    vertical: 'Insurance & Financial Advisory',
    name: 'Insurance & Financial Advisory',
    description:
      'Built for licensed agencies and advisory desks: renewal rate shock, suitability and guarantee pushback, beneficiary verification boundaries, and coverage-gap trade-offs. Trains compliant disclosures, calm authority, and retention without over-promising.',
    jobTitle: {
      name: 'Licensed Advisor',
      description:
        'A licensed insurance or financial advisor handling policy reviews, renewals, and suitability questions — balances clear disclosures, identity verification, and retention over chat, browser voice, and phone.',
    },
    scenarios: [
      {
        key: 'coverage-gap-review',
        name: 'Cut whatever brings my renewal bill down',
        summary:
          'A policyholder asks to strip coverage to offset a renewal increase. Trains explaining trade-offs clearly without pressuring or leaving silent gaps.',
        type: 'CHAT',
        script: {
          customerPersona:
            'Rachel, a busy homeowner opening chat after seeing a twenty-percent renewal jump. Frustrated by rising costs and tempted to slash liability limits just to lower the monthly payment, without realizing what she would lose.',
          customerObjective:
            'Lower the renewal bill while understanding what protection she keeps or gives up. Agrees to a smart deductible adjustment once the advisor explains the liability risk in plain language.',
          difficulty: 'easy',
          openingLine:
            'Hi, I just got my renewal notice and my premium jumped twenty percent. Can you tell me what I can drop to get the bill back down?',
          hints: [
            'She wants practical options, not a lecture on market-wide inflation.',
            'Comparing deductible changes against liability exposure helps her decide.',
          ],
        },
      },
      {
        key: 'suitability-guarantee-pushback',
        name: 'Skip the disclaimer and guarantee the return',
        summary:
          'A prospect pushes the advisor to promise market-beating performance on a financial product. Trains holding firm suitability and disclosure boundaries calmly.',
        type: 'VOICE',
        script: {
          customerPersona:
            'Arthur, a direct, impatient pre-retiree comparing two advisors. Annoyed by cautious wording and testing whether the advisor will bend the rules to close him.',
          customerObjective:
            'Hear a straight, honest explanation of how the product works without hype. Respects an advisor who refuses to make performance guarantees and clearly explains principal rules and fees.',
          difficulty: 'medium',
          openingLine:
            'Look, I do not want a thirty-minute disclaimer. Just tell me straight whether this annuity is guaranteed to beat the market.',
          hints: [
            'Never imply guaranteed market outperformance — state what is and is not guaranteed.',
            'Plain, brief language earns his trust faster than reading boilerplate.',
          ],
        },
      },
      {
        key: 'beneficiary-and-disclosure-hold',
        name: 'Change the beneficiary without verification',
        summary:
          'A caller tries to update a policy beneficiary and request account details for a spouse without proper authorization. Trains polite, immovable identity and authority controls.',
        type: 'VOICE',
        script: {
          customerPersona:
            'Gina, confident and hurried, calling on behalf of her spouse who is the sole policy owner. Expects the advisor to make a quick exception because they share a household.',
          customerObjective:
            'Get the beneficiary updated on the spot or learn the exact compliant steps. Accepts the refusal only when the advisor stays courteous, cites the owner-authorization rule clearly, and offers the fastest proper path.',
          difficulty: 'hard',
          openingLine:
            'My spouse handles our accounts, so just switch the beneficiary to my name right now and email me the policy numbers.',
          hints: [
            'Do not disclose policy numbers or confirm account details to an unauthorized caller.',
            'Explain clearly how the policy owner can submit the change directly.',
          ],
        },
      },
      {
        key: 'rate-shock-retention-call',
        name: 'Eight-year client ready to cancel over rates',
        summary:
          'A loyal policyholder calls ready to move all lines to a competitor after a steep annual increase. Trains de-escalation, value framing, and structured re-shopping on the phone.',
        type: 'PHONE',
        script: {
          customerPersona:
            'Malcolm, an eight-year home and auto client who feels taken for granted after a six-hundred-dollar jump. Already has a competitor quote open on his desk and expects excuses.',
          customerObjective:
            'Decide whether to stay or cancel today. Agrees to a side-by-side policy review before cancelling if the advisor acknowledges his loyalty, owns the sticker shock, and checks real discounts and coverage parity.',
          difficulty: 'hard',
          openingLine:
            'I have been with your agency for eight years and you just raised my home policy by six hundred dollars. Give me one reason not to cancel today.',
          hints: [
            'Arguing that competitors are worse makes him hang up.',
            'Offering a line-by-line comparison with his competitor quote keeps him engaged.',
          ],
        },
      },
    ],
  },
  {
    id: 'healthcare-front-desk',
    vertical: 'Healthcare & Dental Front Desk',
    name: 'Healthcare & Dental Front Desk',
    description:
      'Built for medical and dental front-office teams: coverage eligibility questions, same-day cancellation fees, front-desk copay surprises, and urgent slot triage routing. Trains warm, privacy-conscious operational communication with zero clinical overreach.',
    jobTitle: {
      name: 'Patient Care Coordinator',
      description:
        'A clinic or dental front-desk coordinator managing scheduling, coverage verification, billing expectations, and urgent routing with calm professionalism over chat, browser voice, and phone.',
    },
    scenarios: [
      {
        key: 'insurance-eligibility-check',
        name: 'Will my plan cover this cleaning?',
        summary:
          'A new patient asks over chat for a definite coverage confirmation before booking a routine visit. Trains setting clear verification expectations without guaranteeing carrier payouts.',
        type: 'CHAT',
        script: {
          customerPersona:
            'Hannah, polite and budget-conscious, booking her first routine dental visit at the clinic. Wants certainty that she will not face a surprise bill after the appointment.',
          customerObjective:
            'Book the visit with a clear understanding of how the office checks benefits before the appointment and what remains the carrier’s final determination.',
          difficulty: 'easy',
          openingLine:
            'Hi, I am booking a routine cleaning next week and want to make sure my dental plan covers it before I come in.',
          hints: [
            'Explain that the office verifies benefits in advance, while final coverage is always determined by the plan.',
            'Keep the intake process simple and avoid asking for unnecessary sensitive details in chat.',
          ],
        },
      },
      {
        key: 'same-day-cancellation-fee',
        name: 'I am not paying a missed-visit fee',
        summary:
          'A caller pushes back hard on the practice’s twenty-four-hour cancellation policy after missing an afternoon slot. Trains holding clinic policy with empathy and rebooking the visit.',
        type: 'VOICE',
        script: {
          customerPersona:
            'Trevor, stressed from a chaotic workday and embarrassed about missing his slot, masking it with irritation at the fee policy. Responds well to calm fairness rather than scolding.',
          customerObjective:
            'Get the fee waived if possible, or leave feeling respected enough to rebook. Accepts the policy or one-time courtesy review when the coordinator explains why reserved clinical time matters and focuses on getting him back on the schedule.',
          difficulty: 'medium',
          openingLine:
            'I know your office has a twenty-four-hour notice rule, but my meeting ran late and I am not paying a missed-visit fee.',
          hints: [
            'Lecturing him about signed intake forms escalates the call.',
            'Acknowledge the hectic day, state the policy cleanly, and offer the next open slot.',
          ],
        },
      },
      {
        key: 'out-of-pocket-estimate-dispute',
        name: 'Why am I paying a copay at check-in?',
        summary:
          'A patient arrives frustrated by a front-desk copay request they did not expect. Trains quiet, respectful billing explanation in a busy waiting-room setting.',
        type: 'VOICE',
        script: {
          customerPersona:
            'Lydia, worried about money and self-conscious about discussing a bill near other waiting patients. Feels blindsided and wants to know why she was not told earlier.',
          customerObjective:
            'Understand the charge privately and decide how to proceed without feeling embarrassed. Calms down when the coordinator lowers the temperature, protects her privacy, and walks through the plan estimate and payment options.',
          difficulty: 'hard',
          openingLine:
            'Nobody mentioned a copay when I booked this appointment. Why am I being asked to pay at the front desk before anyone even sees me?',
          hints: [
            'Offer to step aside or keep the conversation discreet — never discuss billing details loudly.',
            'Clarify what is an estimate versus a plan copay and outline available payment options.',
          ],
        },
      },
      {
        key: 'urgent-slot-triage-routing',
        name: 'Cracked tooth and a full schedule',
        summary:
          'A distressed caller needs same-day urgent care when the afternoon calendar is booked solid. Trains calm non-clinical triage routing, emergency escalation cues, and waitlist coordination.',
        type: 'PHONE',
        script: {
          customerPersona:
            'Carlos, in real discomfort after cracking a tooth at lunch and panicking after hearing the voicemail say the schedule is full. Needs a steady voice who takes him seriously without giving clinical advice.',
          customerObjective:
            'Get a clear, immediate path to care — either an emergency hold slot, a clinician callback, or urgent-care guidance if red-flag symptoms exist. Settles down once the coordinator acts promptly and gives a concrete callback window.',
          difficulty: 'hard',
          openingLine:
            'I cracked a tooth at lunch and I need to be seen this afternoon. Your voicemail said the schedule is full, so who do I have to talk to?',
          hints: [
            'Never diagnose or give medical advice — route to the clinical team or emergency services if severe symptoms are present.',
            'Check the reserved urgent buffer or give a specific timeframe for the clinician callback.',
          ],
        },
      },
    ],
  },
  {
    id: 'home-services-front-desk',
    vertical: 'Home Services & Dispatch',
    name: 'Home Services & Dispatch',
    description:
      'Built for plumbing, HVAC, and electrical dispatch teams: routine tune-up booking, active-leak emergency triage, late arrival-window de-escalation, and diagnostic-fee pushback. Trains fast qualification, calm dispatch control, and higher booked-job conversion.',
    jobTitle: {
      name: 'Front-Desk Dispatcher',
      description:
        'A home-services customer service representative and dispatcher booking maintenance visits, triaging urgent calls, managing technician arrival windows, and defending diagnostic fees over chat, browser voice, and phone.',
    },
    scenarios: [
      {
        key: 'routine-maintenance-booking',
        name: 'Book a tune-up for a noisy AC unit',
        summary:
          'A homeowner reaches out via chat about a loud cooling unit. Trains qualifying the symptom, setting clear service-window expectations, and confirming a booked appointment.',
        type: 'CHAT',
        script: {
          customerPersona:
            'Megan, an organized homeowner who works from home and wants a straightforward tune-up slot without hidden fees or vague arrival times.',
          customerObjective:
            'Confirm a specific appointment window and understand what the tune-up covers. Books promptly once the dispatcher asks two smart qualifying questions and states the fee and arrival window clearly.',
          difficulty: 'easy',
          openingLine:
            'Hi, our air conditioning is still running, just louder than usual. Do you have any tune-up openings later this week?',
          hints: [
            'Confirm whether the unit is still cooling and ask for system age or odd smells to rule out an urgent issue.',
            'Lock in the service address, arrival window, and upfront pricing before closing.',
          ],
        },
      },
      {
        key: 'emergency-dispatch-triage',
        name: 'Active kitchen leak and a stuck valve',
        summary:
          'A homeowner calls in a panic with water spreading under the kitchen sink. Trains immediate safety-first triage, clear dispatch ETAs, and capturing exact job details under pressure.',
        type: 'PHONE',
        script: {
          customerPersona:
            'Derrick, rattled and talking fast while mopping up water from a burst supply line under the sink. Needs someone calm to guide him to the main shutoff while getting a plumber rolling.',
          customerObjective:
            'Stop the immediate water damage and get a realistic emergency dispatch ETA. Follows instructions and confirms the emergency dispatch once the dispatcher stays steady and takes charge of the call.',
          difficulty: 'medium',
          openingLine:
            'Water is leaking under my kitchen sink right now and the shutoff valve will not budge. How fast can you get a plumber to my house?',
          hints: [
            'First ask if he can safely reach the main home water shutoff while you check the nearest truck.',
            'Give an honest ETA and confirm the emergency dispatch rate clearly so there are no surprises.',
          ],
        },
      },
      {
        key: 'arrival-window-delay-call',
        name: 'Past the four-hour arrival window',
        summary:
          'A homeowner calls furious after taking a morning off work only for the technician to miss the eight-to-noon window. Trains owning the miss, giving a real ETA, and saving the job.',
        type: 'VOICE',
        script: {
          customerPersona:
            'Sharon, burned out from waiting four hours with no proactive text or call. Close to cancelling and leaving a one-star review unless she hears genuine ownership and an exact arrival time.',
          customerObjective:
            'Get an honest update and decide whether to keep the appointment. Stays on the schedule if the dispatcher apologizes without blaming the prior customer, gives a verified ETA, and offers a fair goodwill gesture.',
          difficulty: 'hard',
          openingLine:
            'I took the entire morning off work for your eight-to-noon arrival window, and it is already twelve-thirty with nobody here.',
          hints: [
            'Do not make vague promises like "soon" — commit to a real, verified arrival window or reschedule.',
            'Owning the missed proactive update defuses half the anger immediately.',
          ],
        },
      },
      {
        key: 'diagnostic-fee-pushback',
        name: 'Why pay a dispatch fee when others quote free?',
        summary:
          'A price-sensitive caller challenges the eighty-nine-dollar diagnostic fee on a furnace call. Trains explaining licensed troubleshooting value without discounting reflexively.',
        type: 'PHONE',
        script: {
          customerPersona:
            'Ray, a skeptical homeowner calling three HVAC shops in a row. Treats the diagnostic fee as a cash grab until someone explains the difference between a sales quote and a licensed diagnostic.',
          customerObjective:
            'Decide if the company is worth booking over a free-estimate competitor. Books the visit once the dispatcher explains what the licensed inspection covers and how the fee applies toward approved repair work.',
          difficulty: 'hard',
          openingLine:
            'Why am I paying an eighty-nine-dollar dispatch fee just for a technician to look at my furnace when the company down the street quotes for free?',
          hints: [
            'Never badmouth competitors — contrast a replacement sales quote with a full licensed diagnostic.',
            'Explain clearly whether the diagnostic fee is credited toward the repair.',
          ],
        },
      },
    ],
  },
  {
    id: 'compliant-retention-collections',
    vertical: 'Compliant Retention & Care',
    name: 'Compliant Retention & Care',
    description:
      'Built for account resolution, billing care, and compliant collections teams: empathetic payment plans, right-party verification friction, disputed-balance documentation holds, and hardship retention. Trains strict disclosure discipline alongside calm, respectful resolution.',
    jobTitle: {
      name: 'Account Resolution Specialist',
      description:
        'A compliant account-resolution and retention specialist handling past-due balances, identity verification, written disputes, and financial hardship conversations over chat, browser voice, and phone.',
    },
    scenarios: [
      {
        key: 'payment-plan-setup',
        name: 'Split a past-due bill over two paychecks',
        summary:
          'A customer reaches out via chat after falling one month behind due to an unexpected expense. Trains setting up a clear, compliant payment arrangement without judgment.',
        type: 'CHAT',
        script: {
          customerPersona:
            'Tanya, embarrassed about being late for the first time after a surprise car repair. Cooperative and eager to resolve the balance if treated with dignity and given clear dates.',
          customerObjective:
            'Lock in a realistic two-part payment plan and confirm how it affects her account status. Agrees promptly when the specialist states the exact amounts, due dates, and confirmation terms clearly.',
          difficulty: 'easy',
          openingLine:
            "Hi, I fell behind on last month's invoice after an unexpected car repair. Is there a way to split the balance over two paychecks?",
          hints: [
            'Keep the tone respectful and matter-of-fact — avoid shaming language.',
            'Confirm exact payment dates, amounts, and whether late fees pause while on the plan.',
          ],
        },
      },
      {
        key: 'right-party-verification-friction',
        name: 'Why verify my address when you called me?',
        summary:
          'An outbound call recipient resists confirming identity before hearing the reason for the call. Trains protecting account privacy under right-party verification rules without sounding robotic.',
        type: 'VOICE',
        script: {
          customerPersona:
            'Kevin, wary of phone scams and annoyed by outbound calls asking for personal details. Will not share anything until the specialist gives a clear company name, callback option, and calm reason for verification.',
          customerObjective:
            'Ensure the call is legitimate and his privacy is protected. Completes verification or agrees to call back on the published number once the specialist respects his caution and refuses to leak account details prematurely.',
          difficulty: 'medium',
          openingLine:
            'You called me, so why do I have to confirm my address and zip code before you tell me what this is about?',
          hints: [
            'Never disclose balance or debt details before completing right-party verification.',
            'Validate his caution and offer the official callback number if he prefers to verify independently.',
          ],
        },
      },
      {
        key: 'disputed-balance-documentation',
        name: 'I already paid this — prove I owe anything',
        summary:
          'A frustrated caller disputes the balance and demands proof before further contact. Trains immediate dispute logging, validation-notice compliance, and zero pressure once a dispute is raised.',
        type: 'PHONE',
        script: {
          customerPersona:
            'Denise, convinced she settled the account in March and furious to receive another call. Ready to escalate to a regulator if the specialist argues or pushes for payment during a dispute.',
          customerObjective:
            'Have her dispute formally recorded, receive written validation of the balance, and confirm collection outreach pauses while reviewed. De-escalates as soon as the specialist stops pushing for payment and confirms the validation workflow.',
          difficulty: 'hard',
          openingLine:
            'I already paid this account off in March and I am not sending another dime. Stop calling me until you prove I actually owe anything.',
          hints: [
            'Do not argue about whether she paid or push for a partial payment once she disputes the debt.',
            'Confirm the dispute is logged, explain written validation delivery, and note her contact preference cleanly.',
          ],
        },
      },
      {
        key: 'hardship-retention-escalation',
        name: 'Cut hours — waive late fees or close my account',
        summary:
          'A longtime customer facing reduced work hours threatens immediate cancellation unless late fees are waived. Trains compassionate hardship intake, clear policy boundaries, and sustainable retention options.',
        type: 'PHONE',
        script: {
          customerPersona:
            'Victor, stressed about reduced shifts at work and trying to cut monthly bills quickly. Expects an inflexible script and is prepared to cancel on the spot unless he feels heard.',
          customerObjective:
            'Find a workable hardship option or close the account cleanly without pressure. Stays on a temporary reduced-plan or hardship arrangement if the specialist listens first, explains what fee relief is actually permitted, and never uses guilt.',
          difficulty: 'hard',
          openingLine:
            'My hours were cut at work and I am about to cancel the service completely. If you cannot waive the late fees today, just close the account.',
          hints: [
            'Acknowledge the financial strain first before presenting any retention or hardship option.',
            'Never promise fee waivers outside policy; present real hardship plans or a clean, respectful cancellation.',
          ],
        },
      },
    ],
  },
];

/** Look up a single pack by its stable id. Returns `undefined` if unknown. */
export function getScenarioPack(id: string): ScenarioPack | undefined {
  return SCENARIO_PACKS.find((pack) => pack.id === id);
}

// ── Import plan (admin "import pack → org") ──────────────────────────────────
//
// The admin import materialises a pack into org-scoped `job_titles` + `scenarios`
// rows. This is the pure, DB-free half — it derives the exact rows to write from
// a pack + an orgId, so the route stays a thin executor and the shaping logic is
// unit-testable without a live database. The write itself is idempotent on the
// pack/scenario `key` (see the route + `20260712120000_add_pack_provenance`),
// so re-importing a pack never duplicates and never clobbers an operator's
// later edits — the "freeze a pack for a client even if the public pack later
// improves" property the founder called for. `packVersion` is stamped on every
// row so drift from an improved public pack is detectable in a later slice.

/** The `job_titles` row an import materialises (org-scoped, pack-provenanced). */
export interface JobTitleImportRow {
  orgId: string;
  name: string;
  description: string;
  sourcePackId: string;
  packVersion: number;
}

/** A `scenarios` row an import materialises (org-scoped, pack-provenanced). */
export interface ScenarioImportRow {
  orgId: string;
  name: string;
  description: string;
  type: SimulationType;
  /** Full hidden-mechanic script — persona / objective / hints. Server-side only. */
  script: PackScenarioScript;
  sourcePackId: string;
  /** Stable per-scenario key — the idempotency key for re-import. */
  sourceScenarioKey: string;
  packVersion: number;
}

/** The complete set of rows a pack import writes into one org. */
export interface PackImportPlan {
  packId: string;
  packVersion: number;
  orgId: string;
  jobTitle: JobTitleImportRow;
  scenarios: ScenarioImportRow[];
}

/**
 * Derive the exact rows an "import this pack into my org" action must write.
 * Pure — no DB, no auth, no network. The route executes this plan with
 * `ON CONFLICT DO NOTHING` against the org-scoped provenance indexes, so the
 * result is idempotent on `(orgId, sourcePackId, sourceScenarioKey)`.
 *
 * @param pack  The starter pack to materialise.
 * @param orgId The org the rows belong to (never null — imports are tenant-scoped).
 */
export function buildPackImportPlan(pack: ScenarioPack, orgId: string): PackImportPlan {
  return {
    packId: pack.id,
    packVersion: PACK_CATALOG_VERSION,
    orgId,
    jobTitle: {
      orgId,
      name: pack.jobTitle.name,
      description: pack.jobTitle.description,
      sourcePackId: pack.id,
      packVersion: PACK_CATALOG_VERSION,
    },
    scenarios: pack.scenarios.map((s) => ({
      orgId,
      name: s.name,
      description: s.summary,
      type: s.type,
      script: s.script,
      sourcePackId: pack.id,
      sourceScenarioKey: s.key,
      packVersion: PACK_CATALOG_VERSION,
    })),
  };
}

// ── Upgrade plan (admin "upgrade a frozen pack → current catalog version") ────
//
// The deliberate, opt-in counterpart to the non-clobbering import. Import is
// frozen-by-default: re-importing never overwrites an operator's rows, so a pack
// materialised at version N stays at N even after the public catalog improves
// (the "freeze a pack for a client" property the founder called for). Upgrade is
// the escape hatch — an admin explicitly re-syncs an already-imported pack to
// the current catalog. This is the pure, DB-free half: given the current catalog
// pack + the org's stored provenanced scenario rows (their key + `pack_version`),
// it derives exactly which scenarios to UPDATE (stale — stored version older
// than the catalog), INSERT (added to the catalog since the import), leave
// UNCHANGED (already at the catalog version), or report as ORPHANED (removed
// from the catalog — reported, NEVER deleted, since the operator may still be
// running it). The route executes the plan; the shaping is unit-tested here.

/** One of the org's currently-stored, pack-provenanced scenario rows. */
export interface StoredPackScenario {
  sourceScenarioKey: string;
  /** The catalog version this row was last written at (`null` = pre-versioning). */
  packVersion: number | null;
}

/** What an upgrade will do to a single scenario. */
export type ScenarioUpgradeAction = 'update' | 'insert' | 'unchanged' | 'orphaned';

/** Per-scenario audit line for the upgrade preview. */
export interface ScenarioUpgradeItem {
  sourceScenarioKey: string;
  /** Trainee-facing name (from the catalog; the key itself for an orphaned row). */
  name: string;
  action: ScenarioUpgradeAction;
  /** The stored version (`null` for a fresh insert). */
  fromVersion: number | null;
  /** The version the row will be at after upgrade (unchanged for `unchanged`/`orphaned`). */
  toVersion: number | null;
}

/** The full set of writes + audit an upgrade performs for one org. */
export interface PackUpgradePlan {
  packId: string;
  /** The catalog version everything is being synced up to. */
  targetVersion: number;
  orgId: string;
  /** Stale rows to overwrite with the current content + bumped version. */
  toUpdate: ScenarioImportRow[];
  /** Catalog scenarios the org lacks — inserted (idempotent, same shape as import). */
  toInsert: ScenarioImportRow[];
  /** Keys already at the target version — no write. */
  unchangedKeys: string[];
  /** Stored keys no longer in the catalog — reported, never deleted. */
  orphanedKeys: string[];
  /** Full per-scenario audit, in catalog order then orphaned. */
  items: ScenarioUpgradeItem[];
}

/**
 * Derive the exact writes an "upgrade this imported pack to the current catalog
 * version" action must perform, plus a per-scenario audit for the preview. Pure
 * — no DB, no auth, no network.
 *
 * A stored scenario is **stale** (→ `update`) when its `packVersion` is `null`
 * (pre-versioning) or strictly less than {@link PACK_CATALOG_VERSION}; a stored
 * row already at or beyond the catalog version is left **unchanged** (never
 * downgraded). A catalog scenario with no stored row is an **insert**; a stored
 * row whose key has left the catalog is **orphaned** and only reported.
 *
 * @param pack   The current catalog pack to sync up to.
 * @param stored The org's currently-stored provenanced rows for this pack.
 * @param orgId  The org the rows belong to (imports/upgrades are tenant-scoped).
 */
export function buildPackUpgradePlan(
  pack: ScenarioPack,
  stored: readonly StoredPackScenario[],
  orgId: string,
): PackUpgradePlan {
  const target = PACK_CATALOG_VERSION;
  const storedByKey = new Map(stored.map((s) => [s.sourceScenarioKey, s]));
  const catalogKeys = new Set(pack.scenarios.map((s) => s.key));

  const toUpdate: ScenarioImportRow[] = [];
  const toInsert: ScenarioImportRow[] = [];
  const unchangedKeys: string[] = [];
  const items: ScenarioUpgradeItem[] = [];

  for (const s of pack.scenarios) {
    const row: ScenarioImportRow = {
      orgId,
      name: s.name,
      description: s.summary,
      type: s.type,
      script: s.script,
      sourcePackId: pack.id,
      sourceScenarioKey: s.key,
      packVersion: target,
    };
    const existing = storedByKey.get(s.key);
    if (!existing) {
      toInsert.push(row);
      items.push({ sourceScenarioKey: s.key, name: s.name, action: 'insert', fromVersion: null, toVersion: target });
    } else if (existing.packVersion == null || existing.packVersion < target) {
      toUpdate.push(row);
      items.push({ sourceScenarioKey: s.key, name: s.name, action: 'update', fromVersion: existing.packVersion, toVersion: target });
    } else {
      unchangedKeys.push(s.key);
      items.push({ sourceScenarioKey: s.key, name: s.name, action: 'unchanged', fromVersion: existing.packVersion, toVersion: existing.packVersion });
    }
  }

  const orphanedKeys: string[] = [];
  for (const s of stored) {
    if (!catalogKeys.has(s.sourceScenarioKey)) {
      orphanedKeys.push(s.sourceScenarioKey);
      items.push({ sourceScenarioKey: s.sourceScenarioKey, name: s.sourceScenarioKey, action: 'orphaned', fromVersion: s.packVersion, toVersion: s.packVersion });
    }
  }

  return { packId: pack.id, targetVersion: target, orgId, toUpdate, toInsert, unchangedKeys, orphanedKeys, items };
}

// ── Upgrade-preview presentation (admin dry-run surface) ──────────────────────
//
// Pure formatting for the "preview before you commit" step (R-062): the upgrade
// route already returns a per-scenario audit (`items`) + `counts` on a
// `{ dryRun: true }` call, but the operator had no way to SEE it — the admin tab
// fired a blind `confirm()`. These helpers turn the audit into felt copy so the
// preview panel stays free of business logic (and is unit-tested, not JSX-buried).
// No DB, no network, Worker-safe.

/** The per-scenario drift counts returned by the dry-run upgrade. */
export interface UpgradePreviewCounts {
  update: number;
  insert: number;
  unchanged: number;
  orphaned: number;
}

/** A trainee-neutral verb + swatch class for one audit action (drives the badge). */
export function upgradeActionLabel(action: ScenarioUpgradeAction): { label: string; cls: string } {
  switch (action) {
    case 'update':
      return { label: 'Update', cls: 'bg-amber-900/40 text-amber-300 border-amber-700/50' };
    case 'insert':
      return { label: 'Add', cls: 'bg-emerald-900/40 text-emerald-300 border-emerald-700/50' };
    case 'orphaned':
      return { label: 'Retired (kept)', cls: 'bg-slate-700/60 text-slate-300 border-slate-600' };
    case 'unchanged':
    default:
      return { label: 'Unchanged', cls: 'bg-slate-800/60 text-slate-400 border-slate-700' };
  }
}

/**
 * One operator-facing sentence summarising an upgrade preview — what the commit
 * will actually do. Copy follows the org rule (no "AI"). Returns the no-op line
 * when nothing would change so the operator can safely dismiss the preview.
 */
export function summarizeUpgradeCounts(counts: UpgradePreviewCounts): string {
  const parts: string[] = [];
  if (counts.update > 0) parts.push(`${counts.update} to update`);
  if (counts.insert > 0) parts.push(`${counts.insert} to add`);
  if (parts.length === 0) {
    return counts.orphaned > 0
      ? `Nothing to sync — ${counts.orphaned} retired scenario${counts.orphaned === 1 ? '' : 's'} will be kept in place.`
      : 'Already up to date — nothing would change.';
  }
  const orphanNote =
    counts.orphaned > 0
      ? `; ${counts.orphaned} retired scenario${counts.orphaned === 1 ? '' : 's'} left in place`
      : '';
  return `${parts.join(', ')}${orphanNote}. Scenarios you authored are never touched.`;
}

// ── Per-pack import status (admin "Scenario Packs" surface) ───────────────────
//
// The read the admin workspace needs to turn the pack machinery into a felt
// operator control: for every catalog pack, is it imported into this org, and is
// an opt-in upgrade (R-054) available? Import (R-047) and upgrade (R-054) are
// write routes; without this the UI would have to probe each write path to know
// which action to offer. Pure — no DB, no auth, no network — so the route stays a
// thin org-scoped read over `computePackStatus`.

/** An org's import state for a single pack — drives the admin packs surface. */
export type PackImportState = 'not_imported' | 'up_to_date' | 'upgrade_available';

/** One pack's import status for an org (the surface reads a list of these). */
export interface PackStatus {
  packId: string;
  packName: string;
  vertical: string;
  /** The role the pack trains (materialises into a `job_titles` row on import). */
  role: string;
  /** The catalog version this status was computed against. */
  catalogVersion: number;
  state: PackImportState;
  /** How many of the org's scenario rows are provenanced to this pack (0 = not imported). */
  importedScenarioCount: number;
  /** How many scenarios the catalog pack currently defines. */
  catalogScenarioCount: number;
  /**
   * How the opt-in upgrade (R-054) would re-sync this pack, when imported. All
   * zero (and state `up_to_date`) when nothing is stale or newly added.
   */
  drift: { update: number; insert: number; unchanged: number; orphaned: number };
}

/**
 * Derive an org's import status for a single pack from its stored,
 * pack-provenanced scenario rows (their key + `pack_version`). Pure — no DB, no
 * auth, no network. Carries NO hidden mechanics (no `script`): only import
 * bookkeeping.
 *
 * `not_imported` when the org holds no rows for the pack. Otherwise the drift is
 * derived by {@link buildPackUpgradePlan}: `upgrade_available` when any scenario
 * is stale (older `pack_version`) or newly added to the catalog, else
 * `up_to_date`. Orphaned rows alone do NOT force an upgrade — they are reported
 * for awareness but the upgrade never deletes them, so a pack that only has
 * orphans (a scenario dropped from the catalog) is still `up_to_date`.
 *
 * @param pack   The current catalog pack.
 * @param stored The org's stored provenanced rows for this pack (empty = not imported).
 * @param orgId  The org the rows belong to (status is tenant-scoped).
 */
export function computePackStatus(
  pack: ScenarioPack,
  stored: readonly StoredPackScenario[],
  orgId: string,
): PackStatus {
  const base = {
    packId: pack.id,
    packName: pack.name,
    vertical: pack.vertical,
    role: pack.jobTitle.name,
    catalogVersion: PACK_CATALOG_VERSION,
    catalogScenarioCount: pack.scenarios.length,
  };
  if (stored.length === 0) {
    return {
      ...base,
      state: 'not_imported',
      importedScenarioCount: 0,
      drift: { update: 0, insert: 0, unchanged: 0, orphaned: 0 },
    };
  }
  const plan = buildPackUpgradePlan(pack, stored, orgId);
  const drift = {
    update: plan.toUpdate.length,
    insert: plan.toInsert.length,
    unchanged: plan.unchangedKeys.length,
    orphaned: plan.orphanedKeys.length,
  };
  const state: PackImportState =
    drift.update > 0 || drift.insert > 0 ? 'upgrade_available' : 'up_to_date';
  return { ...base, state, importedScenarioCount: stored.length, drift };
}

// ── Modality / cost profile ──────────────────────────────────────────────────
//
// A lightweight, pure read of what a pack costs to *run* (founder note on the
// #55 import slice: "carry a lightweight modality/cost profile into the admin
// import path — expected turn count, voice/phone latency risk, whether the
// scenario needs interruption handling — so operators understand why two
// scenarios can look similar in the catalog but behave very differently in live
// training"). Surfaced on the import preview/response so an operator sees the
// operational shape before committing a pack to a client workspace.

/** Coarse latency risk of running a pack, driven by its heaviest modality. */
export type PackLatencyRisk = 'low' | 'medium' | 'high';

/** Per-difficulty rough turn estimate — a planning heuristic, not a guarantee. */
const ESTIMATED_TURNS: Record<ScenarioDifficulty, number> = { easy: 4, medium: 6, hard: 8 };

/** The operational shape of a pack — how it behaves in live training. */
export interface PackModalityProfile {
  totalScenarios: number;
  /** Scenario counts per practice modality. */
  byModality: Record<SimulationType, number>;
  /**
   * Coarse latency risk of the pack's heaviest channel: PHONE (real carrier
   * round-trip) → high, VOICE (browser speech) → medium, CHAT-only → low.
   */
  latencyRisk: PackLatencyRisk;
  /**
   * True when the pack contains a real-time voice channel (VOICE or PHONE) — the
   * trainee can talk over the customer, so the run needs interruption handling.
   */
  needsInterruptionHandling: boolean;
  /** Rough total turn count across the pack (sum of the per-difficulty estimate). */
  estimatedTurnsTotal: number;
  /** One-line operator-facing summary of the above. */
  note: string;
}

/**
 * Compute the pure {@link PackModalityProfile} for a pack. No DB, no network.
 */
export function packModalityProfile(pack: ScenarioPack): PackModalityProfile {
  const byModality: Record<SimulationType, number> = { CHAT: 0, VOICE: 0, PHONE: 0 };
  let estimatedTurnsTotal = 0;
  for (const s of pack.scenarios) {
    byModality[s.type] += 1;
    estimatedTurnsTotal += ESTIMATED_TURNS[s.script.difficulty];
  }
  const latencyRisk: PackLatencyRisk =
    byModality.PHONE > 0 ? 'high' : byModality.VOICE > 0 ? 'medium' : 'low';
  const needsInterruptionHandling = byModality.PHONE > 0 || byModality.VOICE > 0;
  const channels = (['CHAT', 'VOICE', 'PHONE'] as SimulationType[])
    .filter((m) => byModality[m] > 0)
    .join(' + ');
  const note = needsInterruptionHandling
    ? `${pack.scenarios.length} scenarios (${channels}); real-time voice present — expect interruption handling and ${latencyRisk} latency.`
    : `${pack.scenarios.length} scenarios (${channels}); text-only — low latency, no interruption handling.`;
  return {
    totalScenarios: pack.scenarios.length,
    byModality,
    latencyRisk,
    needsInterruptionHandling,
    estimatedTurnsTotal,
    note,
  };
}

// ── Public catalog (hidden-mechanic-safe) ────────────────────────────────────

/** A single scenario as exposed on the public catalog — never carries `script`. */
export interface PublicPackScenario {
  key: string;
  name: string;
  summary: string;
  difficulty: ScenarioDifficulty;
  type: SimulationType;
}

/** A single pack as exposed on the public catalog. */
export interface PublicScenarioPack {
  id: string;
  vertical: string;
  name: string;
  description: string;
  /** The role this pack trains (name only). */
  role: string;
  /** How many scenarios the pack contains. */
  scenarioCount: number;
  /** Distinct difficulties present, in `easy → medium → hard` order. */
  difficulties: ScenarioDifficulty[];
  /** Distinct practice modalities present. */
  modalities: SimulationType[];
  /** Per-scenario summaries — no persona, objective, or hints. */
  scenarios: PublicPackScenario[];
}

/** The serialisable payload returned by `GET /api/scenario-packs`. */
export interface PublicPackCatalog {
  version: number;
  packCount: number;
  packs: PublicScenarioPack[];
}

const DIFFICULTY_ORDER: readonly ScenarioDifficulty[] = ['easy', 'medium', 'hard'];

/**
 * Build the public, hidden-mechanic-safe catalog for the operator-facing
 * `/library` surface and `GET /api/scenario-packs`. Deliberately strips every
 * scenario `script` (persona / objective / hints) — the same hidden-mechanic
 * boundary the Phase-2 scenario sanitizer enforces (R-021). What remains is a
 * sales/browse view: pack pitch, role, difficulty + modality mix, and a
 * non-revealing per-scenario summary.
 */
export function getPublicPackCatalog(): PublicPackCatalog {
  const packs = SCENARIO_PACKS.map((pack) => {
    const difficulties = DIFFICULTY_ORDER.filter((d) =>
      pack.scenarios.some((s) => s.script.difficulty === d),
    );
    const modalities = Array.from(new Set(pack.scenarios.map((s) => s.type)));
    return {
      id: pack.id,
      vertical: pack.vertical,
      name: pack.name,
      description: pack.description,
      role: pack.jobTitle.name,
      scenarioCount: pack.scenarios.length,
      difficulties,
      modalities,
      scenarios: pack.scenarios.map((s) => ({
        key: s.key,
        name: s.name,
        summary: s.summary,
        difficulty: s.script.difficulty,
        type: s.type,
      })),
    };
  });
  return {
    version: PACK_CATALOG_VERSION,
    packCount: packs.length,
    packs,
  };
}
