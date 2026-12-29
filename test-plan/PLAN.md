# XPElevator — Complete Test Plan

Built 2026-12-27 against `main` @ 34073280cbc9 (PR #358). Prod `/api/health` commit = 34073280cbc9 (GET 2026-12-27). Plan builder: capped Sonnet; READ-ONLY on repo; only GET curls of public pages. No suites run. Statuses are NOT RUN unless a dated receipt is shown.

## 1. Summary

- Flows: 20 (F1–F20). Cases: 279. Founder-door cases: 55. UNBUILT-gap cases: 12. UNVERIFIED-marked cases: 13.
- By driver: API 117, D1 16, code 92, device 10, web 43
- By cost: CHEAP 14, FREE 180, MONEY 12, STAGE 72
- PROD receipts today (2026-12-27, GET curl only): 18 PASS, 1 FAIL, rest NOT RUN. STAGING: all NOT RUN. Staging target = the per-deploy preview (`wrangler pages deploy --branch=verify-preview`, URL parsed from deploy output or the alias `verify-preview.${CF_PROJECT}.pages.dev`, `.github/workflows/deploy.yml:646-654`); seeded test org and test-mode Stripe on it are UNVERIFIED (case F19-14).
- Case ids are `F<flow>-<nn>`; `cases.csv` is the machine source; this file renders the same ids.

### Confab dependency note
The 5-seat confab (`~/second-brain/corpus/teams/xpelevator-2026-12-27/xpelevator-review-and-maximization-confab.md`) was written against `f8e374f`. Branch `feat/confab-fixes-and-maximization` is NOT present in this checkout (no remote ref). Its P0 fixes (#349 empty-stream fallback, magic-link/Google auth, Stripe wholesale, Practitioner pack, sandbox, signed invites) are ALREADY in main via #358 and live (prod commit matches), so cases in F1, F2, F9, F10, F11, F15 test MAIN, not the branch. Items the confab asked for that are NOT in main: replay-from-turn, certificates, /challenge, CODEOWNERS, corpus docs, Neon→R640 migration, R-120 gateway; these are tracked as UNBUILT cases (F7, F19, F20) and must not be marked FAIL. If the branch holds commits beyond #358, UNVERIFIED which cases depend on it.

### Live findings today (receipts)
- **FAIL F6-01** `/api/health` telephony `connectionId:false, webhookUrl:false` (publicKey/apiKey true): real PSTN practice is not provisioned in prod. Re-read `src/lib/telnyx.ts:108` — the block is computed from env, so this is a product/config gap, not a plan defect.
- Plan-level observations (code-read, not yet run): sandbox and magic-link have no entry in `PUBLIC_RATE_LIMITS` (default 120/min/IP, `src/lib/rate-limit.ts:54-57`); production magic-link without `RESEND_API_KEY` returns `ok:true` with nothing sent (`src/app/api/auth/magic-link/route.ts:131`); magic-link tokens are stateless so replayable for 15 min (`src/lib/magic-link.ts:2`); the invite token has no confirmed redeemer (F11-08).

### Founder rulings used as requirements
Re-grepped 2026-12-27 (`grep -il xpelevator` over every memory file dated 2026-12-13..12-27): NO file dated 12-13 or later names xpelevator (CHECK D6 says three do; I counted 0 matches in each of `feedback_always_be_testing_2026-12-17.md`, `feedback_ambiguous_yes_is_not_a_public_go_2026-12-18.md`, `feedback_no_battleship_enumerate_coverage_2026-12-20.md`). Xpelevator-named rulings: `feedback_channel_first_vending_machine.md` (channel-first; no retail), `project_xpelevator_audit_and_hardening_2026-07-26.md`, `project_xpelevator_secrets_provisioned_2026-08-17.md`. General 12-13+ rulings applied as requirements (first 14 lines incl. rule text read; the "How to apply" tails were not all read): `feedback_always_be_testing_2026-12-17.md` (proofs re-run after every deploy), `feedback_no_battleship_enumerate_coverage_2026-12-20.md` (enumerate the build; decide two-way calls; see F19-14, F20-12 added), `feedback_cohesive_holistic_mature_2026-12-20.md`, `feedback_ambiguous_yes_is_not_a_public_go_2026-12-18.md` (no public promise on an ambiguous yes), `feedback_no_test_dial_caps_2026-12-21.md` (no daily dial cap on owned-line test runners; see F6-25: spend approval is for provisioning/number, not a per-day cap). Considered and not applied: `feedback_telnyx_filing_minimal_2026-12-25.md` (applies only to the 10DLC filing text when the founder provisions Telnyx; no xpelevator case tests filing copy); `feedback_pro_bar_before_founder_sees_it_2026-12-18.md` (applies to what is sent to the founder, i.e. this plan's founder-door list: kept short and cited); `feedback_start_from_founder_tools_verify_claims_2026-12-24.md` (honoured: every claim re-read against code or marked UNVERIFIED).

## F1 — Public landing + zero-login 60-second sandbox
Sources: docs/VISION.md; confab seat 4/5; PR #358; src/app/page.tsx

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F1-01 | GET / renders 200 with sandbox above the fold, no login | 200; SandboxChallenge present; scenarios angry-churn/price-shock/skeptical-client listed | web | FREE | no | PASS 2026-12-27 (GET curl) / 200 | NOT RUN | src/app/page.tsx:97; src/lib/sandbox.ts:15; src/lib/sandbox.ts:399 |
| F1-02 | Sandbox POST: one full 3-turn run ends with a scorecard | after SANDBOX_MAX_TURNS=3 user turns response carries a /10 scorecard + turning-point tip | API | FREE | no | NOT RUN | NOT RUN | `src/lib/sandbox.ts:11`, `src/lib/sandbox.ts:521`, `src/app/api/sandbox/route.ts:32` |
| F1-03 | Sandbox reply: Groq reply used when available, deterministic fallback otherwise; persona-consistent | With GROQ_API_KEY set and Groq up: reply = trimmed Groq completion (SANDBOX_MODEL, max_tokens 160). With key missing or Groq error/empty content: reply = getDeterministicSandboxReply(scenarioId, turn-1, msg), same input -> same reply, still HTTP 200. Cost is NOT free: each live turn spends LLM tokens | code | FREE (fallback path) / LLM-SPEND (live path) | no | NOT RUN | `src/lib/sandbox.ts:424`, `src/app/api/sandbox/route.ts:32` | `src/app/api/sandbox/route.ts:118-120`, `src/app/api/sandbox/route.ts:95`, `src/app/api/sandbox/route.ts:98-107`, `src/app/api/sandbox/route.ts:118-120`, `src/lib/sandbox.ts:424` |
| F1-04 | Sandbox rejects invalid scenarioId | 400 'Invalid scenarioId' | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/sandbox/route.ts:50`, `src/lib/sandbox.ts:391` |
| F1-05 | Sandbox rejects empty / non-string message | 400 'Message must be a non-empty string' / 'Message cannot be empty' | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/sandbox/route.ts:54`, `src/app/api/sandbox/route.ts:59` |
| F1-06 | Sandbox rejects message > 800 chars and history > 6 messages | 400 | API | FREE | no | NOT RUN | NOT RUN | `src/lib/sandbox.ts:12`, `src/lib/sandbox.ts:13`, `src/app/api/sandbox/route.ts:64`, `src/app/api/sandbox/route.ts:72` |
| F1-07 | Sandbox rejects invalid JSON body | 400 'Invalid JSON body' | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/sandbox/route.ts:40`, `src/app/api/sandbox/route.ts:44` |
| F1-08 | GET /api/sandbox is not served | 405 (only POST exported) | API | FREE | no | PASS 2026-12-27 (GET curl) GET /api/sandbox 405 | NOT RUN | `src/app/api/sandbox/route.ts:32` |
| F1-09 | Sandbox is anonymous-reachable through middleware | POST without session is not 401 | API | FREE | no | NOT RUN | NOT RUN | `src/middleware.ts:35`, `src/middleware.ts:82` |
| F1-10 | Sandbox per-IP rate limit actually bites | >limit POSTs per window from one IP -> 429. NOTE: no 'sandbox' key in PUBLIC_RATE_LIMITS so the DEFAULT 120/min budget applies; confirm intended | API | STAGE | no | NOT RUN | NOT RUN | src/app/api/sandbox/route.ts:33; src/lib/rate-limit.ts:54; src/lib/rate-limit.ts:130 |
| F1-11 | Sandbox scenarios expose no hidden hints/objective beyond public shape | getPublicSandboxScenarios returns public fields only | code | FREE | no | NOT RUN | NOT RUN | `src/lib/sandbox.ts:399`, `src/lib/sandbox.ts:416` |
| F1-12 | Shareable score text after scorecard | scorecard offers share text that carries score, no PII | web | FREE | no | NOT RUN | NOT RUN | `src/components/SandboxChallenge.tsx:36`, `src/components/SandboxChallenge.tsx:54` |
| F1-13 | Sandbox CTA routes visitor to operator sign-up ('under your logo') | CTA links to /auth/signin or /operator intent; no dead link | web | FREE | no | NOT RUN | NOT RUN | `src/app/page.tsx:18`, `src/app/page.tsx:26` |
| F1-14 | Homepage has vertical entry cards to /practitioner /sales /cx | 3 hrefs present and resolve 200 | web | FREE | no | PASS 2026-12-27 (GET curl) /practitioner,/sales,/cx 200 | NOT RUN | `src/app/page.tsx:18`, `src/app/page.tsx:26`, `src/app/page.tsx:34` |
| F1-15 | Guest mobile viewport usability (390px) of sandbox | no horizontal scroll; send button reachable; keyboard Enter submits | device | FREE | no | NOT RUN | NOT RUN | src/components/SandboxChallenge.tsx:246 (Enter key); src/components/SandboxChallenge.tsx:257 (submit button); horizontal scroll at 390px UNVERIFIED (device) |
| F1-16 | UI test home-page passes in CI | tests/ui/home-page.test.tsx green on main | code | FREE | no | NOT RUN | NOT RUN | tests/ui/home-page.test.tsx:65 |
| F1-17 | Confab 'zero-login' hypothesis: visitor->first-sim conversion measured | PostHog event for sandbox start/finish exists (UNVERIFIED: only session_scored seen) | code | FREE | no | NOT RUN | NOT RUN | src/lib/posthog.ts:46 |
| F1-18 | Sandbox LLM spend/abuse bound (unauthenticated route calls Groq every turn) | Each run is capped at SANDBOX_MAX_TURNS=3 turns (src/lib/sandbox.ts:11; over-limit -> 400 'Sandbox challenge is limited to 3 turns', src/app/api/sandbox/route.ts:82); route is rate-limited by enforceRateLimit(request,'sandbox') (src/app/api/sandbox/route.ts:33-34) which falls to DEFAULT_RATE_LIMIT 120 req/60s per IP (src/lib/rate-limit.ts:60; no 'sandbox' override found) -> 121st request in a window returns the limiter response (429). Worst case per IP-minute = 120 Groq calls x max_tokens 160. Founder to decide if a tighter 'sandbox' limit or key-required gate is wanted (candidate gap; no live load run) | code | FREE | no | NOT RUN | NOT RUN | `src/app/api/sandbox/route.ts:33-34`, `src/app/api/sandbox/route.ts:82`, `src/lib/sandbox.ts:11`, `src/lib/rate-limit.ts:60` |

## F2 — Sign-in and identity (magic link, Google, GitHub, credentials lockout)
Sources: confab P0 'front door'; docs/USER_GUIDE.md:36; docs/REQUIREMENTS.md:80

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F2-01 | Sign-in page renders with email, Google, GitHub controls | 200; magic-link form + Google + GitHub buttons | web | FREE | no | PASS 2026-12-27 (GET curl) /auth/signin 200 | NOT RUN | `src/app/auth/signin/page.tsx:88`, `src/app/auth/signin/page.tsx:116`, `src/app/auth/signin/page.tsx:122` |
| F2-02 | Magic-link POST valid email -> 200 ok:true (no existence leak) | same body whether or not account exists | API | STAGE | yes | NOT RUN | NOT RUN | `src/app/api/auth/magic-link/route.ts:121`, `src/app/api/auth/magic-link/route.ts:131` |
| F2-03 | Magic-link POST invalid email -> 400 | 'Please enter a valid email address.' | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/auth/magic-link/route.ts:35` |
| F2-04 | Magic-link token TTL is 15 min and HMAC verified constant-time | expired/tampered token rejected | code | FREE | no | NOT RUN | NOT RUN | `src/lib/magic-link.ts:8`, `src/lib/magic-link.ts:100` |
| F2-05 | Magic-link token binds to the email | token for A cannot sign in B | code | FREE | no | NOT RUN | NOT RUN | `src/lib/magic-link.ts:73`, `src/lib/magic-link.ts:100` |
| F2-06 | Magic-link is single-use? (stateless HMAC: replay within 15 min) | DOCUMENT: token replayable until expiry; decide if acceptable (OWASP Forgot-Password cheat sheet says single-use) | code | FREE | yes | NOT RUN | NOT RUN | src/lib/magic-link.ts:100; src/lib/magic-link.ts:100 |
| F2-07 | Prod without RESEND_API_KEY: route returns ok:true but sends nothing | user sees success but gets no email (silent failure) - verify RESEND_API_KEY set in prod | API | STAGE | yes | NOT RUN | NOT RUN | src/app/api/auth/magic-link/route.ts:63; src/app/api/auth/magic-link/route.ts:131 |
| F2-08 | Dev preview URL is never returned in production | devPreviewUrl only when NODE_ENV!=='production' | code | FREE | no | NOT RUN | NOT RUN | `src/app/api/auth/magic-link/route.ts:125`, `src/app/api/auth/magic-link/route.ts:126` |
| F2-09 | Resend failure -> 502 with generic message | 502 and no token echoed | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/auth/magic-link/route.ts:110`, `src/app/api/auth/magic-link/route.ts:117` |
| F2-10 | Magic-link per-IP rate limit (email-bomb guard) | 429 over budget; NOTE no 'magic-link' key in PUBLIC_RATE_LIMITS -> default 120/min per IP may be too loose for outbound email | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/auth/magic-link/route.ts:19`, `src/lib/rate-limit.ts:54` |
| F2-11 | Magic-link sign-in creates user; intent=operator creates org + ADMIN | new email with intent=operator -> org '<name>'s Workspace' + role ADMIN; otherwise MEMBER | D1 | STAGE | no | NOT RUN | NOT RUN | `src/auth.ts:76`, `src/auth.ts:93`, `src/auth.ts:107` |
| F2-12 | Magic-link ADMIN bootstrap abuse: anyone with an inbox becomes ADMIN of own org only | new ADMIN has orgId of their NEW org, never an existing org | code | FREE | no | NOT RUN | NOT RUN | `src/auth.ts:90`, `src/auth.ts:93` |
| F2-13 | Token in URL query (?email&token) auto-verifies and is stripped from history | signIn('magic-link') fires once; URL cleaned; no Referer leak to third parties | web | FREE | no | NOT RUN | NOT RUN | `src/app/auth/signin/page.tsx:57`, `next.config.ts:50` |
| F2-14 | Google OAuth present only when AUTH_GOOGLE_ID/SECRET configured | provider list conditional | code | FREE | yes | NOT RUN | NOT RUN | `src/auth.ts:31`, `src/auth.ts:34` |
| F2-15 | Google OAuth full round-trip in prod | consent -> callback -> session; DB user upserted | web | STAGE | yes | NOT RUN | NOT RUN | `src/auth.ts:219`, `src/auth.ts:221` |
| F2-15 | Google OAuth full round-trip in prod | consent -> callback -> session; DB user upserted | web | STAGE | yes | NOT RUN | `src/auth.ts:34`, `src/auth.ts:219` | src/auth.ts:219; src/auth.ts:221 |
| F2-17 | Dev Credentials provider is excluded in production | no credentials sign-in on prod unless AUTH_CREDENTIALS_ENABLED=true | code | FREE | no | NOT RUN | NOT RUN | `src/auth.ts:132`, `src/auth.ts:141`, `src/auth.ts:169` |
| F2-18 | DISABLE_AUTH backdoor retired | no env flag yields synthetic ADMIN | code | FREE | no | NOT RUN | NOT RUN | `docs/REQUIREMENTS.md:110`, `src/lib/auth-api.ts:51` |
| F2-19 | JWT carries role + orgId; role re-read from DB each API call | demoted user loses ADMIN on next call | code | FREE | no | NOT RUN | NOT RUN | `src/auth.ts:242`, `src/lib/auth-api.ts:51` |
| F2-20 | Unauth /sessions /admin /operator redirect to sign-in | 307 to /auth/signin | web | FREE | no | PASS 2026-12-27 (GET curl) /sessions,/admin,/operator 307 | NOT RUN | `src/middleware.ts:95`, `src/middleware.ts:121` |
| F2-21 | Unauth /api/* (non-public) returns 401 JSON, not redirect | 401 for /api/scenarios and /api/me | API | FREE | no | PASS 2026-12-27 (GET curl) /api/scenarios 401, /api/me 401 | NOT RUN | `src/middleware.ts:95`, `docs/REQUIREMENTS.md:30` |
| F2-22 | Public prefix allow-list limited to /api/auth and /api/branding | no other subpath becomes public by prefix | code | FREE | no | NOT RUN | NOT RUN | src/middleware.ts:60; src/middleware.ts:82; tests/unit/middleware.test.ts:23 |
| F2-23 | Sign-out clears session | post sign-out /api/me -> 401 | web | STAGE | no | NOT RUN | NOT RUN | `src/auth.ts:204` |
| F2-24 | Sign-in page copy-clean and keyboard focusable | no standalone 'AI'; primary control focusable | web | FREE | no | NOT RUN | NOT RUN | e2e/smoke.spec.ts:76; tests/ui/signin-branding.test.tsx:66 |

## F3 — Operator onboarding and workspace (/operator)
Sources: docs/REQUIREMENTS.md:77-92 (R-040,R-048,R-051-R-053); feedback_channel_first_vending_machine.md

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F3-01 | GET /api/me returns caller identity + org context + modalities | 200 for authed; 401 anon | API | FREE | no | PASS 2026-12-27 (GET curl) /api/me anon 401 | NOT RUN | `docs/REQUIREMENTS.md:88`, `src/lib/self-context.ts:147` |
| F3-02 | STANDALONE admin can self-promote to OPERATOR | org kind flips; audit row written | API | STAGE | no | NOT RUN | NOT RUN | docs/REQUIREMENTS.md:89; src/lib/operator-workspace.ts:43 |
| F3-03 | Operator creates a CLIENT org beneath itself | POST /api/orgs/[id]/clients -> new org parentOrgId=operator | API | STAGE | no | NOT RUN | NOT RUN | `src/app/operator/page.tsx:227`, `docs/REQUIREMENTS.md:85` |
| F3-04 | Operator lists own clients only | GET clients scoped to parent | API | STAGE | no | NOT RUN | NOT RUN | `src/app/operator/page.tsx:205`, `src/lib/org-hierarchy.ts:31` |
| F3-05 | Non-operator cannot create client orgs | 403 | API | STAGE | no | NOT RUN | NOT RUN | `src/lib/org-hierarchy.ts:31` |
| F3-06 | Operator renames / re-plans / deletes a CLIENT org | PUT/DELETE guarded by canSetOrgPlan / canDeleteOrg | API | STAGE | no | NOT RUN | NOT RUN | `src/app/operator/page.tsx:441`, `src/app/operator/page.tsx:474`, `src/app/operator/page.tsx:503`, `src/lib/org-hierarchy.ts:113`, `src/lib/org-hierarchy.ts:149` |
| F3-07 | Operator cannot set a plan it has not bought (plan escalation) | client plan set bounded by canSetOrgPlan | code | FREE | no | NOT RUN | NOT RUN | `src/lib/org-hierarchy.ts:113` |
| F3-08 | Operator branding editor loads and saves | GET/PUT /api/orgs/[id]/branding; invalid color -> 400 | API | STAGE | no | NOT RUN | NOT RUN | src/app/operator/page.tsx:910; src/app/operator/page.tsx:946; src/lib/branding-form.ts:46 |
| F3-09 | Operator workspace 3-step wizard (confab Jobs): name/brand -> pack -> seats+invite | UNBUILT: confab asks for a 3-step wizard; current page is a multi-section workspace | web | FREE | no | NOT RUN | NOT RUN | `src/app/operator/page.tsx:83` |
| F3-10 | Platform-admin vs tenant-admin split on /api/orgs/* | only isPlatformAdmin crosses tenants | code | FREE | no | NOT RUN | NOT RUN | `src/lib/org-hierarchy.ts:57`, `src/lib/org-hierarchy.ts:80` |
| F3-11 | Operator page UI test | tests/ui/operator-page.test.tsx green | code | FREE | no | NOT RUN | NOT RUN | tests/ui/operator-page.test.tsx:61 |
| F3-12 | End-to-end operator journey: sign up -> brand -> import pack -> buy seats -> invite client trainee -> trainee runs sim -> operator pulls report | every hop works on staging with test-mode Stripe | web | MONEY | yes | NOT RUN | NOT RUN | `src/app/operator/page.tsx:83`, `src/app/api/billing/checkout/route.ts:17` |

## F4 — Trainee chat simulation (job -> scenario -> chat -> end -> score)
Sources: docs/USER_GUIDE.md:97-180; R-001,R-030-R-034

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F4-01 | GET /api/jobs lists job titles scoped to org + null-org | 200 authed; embedded scenarios/criteria org-scoped | API | FREE | no | NOT RUN | NOT RUN | `docs/REQUIREMENTS.md:33`, `src/app/simulate/page.tsx:33` |
| F4-02 | Scenario list never returns script (hints/objective/persona) to non-admin | no hints/customerObjective in body | API | FREE | no | NOT RUN | NOT RUN | `docs/REQUIREMENTS.md:31`, `src/lib/scenario-safety.ts:27`, `src/lib/scenario-safety.ts:52` |
| F4-03 | POST /api/simulations creates session (CHAT) | 201/200 with sessionId; job+scenario required | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/simulations/route.ts:23`, `src/app/simulate/page.tsx:87` |
| F4-04 | simulations 400 without jobTitleId/scenarioId | 400 | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/simulations/route.ts:33` |
| F4-05 | simulations 404 unknown scenario | 404 | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/simulations/route.ts:66` |
| F4-06 | simulations 403 scenario of another org | 403 | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/simulations/route.ts:72` |
| F4-07 | simulations 403 MODALITY_LOCKED when plan lacks VOICE/PHONE | 403 code per tier | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/simulations/route.ts:81`, `src/app/api/simulations/route.ts:90`, `src/lib/plans.ts:127` |
| F4-08 | Daily session cap MAX_SESSIONS_PER_DAY=100 | 101st session/day refused | API | STAGE | no | NOT RUN | NOT RUN | `src/lib/limits.ts:27` |
| F4-09 | [START] opens conversation; customer opening line streams (SSE) | first assistant message persisted; SSE done event | API | CHEAP | no | NOT RUN | NOT RUN | src/app/api/chat/route.ts:37; src/app/api/chat/route.ts:124; src/lib/opening-line.ts:32 |
| F4-10 | Turn: trainee message -> streamed customer reply | SSE chunks then done; timing emitted | API | CHEAP | no | NOT RUN | NOT RUN | `src/app/api/chat/route.ts:37`, `docs/REQUIREMENTS.md:94` |
| F4-11 | Turn throttle: second turn < 1500 ms -> 429 | 'Too many messages — slow down' | API | CHEAP | no | NOT RUN | NOT RUN | `src/lib/limits.ts:24`, `src/lib/limits.ts:117`, `src/app/api/chat/route.ts:143` |
| F4-12 | [START]/[END] exempt from throttle | END right after a reply still closes+scores | API | CHEAP | no | NOT RUN | NOT RUN | src/app/api/chat/route.ts:137; src/lib/limits.ts:178 |
| F4-13 | Message > 2000 chars refused | 400 | API | FREE | no | NOT RUN | NOT RUN | `src/lib/limits.ts:17`, `src/app/api/chat/route.ts:60` |
| F4-14 | Missing sessionId/content -> 400 | 400 | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/chat/route.ts:53` |
| F4-15 | Post to COMPLETED session -> 400 'Session is already closed' | 400 | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/chat/route.ts:111` |
| F4-16 | Chat POST on another user's session -> 403; unknown -> 404 | 403/404 | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/chat/route.ts:100`, `src/app/api/chat/route.ts:106` |
| F4-17 | Anon POST /api/chat -> 401 not 500 | 401 | API | FREE | no | NOT RUN | NOT RUN | src/app/api/chat/route.ts:382; src/app/api/chat/route.ts:44 |
| F4-18 | Conversation context windowed to 24 messages | long sessions do not blow token budget | code | FREE | no | NOT RUN | NOT RUN | `src/lib/limits.ts:198`, `src/lib/limits.ts:220` |
| F4-19 | Customer emotional state fixed per session (deterministic) | same mood across turns | code | FREE | no | NOT RUN | NOT RUN | docs/REQUIREMENTS.md:51; src/lib/ai.ts:111 |
| F4-20 | One coherent customer name (persona-owned) | no second name injected | code | FREE | no | NOT RUN | NOT RUN | docs/REQUIREMENTS.md:52; src/lib/ai.ts:135 |
| F4-21 | Lightly configured scenario falls back field-by-field | partial script keeps set fields | code | FREE | no | NOT RUN | NOT RUN | `docs/REQUIREMENTS.md:55`, `src/lib/scenario-safety.ts:27` |
| F4-22 | Turn-speed badge shows chat TTFT | badge visible in chat UI | web | CHEAP | no | NOT RUN | NOT RUN | docs/REQUIREMENTS.md:97; tests/ui/chat-interface-behavior.test.tsx:74 (UNVERIFIED: no TTFT/turn-speed badge test found in this file by grep -i "ttft\|badge"; claim has no cite) |
| F4-23 | GET /api/chat?sessionId returns transcript to owner/same-org admin only | 200 owner; 403 cross-tenant incl ?stream=true | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/chat/route.ts:438`, `src/app/api/chat/route.ts:465`, `src/app/api/chat/route.ts:470` |
| F4-24 | Chat does not re-check modality per turn (gate is at session create) | DOCUMENT: confab P0 'wire tierUnlocksModality into chat' is satisfied at /api/simulations; confirm a downgraded org's open VOICE session keeps spending | code | FREE | yes | NOT RUN | NOT RUN | `src/app/api/simulations/route.ts:81`, `src/app/api/chat/route.ts:44` |
| F4-25 | Chat UI a11y (labels, live region) + behavior tests | tests/ui chat-interface-a11y green | code | FREE | no | NOT RUN | NOT RUN | tests/ui/chat-interface-a11y.test.tsx:69; tests/ui/use-chat-session.test.tsx:116 |
| F4-26 | Canary: a real chat session completes with non-null score | 6-hourly canary green | API | CHEAP | no | NOT RUN | NOT RUN | `docs/REQUIREMENTS.md:19`, `.github/workflows/uptime-monitor.yml:60` |

## F5 — Browser voice simulation (Web Speech)
Sources: docs/USER_GUIDE.md:181-208; R-003,R-030

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F5-01 | Voice session created (VOICE) for a plan that includes voice | session type VOICE | API | STAGE | no | NOT RUN | NOT RUN | `src/app/simulate/page.tsx:81`, `src/lib/plans.ts:127` |
| F5-01 | Voice session created (VOICE) for a plan that includes voice | session type VOICE | API | STAGE | no | NOT RUN | `src/lib/speech.ts:1`, `tests/ui/voice-chat-interface.test.tsx:1` | src/app/simulate/page.tsx:81; src/lib/plans.ts:127 |
| F5-03 | Hands-free mode loops listen->reply->listen | no overlapping capture | device | FREE | no | NOT RUN | NOT RUN | src/components/VoiceChatInterface.tsx:348 |
| F5-04 | TTS speaks incrementally at first complete sentence | first audio before stream end | device | FREE | no | NOT RUN | NOT RUN | docs/REQUIREMENTS.md:50; src/lib/speech.ts:64 |
| F5-04 | TTS speaks incrementally at first complete sentence | first audio before stream end | device | FREE | no | NOT RUN | `next.config.ts:42`, `tests/ui/voice-chat-interface.test.tsx:1` | docs/REQUIREMENTS.md:50; src/lib/speech.ts:64 |
| F5-06 | Permissions-Policy keeps microphone=(self) | header present | API | FREE | no | PASS 2026-12-27 (GET curl) permissions-policy microphone=(self) | NOT RUN | `next.config.ts:30`, `next.config.ts:50` |
| F5-07 | Unsupported browser (Firefox no SpeechRecognition) degrades to chat | message shown, chat usable | device | FREE | no | NOT RUN | NOT RUN | src/components/VoiceChatInterface.tsx:157; tests/ui/voice-chat-interface.test.tsx:159 |
| F5-08 | Voice turn-taking latency p95 < 800 ms (confab SLO) | UNMEASURED: confab proposes TTFAB SLO; current badge measures chat TTFT only | device | CHEAP | yes | NOT RUN | NOT RUN | `docs/REQUIREMENTS.md:104`, `docs/SLO.md:1` |
| F5-09 | Voice minutes cap 120/mo/seat enforced | UNBUILT? plans carry minutes but metering enforcement UNVERIFIED | code | FREE | yes | NOT RUN | NOT RUN | `src/lib/plans.ts:80`, `src/lib/seat-metering.ts:117` |

## F6 — Real phone simulation (Telnyx Call Control)
Sources: docs/USER_GUIDE.md:209-228; R-004,R-076; confab P0 'dark telephony'

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F6-01 | Prod telephony fully provisioned (publicKey, apiKey, connectionId, webhookUrl) | publicKey, apiKey true (critical: webhook verify + Call Control); connectionId and webhookUrl true (outbound call-initiation params). If only the last two are false, inbound/webhook handling may still work but outbound dial cannot start | API | FREE | yes | FAIL 2026-12-27 (GET curl): connectionId=false, webhookUrl=false; publicKey/apiKey true. Real defect, not plan defect (health reflects getTelnyxReadiness) | NOT RUN | src/lib/telnyx.ts:70; src/app/api/health/route.ts:29 |
| F6-02 | Phone tier is not advertised as live while connectionId=false | /pricing and /cx copy is honest (Law 5) or Phone badged coming-soon | web | FREE | yes | NOT RUN | NOT RUN | src/app/pricing/page.tsx:19; src/app/cx/page.tsx:12; src/app/api/health/route.ts:31 |
| F6-03 | POST /api/telnyx/call requires auth | anon 401 | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/telnyx/call/route.ts:36` |
| F6-04 | Call requires sessionId + E.164 'to' | 400 otherwise | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/telnyx/call/route.ts:50`, `src/app/api/telnyx/call/route.ts:53` |
| F6-05 | Call on another tenant's session -> 403; unknown -> 404 | 403/404 | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/telnyx/call/route.ts:76`, `src/app/api/telnyx/call/route.ts:90` |
| F6-06 | Call on non-PHONE session -> 400 | 400 | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/telnyx/call/route.ts:94` |
| F6-07 | Plan without PHONE -> 403 MODALITY_LOCKED | code MODALITY_LOCKED, requiredTier=phone | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/telnyx/call/route.ts:107`, `src/app/api/telnyx/call/route.ts:116` |
| F6-08 | Re-dial of COMPLETED session -> 409 | 409 | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/telnyx/call/route.ts:124` |
| F6-09 | Outbound dial uses Call Control with client_state | call initiated; client_state round-trips | API | MONEY | yes | NOT RUN | NOT RUN | `src/lib/telnyx.ts:133`, `src/lib/telnyx.ts:269` |
| F6-10 | Webhook rejects missing/invalid signature | 401 'Invalid signature' | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/telnyx/webhook/route.ts:117`, `src/app/api/telnyx/webhook/route.ts:120` |
| F6-11 | Webhook rejects invalid JSON | 400 | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/telnyx/webhook/route.ts:109` |
| F6-12 | Webhook event-ID idempotency (at-least-once delivery) | duplicate event_id not reprocessed | code | FREE | no | NOT RUN | NOT RUN | src/lib/idempotency.ts:59; src/app/api/telnyx/webhook/route.ts:153; docs/REQUIREMENTS.md:37 |
| F6-13 | call.answered speaks opening AND listens (gather_using_speak) | single gather, no duplicate speak | API | MONEY | yes | NOT RUN | NOT RUN | src/app/api/telnyx/webhook/route.ts:194 |
| F6-14 | call.gather.ended -> STT -> customer reply -> next gather | loop continues | API | MONEY | yes | NOT RUN | NOT RUN | src/app/api/telnyx/webhook/route.ts:194 (call.answered case; call.gather.ended handler UNVERIFIED by line: grep "gather.ended" in route.ts matched only doc comments) |
| F6-15 | call.hangup marks session ABANDONED if not COMPLETED | status updated | D1 | MONEY | yes | NOT RUN | NOT RUN | src/app/api/telnyx/webhook/route.ts:503 |
| F6-16 | Completed phone session produces non-null score | scoring_status SCORED | D1 | MONEY | yes | NOT RUN | NOT RUN | `src/lib/session-scoring.ts:45` |
| F6-17 | Phone turns use difficulty-routed model and persist latency | latency rows with modality PHONE | D1 | MONEY | yes | NOT RUN | NOT RUN | `docs/REQUIREMENTS.md:96`, `docs/REQUIREMENTS.md:107` |
| F6-18 | Phone minutes hard cap + org budget circuit-breaker (confab Scientist 2) | call refused when org over budget ceiling | code | FREE | yes | NOT RUN | NOT RUN | `src/lib/budget.ts:40`, `src/lib/budget.ts:82`, `src/app/api/telnyx/call/route.ts:107` |
| F6-19 | Call consent / recording disclosure for the trainee's own phone | disclosure played or documented (two-party consent states) | web | FREE | yes | NOT RUN | NOT RUN | src/app/api/telnyx/webhook/route.ts:194 |
| F6-20 | Provider seam: telephony behind abstraction (Bandwidth swap) | no Telnyx types leak outside src/lib/telnyx.ts + 2 routes | code | FREE | no | NOT RUN | NOT RUN | `docs/REQUIREMENTS.md:125`, `src/lib/telnyx.ts:133` |
| F6-21 | Phone UI test | tests/ui/phone-interface.test.tsx green | code | FREE | no | NOT RUN | NOT RUN | tests/ui/phone-interface.test.tsx:143 |
| F6-25 | Owned-line phone test run has no daily dial cap (founder 12-21) but needs provisioned connection + webhook | runner issues F6-09..F6-17 calls to an owned test number only (last 4 logged); no per-day cap; blocked by F6-01 until connectionId/webhookUrl set | device | MONEY | yes | NOT RUN | NOT RUN | `src/lib/telnyx.ts:108`; feedback_no_test_dial_caps_2026-12-21.md |

## F7 — Scoring honesty and session review
Sources: docs/USER_GUIDE.md:229-355; R-002,R-033,R-035,R-036

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F7-01 | End-of-session /10 score is weighted per job criteria | score = weighted avg; all criteria rows present | D1 | CHEAP | no | NOT RUN | NOT RUN | docs/REQUIREMENTS.md:19; src/lib/ai.ts:297 |
| F7-02 | scoring_status SCORED/FAILED/NOT_SCORABLE persisted | too-short session -> NOT_SCORABLE; zero rows -> FAILED | D1 | FREE | no | NOT RUN | NOT RUN | `src/lib/session-scoring.ts:21`, `src/lib/session-scoring.ts:45` |
| F7-02 | scoring_status SCORED/FAILED/NOT_SCORABLE persisted | too-short session -> NOT_SCORABLE; zero rows -> FAILED | D1 | FREE | no | NOT RUN | `docs/REQUIREMENTS.md:53`, `src/lib/ai.ts:1` | src/lib/session-scoring.ts:21; src/lib/session-scoring.ts:45 |
| F7-04 | Rubric calibration: bad transcript <4.0, exemplary >8.0 (confab Professor 3) | UNBUILT deterministic calibration test | code | CHEAP | no | NOT RUN | NOT RUN | docs/REQUIREMENTS.md:19; (UNVERIFIED: no calibration code in src/lib/ai.ts; grep -i "calibrat\|exemplary" returned 0 matches) |
| F7-05 | Scoring criteria fallback is org-filtered | job-linked criteria used first; if none, fallback to all active criteria filtered to global + the session's org; an org-less session sees all active criteria (no tenant to leak between) | code | FREE | no | NOT RUN | NOT RUN | docs/REQUIREMENTS.md:35; src/lib/session-scoring.ts:75; src/lib/session-scoring.ts:124 |
| F7-06 | POST /api/scoring is ADMIN-only and org-checked | 403 non-admin; 403 other org; 404 unknown | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/scoring/route.ts:15`, `src/app/api/scoring/route.ts:58`, `src/app/api/scoring/route.ts:62` |
| F7-07 | /sessions lists caller's sessions with pagination | page size 50/max 100 | web | FREE | no | NOT RUN | NOT RUN | `src/app/sessions/page.tsx:37`, `src/lib/limits.ts:30`, `src/lib/limits.ts:31` |
| F7-08 | /sessions/[id] shows transcript + per-criterion scores to owner | 200; cross-tenant 403 | web | STAGE | no | NOT RUN | NOT RUN | `src/app/sessions/page.tsx:135`, `src/lib/session-access.ts:37` |
| F7-09 | ADMIN of null-org cannot read others' sessions | canAccessSession requires orgId non-null for admin path | code | FREE | no | NOT RUN | NOT RUN | `src/lib/session-access.ts:37`, `docs/REQUIREMENTS.md:23` |
| F7-10 | /analytics shows overview, trend, by job/criteria/type + Scoring Health | charts render; health buckets Scored/Failed/Not scorable/Unknown | web | FREE | no | NOT RUN | NOT RUN | docs/REQUIREMENTS.md:56; tests/ui/analytics-page.test.tsx:49 |
| F7-11 | Analytics scan bounded (20k rows) | truncation flagged not silent | code | FREE | no | NOT RUN | NOT RUN | `src/lib/limits.ts:67`, `src/lib/limits.ts:104` |
| F7-12 | Per-turn Groq token usage persisted | tokens columns non-null on LLM turns | D1 | CHEAP | no | NOT RUN | NOT RUN | `docs/REQUIREMENTS.md:108`, `src/lib/groq-fetch.ts:90` |
| F7-13 | Response-speed read surface /api/analytics/latency | ADMIN scoped; modality split + window | API | FREE | no | NOT RUN | NOT RUN | `docs/REQUIREMENTS.md:104`, `docs/REQUIREMENTS.md:106` |
| F7-14 | Turning-point coaching: 2 pivotal turns quoted with stronger phrasing (confab mastery loop) | UNBUILT (sandbox has one tip; real sessions do not) | web | CHEAP | no | NOT RUN | NOT RUN | `src/lib/sandbox.ts:521` |
| F7-15 | Replay-from-turn micro-drill | UNBUILT (no replay code in src) | web | CHEAP | no | NOT RUN | NOT RUN | `src/app/simulate/page.tsx:81` |
| F7-16 | Certification: 2 consecutive >=8.0 passes -> readiness certificate | UNBUILT (no certificate code) | web | CHEAP | yes | NOT RUN | NOT RUN | (UNBUILT: grep -ril certif src returns only scenario-packs.ts, no certificate code) |

## F8 — Admin authoring (job titles, criteria, scenarios, links)
Sources: docs/USER_GUIDE.md:356-514; R-005,R-083

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F8-01 | Criteria CRUD (admin) org-scoped | create/update/delete; non-admin 403; other-org 403/404 | API | STAGE | no | NOT RUN | NOT RUN | src/app/admin/page.tsx:89; src/app/admin/page.tsx:100; src/app/api/criteria/route.ts:10 |
| F8-01 | Criteria CRUD (admin) org-scoped | create/update/delete; non-admin 403; other-org 403/404 | API | STAGE | no | NOT RUN | `src/app/admin/page.tsx:251`, `src/app/admin/page.tsx:262`, `src/app/api/jobs/route.ts:1` | src/app/admin/page.tsx:89; src/app/admin/page.tsx:100; src/app/api/criteria/route.ts:10 |
| F8-03 | Scenario CRUD with script (persona/objective/hints) stored but not leaked | PUT/POST ok; GET by member hides script | API | STAGE | no | NOT RUN | NOT RUN | `src/app/admin/page.tsx:381`, `src/lib/scenario-safety.ts:27` |
| F8-04 | Scenario duplicate -> private editable copy | POST /duplicate copies into caller org | API | STAGE | no | NOT RUN | NOT RUN | `src/app/admin/page.tsx:402`, `docs/REQUIREMENTS.md:114` |
| F8-05 | Job<->criteria link CRUD org-scoped | GET /api/jobs/[id]/criteria no cross-tenant read | API | STAGE | no | NOT RUN | NOT RUN | `src/app/admin/page.tsx:667`, `docs/REQUIREMENTS.md:34` |
| F8-06 | Admin Organizations tab: list/create/rename | platform admin only crosses tenants | web | STAGE | no | NOT RUN | NOT RUN | `docs/USER_GUIDE.md:499`, `src/lib/org-hierarchy.ts:57` |
| F8-07 | Scenario script input sanitized (prompt-injection / markup) | sanitizeScenarioScript strips/limits | code | FREE | no | NOT RUN | NOT RUN | `src/lib/scenario-safety.ts:27` |
| F8-08 | Admin page tests (scenarios, packs) | tests/ui admin-* green | code | FREE | no | NOT RUN | NOT RUN | tests/ui/admin-scenarios.test.tsx:79; tests/ui/admin-packs.test.tsx:119 |
| F8-09 | MEMBER cannot reach admin API writes | 403 on POST/PUT/DELETE | API | STAGE | no | NOT RUN | NOT RUN | src/lib/auth-api.ts:51; src/app/api/criteria/route.ts:59 |

## F9 — Scenario packs and library (incl. Practitioner pack)
Sources: R-046,R-047,R-054,R-056,R-062,R-071; PR #358

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F9-01 | GET /api/scenario-packs public catalog lists 7 packs | 200; 7 packs; no script fields | API | FREE | no | PASS 2026-12-27 (GET curl) /api/scenario-packs 200, 7 packs, no hints/customerObjective | NOT RUN | `src/lib/scenario-packs.ts:117`, `src/lib/scenario-packs.ts:1228` |
| F9-02 | Practitioner pack selfprime-practitioner-mastery present | pack id in catalog | code | FREE | no | NOT RUN | NOT RUN | `src/lib/scenario-packs.ts:683` |
| F9-02 | Practitioner pack selfprime-practitioner-mastery present | pack id in catalog | code | FREE | no | NOT RUN | `src/lib/scenario-packs.ts:683` | src/lib/scenario-packs.ts:683 |
| F9-04 | Practitioner pack copy makes no medical/reading outcome claims (Law 5) | scenario text reviewed | code | FREE | yes | NOT RUN | NOT RUN | `src/lib/scenario-packs.ts:683` |
| F9-05 | /library renders catalog for anon visitor | 200 | web | FREE | no | PASS 2026-12-27 (GET curl) /library 200 | NOT RUN | src/app/library/page.tsx:52 |
| F9-06 | Import pack into org (admin) | POST /api/scenario-packs/import -> job+scenarios+criteria created org-scoped, idempotent | API | STAGE | no | NOT RUN | NOT RUN | src/app/api/scenario-packs/import/route.ts:37; docs/REQUIREMENTS.md:84 |
| F9-07 | Import non-clobbering on re-run | second import changes nothing | API | STAGE | no | NOT RUN | NOT RUN | `docs/REQUIREMENTS.md:84`, `src/lib/scenario-packs.ts:836` |
| F9-08 | Status endpoint reports imported/upgradable | GET status ADMIN | API | FREE | no | NOT RUN | NOT RUN | src/app/api/scenario-packs/status/route.ts:31; src/lib/scenario-packs.ts:1083 |
| F9-09 | Upgrade dryRun preview then apply | dryRun:true returns preview JSON (src/app/api/scenario-packs/upgrade/route.ts:94-96) with packId/targetVersion/counts and no writes; apply path re-syncs | API | STAGE | no | NOT RUN | NOT RUN | src/app/api/scenario-packs/upgrade/route.ts:94; src/lib/scenario-packs.ts:931 |
| F9-10 | Public catalog never leaks hidden script | no persona/objective/hints keys | code | FREE | no | NOT RUN | NOT RUN | `src/lib/scenario-packs.ts:1228`, `docs/REQUIREMENTS.md:83` |
| F9-11 | Pack import/upgrade audited | audit_log rows | D1 | STAGE | no | NOT RUN | NOT RUN | docs/REQUIREMENTS.md:42; src/lib/audit.ts:81 |
| F9-12 | Library page UI test | green | code | FREE | no | NOT RUN | NOT RUN | tests/ui/library-page.test.tsx:48 |

## F10 — Pricing, plans, billing, seat gating
Sources: R-007,R-041,R-042; confab P0 'coin slot'; PR #358

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F10-01 | GET /api/plans public: currency USD, 3 tiers, platform fee 0 | 200; chat 900 / voice 1900 / phone 3900 cents | API | FREE | no | PASS 2026-12-27 (GET curl) /api/plans 200 currency USD | NOT RUN | `src/lib/plans.ts:60`, `src/lib/plans.ts:80`, `src/lib/plans.ts:92`, `src/lib/plans.ts:104`, `src/app/api/plans/route.ts:14` |
| F10-02 | /pricing renders full seat catalog, copy-clean | 200; three tiers; no 'AI' | web | FREE | no | PASS 2026-12-27 (GET curl) /pricing 200 | NOT RUN | e2e/smoke.spec.ts:59; tests/ui/pricing-page.test.tsx:47 |
| F10-03 | Pricing figures equal plans.ts (single source of truth) | pricing page renders catalog from getPublicPlanCatalog() (src/app/pricing/page.tsx:33), which reads SEAT_TIERS (src/lib/plans.ts:72); $9/$19/$39 equal plans.ts | code | FREE | no | NOT RUN | NOT RUN | src/lib/plans.ts:72; src/app/pricing/page.tsx:33 |
| F10-04 | Founder pricing ratification (Law 4) | confab says 'decision required'; PR #358 says founder-approved: obtain dated ruling | code | FREE | yes | NOT RUN | NOT RUN | src/lib/plans.ts:72 |
| F10-05 | Checkout requires ADMIN | 403 member; 401 anon | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/billing/checkout/route.ts:19` |
| F10-06 | Checkout validates seat tier | 400 'Invalid seat tier' | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/billing/checkout/route.ts:31` |
| F10-07 | Checkout requires orgId; 404 unknown org; 403 cross-tenant | 400/404/403 | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/billing/checkout/route.ts:47`, `src/app/api/billing/checkout/route.ts:52`, `src/app/api/billing/checkout/route.ts:54` |
| F10-08 | Checkout 503 when Stripe not configured | 503 not 500 | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/billing/checkout/route.ts:62` |
| F10-09 | Checkout creates Stripe test-mode session via lookup_key | session URL returned; price resolved by lookup_key xpelevator_seat_* | API | STAGE | yes | NOT RUN | NOT RUN | `src/lib/stripe.ts:48`, `src/lib/stripe.ts:84` |
| F10-10 | Live-mode Stripe products/prices exist and match plans.ts | lookup keys resolve in live mode | API | MONEY | yes | NOT RUN | NOT RUN | `src/lib/stripe.ts:48` |
| F10-11 | Webhook 503 when secret missing | 503 | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/billing/webhook/route.ts:74` |
| F10-12 | Webhook bad signature -> 401 | 401 | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/billing/webhook/route.ts:82` |
| F10-13 | Webhook timestamp tolerance 300 s (replay) | old timestamp rejected | code | FREE | no | NOT RUN | NOT RUN | src/lib/stripe.ts:10; src/lib/stripe.ts:10 |
| F10-14 | Webhook invalid payload / missing id -> 400 | 400 | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/billing/webhook/route.ts:89`, `src/app/api/billing/webhook/route.ts:93` |
| F10-15 | checkout.session.completed sets organizations.plan atomically with idempotency claim | single CTE; retry does not double-apply | D1 | STAGE | yes | NOT RUN | NOT RUN | src/app/api/billing/webhook/route.ts:99; src/app/api/billing/webhook/route.ts:99; src/app/api/billing/webhook/route.ts:128 |
| F10-16 | async_payment_succeeded only grants plan when payment_status paid | unpaid -> no plan change | D1 | STAGE | yes | NOT RUN | NOT RUN | `src/app/api/billing/webhook/route.ts:99`, `src/app/api/billing/webhook/route.ts:105` |
| F10-17 | subscription.deleted checks no replacement active subscription | downgrade only if none active; Stripe lookup failure -> 500 so Stripe retries | D1 | STAGE | yes | NOT RUN | NOT RUN | src/app/api/billing/webhook/route.ts:187; src/app/api/billing/webhook/route.ts:54; src/app/api/billing/webhook/route.ts:61 |
| F10-18 | Webhook failure returns 500 so Stripe retries | 500 'Failed to process Stripe webhook' | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/billing/webhook/route.ts:264` |
| F10-19 | Plan -> tier mapping FREE/PRO/ENTERPRISE | tierForPlan maps correctly; unknown plan -> chat | code | FREE | no | NOT RUN | NOT RUN | `src/lib/plans.ts:186`, `src/lib/plans.ts:193` |
| F10-20 | Per-seat modality gating at session create and phone dial | chat tier cannot start VOICE/PHONE | API | STAGE | no | NOT RUN | NOT RUN | `src/lib/plans.ts:127`, `src/app/api/simulations/route.ts:81`, `src/app/api/telnyx/call/route.ts:107` |
| F10-21 | Billing actions audited (no card data stored) | audit rows; no PAN anywhere | D1 | STAGE | no | NOT RUN | NOT RUN | docs/PII_INVENTORY.md:1; src/lib/audit.ts:81 |
| F10-22 | Stripe Connect operator rev-share (confab force-multiplier 5) | UNBUILT | code | MONEY | yes | NOT RUN | NOT RUN | `src/lib/stripe.ts:84` |
| F10-23 | Refund / cancellation path documented | operator can cancel; seats revoked at period end | web | MONEY | yes | NOT RUN | NOT RUN | src/app/api/billing/webhook/route.ts:187 |

## F11 — Org members, invites and seat limits
Sources: R-043; PR #358 signed invites; confab Panel 3

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F11-01 | GET members scoped to caller's org | 200 admin same org; 403 else | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/orgs/[id]/members/route.ts:20`, `src/app/api/orgs/[id]/members/route.ts:37` |
| F11-02 | POST invite by email creates/moves user + audit | 201; audit row | API | STAGE | no | NOT RUN | NOT RUN | src/app/api/orgs/[id]/members/route.ts:62; src/app/api/orgs/[id]/members/route.ts:148 |
| F11-03 | Invite cross-tenant -> 403 | 403 | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/orgs/[id]/members/route.ts:80` |
| F11-04 | Invite of a user already in another org -> 409 | 409, no silent relocation | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/orgs/[id]/members/route.ts:121` |
| F11-05 | Invite authorization guard (who may invite / touch whom) | non-admin caller cannot invite (403 from requireAuth ADMIN); an org-scoped admin cannot modify an org-less platform admin (403 PLATFORM_ADMIN_PROTECTED); org admins MAY invite role ADMIN (role must be ADMIN or MEMBER) | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/orgs/[id]/members/route.ts:68`; `src/app/api/orgs/[id]/members/route.ts:91`; `src/app/api/orgs/[id]/members/route.ts:104-110` |
| F11-06 | Signed invite token 7-day TTL, bound to email+org+role | tamper/expiry rejected | code | FREE | no | NOT RUN | NOT RUN | `src/lib/invite-token.ts:6`, `src/lib/invite-token.ts:79`, `src/lib/invite-token.ts:115` |
| F11-07 | Invite email delivered via Resend when key present; link returned otherwise | inviteSent true/false | API | STAGE | yes | NOT RUN | NOT RUN | src/app/api/orgs/[id]/members/route.ts:161; src/app/api/orgs/[id]/members/route.ts:168 |
| F11-08 | Who redeems the invite token? (consumer of verifyInviteToken) | KNOWN GAP (code read 2026-12-27): verifyInviteToken has no caller in src/ outside its own module, so the signed invite link is currently unredeemed; case FAILS until a redeemer is built (see F20-12) | code | FREE | yes | KNOWN GAP (code read) | NOT RUN | `src/lib/invite-token.ts:115`; absence: grep verifyInviteToken over src finds only invite-token.ts |
| F11-09 | Seat limits enforced atomically on invite/activation (confab) | UNVERIFIED: no seat-count refusal seen in members route | code | FREE | yes | NOT RUN | NOT RUN | `src/app/api/orgs/[id]/members/route.ts:68`; `src/lib/seat-metering.ts:117` |
| F11-10 | Member removal revokes access | DELETE removes membership; audit | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/orgs/[id]/members/route.ts:20` |

## F12 — Operator reporting, budget, spend, seats, audit
Sources: R-045,R-063-R-069,R-078,R-079,R-132

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F12-01 | Sessions report CSV default, ADMIN-only, own-org scoped | 200 CSV; 403 member; 401 anon | API | STAGE | no | NOT RUN | NOT RUN | src/app/api/reports/sessions/route.ts:68; src/app/api/reports/sessions/route.ts:68 |
| F12-02 | Sessions report ?format=pdf | valid PDF same data | API | STAGE | no | NOT RUN | NOT RUN | src/lib/pdf.ts:194; src/app/api/reports/sessions/route.ts:73 |
| F12-03 | ?clientOrgId limited to operator's own CLIENT; unknown 404; foreign 403 | per doc | API | STAGE | no | NOT RUN | NOT RUN | src/app/api/reports/sessions/route.ts:110; src/lib/org-hierarchy.ts:189 |
| F12-04 | ?scope=clients portfolio roll-up and ?view=summary | per-client totals; same tenant scope | API | STAGE | no | NOT RUN | NOT RUN | src/app/api/reports/sessions/route.ts:85; src/lib/org-hierarchy.ts:223 |
| F12-05 | Report date window valid/invalid -> 400 | parseReportWindow | API | FREE | no | NOT RUN | NOT RUN | src/lib/report-window.ts:66; src/app/api/reports/sessions/route.ts:78 |
| F12-06 | Report cap MAX_REPORT_SESSIONS=25000 flagged not silent | truncation visible | code | FREE | no | NOT RUN | NOT RUN | `src/lib/limits.ts:92` |
| F12-07 | CSV injection guard on exported cells | = + - @ prefixed cells neutralised | code | FREE | no | NOT RUN | NOT RUN | src/lib/csv.ts:19 |
| F12-08 | GET /api/reports/budget org-scoped | ok/warn(80%)/over status | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/reports/budget/route.ts:34`, `src/lib/budget.ts:53`, `src/lib/budget.ts:82` |
| F12-09 | GET /api/reports/spend + seats ADMIN org-scoped | 200/403 | API | STAGE | no | NOT RUN | NOT RUN | src/app/api/reports/spend/route.ts:43; src/app/api/reports/seats/route.ts:42; src/lib/seat-metering.ts:117 |
| F12-10 | Budget ceiling actually blocks spend at 'over' | UNVERIFIED: evaluate-only vs enforcing | code | FREE | yes | NOT RUN | NOT RUN | `src/lib/budget.ts:40`, `src/lib/budget.ts:82` |
| F12-11 | GET /api/audit ADMIN-only, org-scoped append-only trail | 200 admin; 403 member; no write route | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/audit/route.ts:60`, `docs/REQUIREMENTS.md:109` |
| F12-12 | Mutating governance routes write audit rows | rename/replan/delete/member/pack import audited | D1 | STAGE | no | NOT RUN | NOT RUN | docs/REQUIREMENTS.md:42; src/lib/audit.ts:81 |
| F12-13 | Report is the artifact operator shows client (branded) | PDF carries operator brand | web | STAGE | no | NOT RUN | NOT RUN | (UNVERIFIED: grep -i brand src/lib/pdf.ts returns 0 matches, so PDF branding is not shown by code; candidate gap); src/lib/branding.ts:50 |

## F13 — White-label branding and operator host resolution
Sources: R-044,R-049,R-050,R-055

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F13-01 | GET /api/branding/[slug] public, brand-safe fields only | 200 known slug; 404 unknown | API | FREE | no | PASS 2026-12-27 (GET curl) /api/branding/<unknown> 404 | NOT RUN | src/app/api/branding/by-host/route.ts:53; docs/REQUIREMENTS.md:86 |
| F13-02 | GET /api/branding/by-host resolves operator.xpelevator.com | slug from host; reserved subdomains refused | API | FREE | no | NOT RUN | NOT RUN | src/app/api/branding/by-host/route.ts:53; src/lib/host.ts:35; src/lib/host.ts:68 |
| F13-03 | Branding public read rate limited 100/min per IP | 429 on enumeration | API | STAGE | no | NOT RUN | NOT RUN | `src/lib/rate-limit.ts:54` |
| F13-04 | Branding validation: color hex, logo URL scheme | invalid -> 400; javascript: URL refused | API | STAGE | no | NOT RUN | NOT RUN | src/lib/branding.ts:181; src/lib/branding-form.ts:75 |
| F13-05 | Branded sign-in renders operator logo/name | signin-branding tests | web | FREE | no | NOT RUN | NOT RUN | tests/ui/signin-branding.test.tsx:66; src/app/auth/signin/page.tsx:189 |
| F13-06 | Custom domain train.<agency>.com (confab force-multiplier 5) | UNBUILT: only *.xpelevator.com base domain | web | MONEY | yes | NOT RUN | NOT RUN | `src/lib/host.ts:28` |
| F13-07 | Brand logo URL cannot exfiltrate via CSP-violating hosts | img-src policy allows or blocks as designed | web | FREE | no | NOT RUN | NOT RUN | `next.config.ts:36`, `next.config.ts:42` |

## F14 — Tenant isolation and API authorization sweep (cross-cutting)
Sources: R-006,R-020-R-022,R-072-R-074; CLAUDE.md hard rules

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F14-01 | Every /api route is either on the public allow-list or calls requireAuth | enumerate 47 route files; none unguarded | code | FREE | no | NOT RUN | NOT RUN | `src/middleware.ts:35`, `src/middleware.ts:60`, `src/lib/auth-api.ts:51` |
| F14-02 | Anon GET /api/{scenarios,jobs,criteria} -> 401 with no hints | 401 | API | FREE | no | PASS 2026-12-27 (GET curl) /api/scenarios 401 | NOT RUN | `docs/REQUIREMENTS.md:30`, `src/middleware.ts:95` |
| F14-03 | Cross-tenant session read -> 403 (JSON and ?stream=true) | 403 | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/chat/route.ts:465`, `src/lib/session-access.ts:37` |
| F14-04 | Cross-tenant jobs/criteria reads leak nothing | scenarios/jobCriteria org-scoped | API | STAGE | no | NOT RUN | NOT RUN | `docs/REQUIREMENTS.md:33`, `docs/REQUIREMENTS.md:34` |
| F14-05 | Org routes: tenant admin cannot touch other orgs | canAccessOrg false -> 403 | API | STAGE | no | NOT RUN | NOT RUN | `src/lib/org-hierarchy.ts:80` |
| F14-06 | IDOR on /api/telnyx/call, /api/scoring, /api/reports/* | 403 for other org | API | STAGE | no | NOT RUN | NOT RUN | `src/app/api/telnyx/call/route.ts:90`, `src/app/api/scoring/route.ts:62` |
| F14-07 | Mass assignment: user cannot set own role/orgId via /api/me or members | server-derived only | code | FREE | no | NOT RUN | NOT RUN | src/app/api/me/route.ts:35; src/lib/auth-api.ts:51 |
| F14-08 | /api/debug/env and /api/debug/groq ADMIN-only; no secret values returned | 200 admin shows booleans/lengths only; 401/403 else | API | FREE | no | NOT RUN | NOT RUN | src/app/api/debug/env/route.ts:7; src/app/api/debug/env/route.ts:9; src/app/api/debug/groq/route.ts:28 |
| F14-09 | Debug groq probe is throttled (billable) | 429 on rapid repeat | API | CHEAP | no | NOT RUN | NOT RUN | docs/REQUIREMENTS.md:41; src/app/api/debug/groq/route.ts:39 |
| F14-10 | Postgres RLS residuals (#157) closed | UNVERIFIED: RLS policies in prisma/migrations | D1 | FREE | yes | NOT RUN | NOT RUN | `prisma/schema.prisma:1` |
| F14-11 | Raw SQL parameterised everywhere (no string-concat SQL) | tagged-template sql only | code | FREE | no | NOT RUN | NOT RUN | src/lib/db.ts:14 (neon client export; whole-repo "no string-concat SQL" is UNVERIFIED, needs grep of src for sql( with template concatenation) |

## F15 — LLM reliability, fallback and health (#349)
Sources: confab P0 #349; R-100-R-102; PR #358

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F15-01 | GET /api/health 200 with commit == main HEAD | ok true; commit 34073280cbc9 | API | FREE | no | PASS 2026-12-27 (GET curl) ok:true commit 34073280cbc9 | NOT RUN | `src/app/api/health/route.ts:22`, `src/app/api/health/route.ts:31` |
| F15-02 | Empty/whitespace 200 stream triggers fallback | next model in chain tried | code | FREE | no | NOT RUN | NOT RUN | `src/lib/groq-fetch.ts:188`, `src/lib/groq-fetch.ts:238` |
| F15-03 | Fallback chain 120b -> 20b and error classes 400/403/404 | chain built from MODEL_FALLBACKS | code | FREE | no | NOT RUN | NOT RUN | `src/lib/model-fallback.ts:38`, `src/lib/model-fallback.ts:49`, `src/lib/model-fallback.ts:79` |
| F15-04 | Cross-provider OpenAI-compatible fallback when LLM_FALLBACK_* set | 3rd target used after Groq exhausted | code | FREE | yes | NOT RUN | NOT RUN | src/lib/groq-fetch.ts:150; src/lib/env.ts:53 |
| F15-05 | Cross-provider fallback is configured in prod | UNVERIFIED: env presence not visible in /api/health | API | FREE | yes | NOT RUN | NOT RUN | src/lib/env.ts:53; src/app/api/health/route.ts:31 |
| F15-06 | CF AI Gateway routing (CF_AI_GATEWAY_URL) optional | requests route via gateway when set | code | FREE | yes | NOT RUN | NOT RUN | `src/lib/env.ts:47`; `src/lib/env.ts:133`; `src/lib/groq-fetch.ts:459` |
| F15-07 | All providers fail -> user sees honest error, not canned fake customer + null score | CUSTOMER_TURN_FALLBACK path does not silently score null | code | FREE | no | NOT RUN | NOT RUN | src/lib/groq-fetch.ts:238; src/lib/ai.ts:184 |
| F15-08 | Migration to @latimer-woods-tech/llm (R-120) | roadmap; not built | code | FREE | yes | NOT RUN | NOT RUN | `docs/REQUIREMENTS.md:115` |
| F15-09 | Uptime monitor: health every 15 min, scoring canary every 6 h, alert issue | workflow green recent | API | FREE | no | NOT RUN | NOT RUN | `/.github/workflows/uptime-monitor.yml:59`, `.github/workflows/uptime-monitor.yml:60` |
| F15-10 | Health exposes only booleans/commit, no secrets | body inspected | API | FREE | no | NOT RUN | NOT RUN | `src/app/api/health/route.ts:29`, `src/lib/telnyx.ts:108` |
| F15-11 | Sentry sink captures server errors without stacks/PII | envelope sent | code | FREE | no | NOT RUN | NOT RUN | src/lib/sentry.ts:66; docs/REQUIREMENTS.md:70 |
| F15-12 | SLOs defined and measured | docs/SLO.md targets have a measuring job | code | FREE | no | NOT RUN | NOT RUN | `docs/SLO.md:1` |
| F15-13 | Deploy drift (#343): prod commit == main after merge | prod commit equals main HEAD within SLA | API | FREE | no | PASS 2026-12-27 (GET curl) prod 34073280cbc9 == main HEAD | NOT RUN | `src/app/api/health/route.ts:31`, `.github/workflows/dependabot-automerge.yml:1` |

## F16 — Security headers, rate limits, secrets
Sources: R-023,R-024,R-025; OWASP

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F16-01 | CSP, HSTS, nosniff, X-Frame DENY, Referrer, Permissions-Policy on every response | all 6 present | API | FREE | no | PASS 2026-12-27 (GET curl) 6 headers on / | NOT RUN | `next.config.ts:36`, `next.config.ts:50`, `next.config.ts:51`, `next.config.ts:52` |
| F16-02 | Security headers source pattern covers API routes and error responses | headers() source "/:path*" applies SECURITY_HEADERS to every route incl. /api/*; header presence on a live 401/404 API response is UNVERIFIED until a GET to an unauthenticated /api route is read | API | FREE | no | NOT RUN | NOT RUN | `next.config.ts:49`; `next.config.ts:66-67` |
| F16-03 | frame-ancestors 'none' not narrowed | CSP contains it | code | FREE | no | NOT RUN | NOT RUN | `next.config.ts:36` |
| F16-04 | connect-src 'self' compatible with all client fetches | no blocked console errors in simulate/operator | web | FREE | no | NOT RUN | NOT RUN | `next.config.ts:42` |
| F16-05 | No *.workers.dev / *.pages.dev URL in user-facing output | none (NO-WORKERS-DEV1). UNVERIFIED: no e2e/unit assertion for this exists in tests/ or e2e/ (grep 2026-12-27: only comments in src/lib/host.ts); needs a new crawl case. deploy.yml uses the pages.dev alias for verification only | web | FREE | no | NOT RUN | NOT RUN | src/lib/host.ts:55; .github/workflows/deploy.yml:735 |
| F16-06 | No secrets in source or wrangler.toml | grep clean | code | FREE | no | NOT RUN | NOT RUN | `wrangler.toml:1`, `docs/REQUIREMENTS.md:39` |
| F16-07 | AUTH_SECRET >= 32 chars gate | short secret refused | code | FREE | no | NOT RUN | NOT RUN | `src/auth.ts:204` |
| F16-08 | Public routes rate-limited, fail-open by design (documented) | 429 beyond limit; DB blip allows | code | FREE | no | NOT RUN | NOT RUN | src/lib/rate-limit.ts:171; src/lib/rate-limit.ts:171 |
| F16-09 | Rate limit keyed on trustworthy client IP | uses CF-Connecting-IP, not spoofable XFF | code | FREE | no | NOT RUN | NOT RUN | `src/lib/rate-limit.ts:62` |
| F16-10 | CSRF on state-changing routes (SameSite + origin) | cross-site POST refused | API | STAGE | no | NOT RUN | NOT RUN | `src/auth.ts:204` |
| F16-11 | Auth.js cookies Secure/HttpOnly/SameSite | flags present | API | STAGE | no | NOT RUN | NOT RUN | `src/auth.ts:204` |
| F16-12 | Dependency audit: no high/critical in prod deps | npm audit clean | code | FREE | no | NOT RUN | NOT RUN | `package.json:1` |

## F17 — Privacy, DSR, retention, compliance
Sources: R-081,R-082; docs/PII_INVENTORY.md; docs/RETENTION.md

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F17-01 | GET /api/me/export returns own data only, attachment, no-store | 200; Content-Disposition attachment; Cache-Control no-store | API | STAGE | no | NOT RUN | NOT RUN | src/app/api/me/export/route.ts:40; src/app/api/me/export/route.ts:141; src/lib/dsr-export.ts:234 |
| F17-02 | DSR export bounded and marks truncated | truncated:true when capped | code | FREE | no | NOT RUN | NOT RUN | src/lib/dsr-export.ts:104 |
| F17-03 | Erasure (DSR deletion) process exists and works | founder-gated; UNVERIFIED implemented | D1 | STAGE | yes | NOT RUN | NOT RUN | `docs/RETENTION.md:1`, `docs/REQUIREMENTS.md:113` |
| F17-04 | Retention schedule enforced by a job | transcripts purged on schedule; UNVERIFIED | D1 | STAGE | yes | NOT RUN | NOT RUN | `docs/RETENTION.md:1` |
| F17-05 | PII inventory matches columns actually stored | drift check | code | FREE | no | NOT RUN | NOT RUN | `docs/PII_INVENTORY.md:1`, `prisma/schema.prisma:1` |
| F17-06 | Trainee told sessions are recorded/scored and who can see them | notice on start screen | web | FREE | yes | NOT RUN | NOT RUN | `src/app/simulate/page.tsx:81` |
| F17-07 | PostHog/Sentry carry no transcript or email | payload inspected | code | FREE | no | NOT RUN | NOT RUN | src/lib/posthog.ts:46 (payload contents UNVERIFIED: no line proves transcript/email are excluded); src/lib/sentry.ts:66 (PII scrubbing UNVERIFIED) |
| F17-08 | Logs never contain tokens/emails | log() emits fields verbatim (no redaction) -> candidate GAP; errorFields() strips stack/instance only; no token/email scrubbing code exists | code | FREE | no | NOT RUN | NOT RUN | src/lib/log.ts:35; src/lib/log.ts:62 (log() JSON.stringifies fields verbatim, no redaction function exists; errorFields() :62 only drops stacks. Expected re-labelled: NO token/email redaction in code, candidate gap, callers must not pass them) |
| F17-09 | Magic-link email is transactional only (CAN-SPAM) with sender identity | no marketing content | code | FREE | no | NOT RUN | NOT RUN | `src/app/api/auth/magic-link/route.ts:72` |

## F18 — Accessibility, copy rules, vertical landings, resources
Sources: CLAUDE.md copy rule; R-130; WCAG 2.2 AA

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F18-01 | No standalone 'AI' in rendered copy on any page | regex \bAI\b absent: /, /pricing, /auth/signin, /practitioner, /sales, /cx, /library, /resources | web | FREE | no | NOT RUN | NOT RUN | `e2e/smoke.spec.ts:22`, `e2e/smoke.spec.ts:46`, `docs/REQUIREMENTS.md:117` |
| F18-01 | No standalone 'AI' in rendered copy on any page | regex \bAI\b absent: /, /pricing, /auth/signin, /practitioner, /sales, /cx, /library, /resources | web | FREE | no | NOT RUN | `src/app/api/auth/magic-link/route.ts:72`, `src/lib/pdf.ts:1` | e2e/smoke.spec.ts:22; e2e/smoke.spec.ts:46; docs/REQUIREMENTS.md:117 |
| F18-03 | /practitioner, /sales, /cx 200 with distinct vertical content | 200 each | web | FREE | no | PASS 2026-12-27 (GET curl) all 200 | NOT RUN | src/app/practitioner/page.tsx:36; src/app/sales/page.tsx:36; src/app/cx/page.tsx:32 |
| F18-04 | /resources renders | 200 + tests | web | FREE | no | NOT RUN | NOT RUN | src/app/resources/page.tsx:115; tests/ui/resources-page.test.tsx:48 |
| F18-05 | Keyboard-only path through sign-in, sandbox, simulate | focus visible; no trap (WCAG 2.1.1, 2.4.7) | device | FREE | no | NOT RUN | NOT RUN | e2e/smoke.spec.ts:76; tests/ui/chat-interface-behavior.test.tsx:110 (Enter submits); full keyboard-only path UNVERIFIED (device) |
| F18-06 | Colour contrast >= 4.5:1 on score colours and badges (WCAG 1.4.3) | score-color pairs pass | web | FREE | no | NOT RUN | NOT RUN | src/lib/score-color.ts:16 |
| F18-07 | Decorative emoji hidden from AT; icons labelled | tests pass | code | FREE | no | NOT RUN | NOT RUN | tests/ui/decorative-emoji-a11y.test.tsx:59 |
| F18-08 | Target size >= 24x24 (WCAG 2.5.8) for chat/voice controls | measured | web | FREE | no | NOT RUN | NOT RUN | (UNVERIFIED: no 24x24 target-size assertion found in tests/ui/voice-chat-interface.test.tsx by grep) |
| F18-09 | Voice mode has a text alternative / captions (WCAG 1.2, 1.4) | transcript visible while speaking | web | FREE | no | NOT RUN | NOT RUN | tests/ui/voice-chat-interface.test.tsx:159 (text composer fallback when Web Speech absent) |
| F18-10 | Honest claims: no ROI/conversion promises we cannot prove | copy review of vertical pages | web | FREE | yes | NOT RUN | NOT RUN | grep -niE "roi\|guarantee\|proven\|increase" src/app/sales/page.tsx src/app/cx/page.tsx -> 0 matches (2026-12-28); copy review of src/app/sales/page.tsx:39,63 and src/app/cx/page.tsx:35 still manual |
| F18-11 | Skeleton/loading and error states present | no blank screens | web | FREE | no | NOT RUN | NOT RUN | tests/ui/skeleton.test.tsx:23; tests/ui/session-detail-loading.test.tsx:20 |
| F18-12 | Mobile responsive 390px on all public pages | no overflow | device | FREE | no | NOT RUN | NOT RUN | src/app/page.tsx:70 (responsive padding sm:py-16 only; 390px overflow is device-only, UNVERIFIED) |

## F19 — CI, deploy gates and always-be-testing
Sources: feedback_always_be_testing_2026-12-17.md; R-103-R-105,R-110

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F19-01 | CI gate: typecheck, lint, unit, ui, coverage on every PR | green required | code | FREE | no | NOT RUN | NOT RUN | `/.github/workflows/ci.yml:1`, `.github/workflows/deploy.yml:61`, `.github/workflows/deploy.yml:69` |
| F19-02 | Skipped-test count (#156 said 104) | grep for it.skip/test.skip/describe.skip/it.todo/xit/xtest in tests/ and e2e/ = 0 at 34073280cbc9 (re-grep each release); the 104 figure from #156 is STALE and not in the repo | code | FREE | no | PASS-BY-GREP 2026-12-27: 0 matches (code read, no suite run) | NOT RUN | grep cite (not a file:line): skip/todo/xit/xtest over tests and e2e -> 0 matches; #156 figure not found in repo (stale) |
| F19-03 | Migration replay from empty DB on every PR | CI migrations job green | code | FREE | no | NOT RUN | NOT RUN | `docs/REQUIREMENTS.md:67` |
| F19-04 | Deploy backs up DB then migrates before deploy | backup artifact + migrate status up to date | code | FREE | no | NOT RUN | NOT RUN | `.github/workflows/deploy.yml:197`, `.github/workflows/deploy.yml:231`, `.github/workflows/deploy.yml:234` |
| F19-05 | Preview deploy smoke-gated before promotion (fail-closed) | health + db probe 200 | code | FREE | no | NOT RUN | NOT RUN | `src/app/api/health/route.ts:22`, `.github/workflows/deploy.yml:658`, `.github/workflows/deploy.yml:667` |
| F19-06 | Post-deploy self-verify: health, auth gates, tenant isolation, headers | live gates green | API | FREE | no | NOT RUN | NOT RUN | `/.github/workflows/deploy.yml:430`, `docs/REQUIREMENTS.md:23` |
| F19-07 | Proofs re-run automatically after every prod deploy (founder 12-17) | this plan's FREE/API cases wired into deploy.yml or a scheduled run | code | FREE | yes | NOT RUN | NOT RUN | `/.github/workflows/deploy.yml:658` |
| F19-08 | Secrets resolve SM-first with no-lockout fallback; values never echoed | add-mask present; length-only logging | code | FREE | no | NOT RUN | NOT RUN | `/.github/workflows/deploy.yml:395`, `docs/REQUIREMENTS.md:69` |
| F19-09 | Dependabot automerge does not strand prod behind main (#343) | post-merge deploy triggered | code | FREE | no | NOT RUN | NOT RUN | `/.github/workflows/dependabot-automerge.yml:1` |
| F19-10 | CODEOWNERS present (confab) | UNBUILT: no CODEOWNERS file in repo | code | FREE | no | NOT RUN | NOT RUN | `/.github/dependabot.yml:1` |
| F19-11 | Corpus coverage entry + docs under ~/second-brain/corpus/apps/xpelevator | UNBUILT per confab | code | FREE | yes | NOT RUN | NOT RUN | `docs/ARCHITECTURE.md:1` |
| F19-12 | ARCHITECTURE.md verified-stamp re-checked after #358 | stamp newer than 2026-12-27 | code | FREE | no | NOT RUN | NOT RUN | `docs/ARCHITECTURE.md:1` |
| F19-13 | Neon -> R640 Postgres + Hyperdrive decision/ADR | ADR recorded or migration done | code | FREE | yes | NOT RUN | NOT RUN | `docs/ARCHITECTURE.md:1` |
| F19-14 | Staging/preview target exists and is reachable for STAGE cases | deploy.yml preview deploy (branch verify-preview) yields a *.pages.dev URL; STAGE cases run only against it with test data; UNVERIFIED that the URL is stable or has seeded test org + test-mode Stripe | code | FREE | yes | NOT RUN | NOT RUN | `.github/workflows/deploy.yml:646-654` |

## F20 — Confab maximization backlog (tracked gaps; not failures)
Sources: confab section 2 force-multipliers; not on main unless noted

| id | check | expected | driver | cost | door | PROD | STAGING | evidence |
|---|---|---|---|---|---|---|---|---|
| F20-01 | /challenge shareable public score card page | UNBUILT: no src/app/challenge route | web | FREE | yes | NOT RUN | NOT RUN | absence: ls src/app has no challenge directory (2026-12-27); absence only |
| F20-02 | UTM/ref attribution (?ref=selfprime/ringtwice/wordisbond) captured | UNVERIFIED | code | FREE | yes | NOT RUN | NOT RUN | (UNVERIFIED: grep -n "ref=\\|utm" src/lib/posthog.ts not matched; capture of ?ref not shown by code) |
| F20-03 | SelfPrime cross-link embeds xpelevator practice | external site change; founder door | web | FREE | yes | NOT RUN | NOT RUN | src/app/practitioner/page.tsx:36 (external site change; this page only is ours) |
| F20-04 | Voice upgrade R-121 (Deepgram/ElevenLabs behind provider seam) | roadmap | code | FREE | yes | NOT RUN | NOT RUN | `docs/REQUIREMENTS.md:116` |
| F20-05 | Parked: multiplayer/cohort analytics/adaptive difficulty (R-903) | must NOT be built; confirm absent | code | FREE | no | NOT RUN | NOT RUN | `docs/REQUIREMENTS.md:126` |
| F20-06 | Rejected: retail self-serve signup (R-900) vs magic-link self-signup | DOCUMENT tension: magic-link intent=operator self-serve vs 'no retail signup'; founder ruling needed | code | FREE | yes | NOT RUN | NOT RUN | `docs/REQUIREMENTS.md:123`, `feedback_channel_first_vending_machine.md` |
| F20-12 | Invite redemption path (consume verifyInviteToken, join org, single use) | UNBUILT: a sign-in/accept route verifies email+org+role+TTL and joins the user; reused/expired/tampered token rejected | API | STAGE | yes | NOT RUN | NOT RUN | `src/lib/invite-token.ts:115`; absence: no caller in src/ (links F11-08) |

## Standards trace (documented rule -> case -> code)

| S | rule | cases | code |
|---|---|---|---|
| S1 | Every /api/* read authenticated + tenant-scoped (CLAUDE.md hard rule 2) | F14-01,F14-02,F14-03,F4-24 | `src/middleware.ts:95`, `src/lib/auth-api.ts:51`, `src/lib/session-access.ts:37` |
| S2 | Never leak Scenario.script to non-admin (CLAUDE.md hard rule 3; R-021) | F4-02,F9-01,F9-10,F1-11 | `src/lib/scenario-safety.ts:27`, `src/lib/scenario-packs.ts:1228` |
| S3 | No 'AI' in user-facing copy (CLAUDE.md; R-130) | F18-01,F18-02 | `e2e/smoke.spec.ts:22` |
| S4 | Security headers on every response (R-023) | F16-01,F16-02,F16-03 | `next.config.ts:50` |
| S5 | Raw parameterised SQL at request time (CLAUDE.md data layer) | F14-11 | `src/lib/db.ts:1` |
| S6 | Webhooks event-ID idempotent (R-076) | F6-12,F10-15 | `src/app/api/telnyx/webhook/route.ts:40`, `src/app/api/billing/webhook/route.ts:5` |
| S7 | Public routes rate limited (R-025) | F1-10,F2-10,F13-03 | `src/lib/rate-limit.ts:54` |
| S8 | DISABLE_AUTH retired (R-080) | F2-18 | `src/lib/auth-api.ts:51` |
| S9 | Scoring never silently discards; status honest (R-033,R-035) | F7-02,F7-03,F15-07 | `src/lib/session-scoring.ts:45` |
| S10 | Per-seat modality gating (R-042) | F4-07,F6-07,F10-20 | `src/lib/plans.ts:127` |
| S11 | Founder: channel-first, no retail (feedback_channel_first_vending_machine.md; R-900) | F20-06,F3-12 | `docs/REQUIREMENTS.md:123` |
| S12 | Founder 12-17: proofs re-run after every deploy (feedback_always_be_testing_2026-12-17.md) | F19-07 | `/.github/workflows/deploy.yml:658` |
| S13 | Conventional commits / deploy not done until self-verify green (CLAUDE.md) | F19-06 | `/.github/workflows/deploy.yml:430` |
| S14 | Telephony behind provider seam (R-902) | F6-20 | `src/lib/telnyx.ts:133` |
| S15 | Never trust build-time env; runtime secrets from binding (R-075) | F19-08 | `src/lib/runtime-env.ts:1` |
| S16 | Law 5 honesty: no live phone claim while connectionId=false (confab) | F6-02,F18-10 | `src/app/api/health/route.ts:31` |

## Outside sources

| X | source | URL | cases |
|---|---|---|---|
| X1 | OWASP ASVS 4.0.3 V2 Authentication, V3 Session, V4 Access Control | https://owasp.org/www-project-application-security-verification-standard/ | F2-*,F14-* |
| X2 | OWASP API Security Top 10 2023: API1 BOLA, API2 Broken Auth, API4 Resource Consumption, API5 BFLA | https://owasp.org/API-Security/editions/2023/en/0x11-t10/ | F14-*,F1-10,F2-10,F4-11 |
| X3 | OWASP Forgot Password cheat sheet (single-use, short-lived tokens, no enumeration) | https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html | F2-02,F2-06 |
| X4 | WCAG 2.2 AA (1.4.3 contrast, 2.1.1 keyboard, 2.4.7 focus, 2.5.8 target size) | https://www.w3.org/TR/WCAG22/ | F18-05..F18-09 |
| X5 | Stripe webhooks: verify signature, 5-min tolerance, idempotent handling | https://docs.stripe.com/webhooks | F10-11..F10-18 |
| X6 | Stripe Checkout / Prices lookup_key | https://docs.stripe.com/api/prices | F10-09,F10-10 |
| X7 | Telnyx webhook signature verification and Call Control (gather_using_speak) | https://developers.telnyx.com/docs/voice/programmable-voice/voice-api-webhooks (GET 200 on 2026-12-27; page content not read) | F6-10..F6-14 |
| X8 | TCPA, 47 U.S.C. 227 (automated/prerecorded calls) | https://www.law.cornell.edu/uscode/text/47/227 | F6-19 |
| X9 | California Penal Code 632 (all-party consent recording) as the strictest-state example | https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=PEN&sectionNum=632 | F6-19 |
| X10 | GDPR Art. 15 access, Art. 17 erasure | https://gdpr-info.eu/art-15-gdpr/ | F17-01..F17-04 |
| X11 | CCPA/CPRA consumer rights | https://oag.ca.gov/privacy/ccpa | F17-01..F17-04 |
| X12 | CAN-SPAM guide (transactional email) | https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business | F17-09 |
| X13 | FTC: substantiation of advertising claims / AI-claims enforcement | https://www.ftc.gov/business-guidance/advertising-marketing | F18-10 |
| X14 | Resend send-email API (errors, sender domain verification) | https://resend.com/docs/api-reference/emails/send-email | F2-07..F2-09,F11-07 |
| X15 | MDN Web Speech API support matrix | https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API | F5-* |
| X16 | Groq API reference (streaming, error codes) | https://console.groq.com/docs/api-reference | F15-* |
| X17 | OWASP CSV Injection | https://owasp.org/www-community/attacks/CSV_Injection | F12-07 |
| X18 | Real complaints (research pass 2026-12-28, one standard search): latency is the lowest-rated core feature in AI sales roleplay (G2 analysis of 430+ reviews, 8.5/10): https://learn.g2.com/ai-sales-roleplay ; voice-recognition problems disrupting role play cited in 8 Second Nature reviews: https://g2.com/products/second-nature-ai/reviews . Repetitive/canned-reply complaints NOT found in this search (UNVERIFIED; needs a Reddit/Capterra pass). Maps to F5 voice latency cases and F1-03 reply quality | PARTIAL | https://learn.g2.com/ai-sales-roleplay |

## Full-wave run order

**Wave 0 (minutes, FREE, parallel by driver, no credentials):**
1. code/static: F14-01, F16-06, F16-11, F19-*, F2-04/05/08/17/18, F10-13/19, F15-02/03/07, F9-02..04/10 (grep + read; no suite run on this host — heavy suites CI-only; targeted single tests under `systemd-run --user --scope -p MemoryMax=4G -p MemorySwapMax=0`).
2. API anonymous GET/POST (rate-aware, one request each): F1-04..08, F2-03, F13-01, F14-02, F16-01/02, F6-03 (401 only), F10-05.
3. web render: F1-01, F18-01/03/04, F2-01 via Playwright public smoke (`e2e/smoke.spec.ts`) in CI.

**Wave 1 (STAGE, needs a seeded test org + member + admin + second-tenant admin; preview deployment):**
F4, F7, F8, F9 import/upgrade, F11, F12, F13 writes, F14 cross-tenant, F3. Run isolation cases (F14-03..06) first — a leak invalidates the rest.

**Wave 2 (CHEAP, Groq tokens):** F4-09..12, F4-26 canary, F7-01, F15-02/03 with injected empty-stream provider, F5 voice on a real device.

**Wave 3 (founder door / MONEY, serial):** Stripe test-mode checkout->webhook->plan (F10-09, 15-18); Resend delivery (F2-02/07); Google/GitHub OAuth (F2-14..16); Telnyx call (F6-09, 13..17, F6-25) only after the founder provisions connection/webhook (F6-01) and a test number; once provisioned the owned-line runner carries NO daily dial cap (`feedback_no_test_dial_caps_2026-12-21.md`); Stripe live-mode (F10-10).

**After every prod deploy (founder 12-17):** Wave 0 API/web cases + F15-01 commit==main + F6-01 telephony readiness.

## Founder-only blockers
1. **Telnyx provisioning**: TELNYX_CONNECTION_ID and TELNYX_WEBHOOK_URL absent in prod (F6-01 FAIL). Blocks F6-09..F6-17 and any honest Phone-tier claim; also needs a test phone number (last 4 only in logs). Telnyx filing text, when submitted, stays minimal (`feedback_telnyx_filing_minimal_2026-12-25.md`). No per-day dial cap on owned-line test runs (`feedback_no_test_dial_caps_2026-12-21.md`).
2. **Stripe**: test-mode keys/webhook secret for staging; live-mode price creation and go-live gate (F10-09/10/15..18); pricing ratification Law 4 (F10-04).
3. **Resend**: RESEND_API_KEY + verified sender domain in prod (F2-02/07/09, F11-07). Without it magic-link silently sends nothing.
4. **OAuth apps**: Google and GitHub client IDs/secrets and redirect URIs (F2-14..16).
5. **Cross-provider LLM fallback keys** (LLM_FALLBACK_URL/API_KEY/MODEL, CF_AI_GATEWAY_URL) (F15-04..06).
6. **Policy rulings**: magic-link self-serve vs R-900 'no retail signup' (F20-06); single-use magic link (F2-06); consent/recording notice wording (F6-19, F17-06); retention + deletion go (F17-03/04); Practitioner pack claims review (F9-04).
7. **Public go**: any announce/post of /challenge, vertical pages or pricing needs an explicit go, not an ambiguous yes (feedback_ambiguous_yes_is_not_a_public_go_2026-12-18.md).
8. **Infra decisions**: Neon -> R640 Postgres + Hyperdrive ADR (F19-13); RLS residuals (#157) (F14-10).
9. **Redeemer for signed invite tokens** (F11-08 known gap, F20-12): build or retire the invite link.
10. **Staging environment**: confirm the verify-preview deployment has a seeded test org + test-mode Stripe (F19-14); until then all 72 STAGE cases are unrunnable.
11. **Law 7 two-family review of PR #358** (red scopes Auth + Money): receipt UNVERIFIED (F19).
