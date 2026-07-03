# Pendi — Goals Model (pursuits, quotas & the leisure trichotomy)

How Pendi models the finite things a person wants to *finish*, the time budgets
they want their cycles to respect, and the difference between a hobby, an
amenity, and a goal. Sources live in
[`docs/research/`](research/README.md#pursuits-quotas--leisure-goalsmd); the
constants this document quotes are encoded in
`packages/ts/engine/src/catalog.ts` (`PURSUIT_TUNING`, `QUOTA_TUNING`) and
itemized in [`research/EXTRACTED_PARAMETERS.md`](research/EXTRACTED_PARAMETERS.md).

## The leisure trichotomy (Stebbins, serious leisure perspective)

Three different shapes of leisure, three different data shapes — completion
semantics belong to exactly one of them:

| SLP form | Pendi entity | Shape | Completion? |
|---|---|---|---|
| **Serious leisure** — systematic practice with a skill "career" | recurring `Goal` on the profile (settings → **Hobbies**) | cadence/week, duration, preferred window — schedule seeds | never — practices recur |
| **Casual leisure** — immediately rewarding, no training, no terminal state | `Amenity` (sim rig + Gran Turismo, VR headset, park) | label + capability tags; sessions are repeatable need-satisfaction | never — no finish line exists |
| **Project-based leisure** — short-term, moderately complicated, finite | **`Pursuit`** (Goals tab) | progress toward a total, optional target date | yes — that's the point |

The game test (Przybylski 2010): an *open-ended* game (racing sim, sandbox,
live-service) is a repeatable need-satisfaction engine → amenity; a *narrative*
game with a terminal state (Hollow Knight: Silksong, RDR2) → pursuit candidate.
Amenity titles get no totals, no completion talk, and **no hour caps** —
playtime volume is not the risk factor, obsessive motivational quality is, and
that grows from need-thwarted days, not from games. The LLM classifier
(`classify_game_amenity`, heuristic fallback in
`engine/pursuits.ts:classifyGameHeuristic`) encodes exactly this criterion.

## Pursuits

```
Pursuit = { id, title, kind: finish-game | finish-show | finish-book | milestone | one-off | eternal,
            mediaId? (TrackedMedia link), progress { unit, current, total?, minPerUnit? },
            targetDate?, linkedGoalLabel?, affordances?, sortOrder?, status: active | done | shelved,
            log: PursuitLogEntry[], createdAt, completedAt? }
```

Every pursuit, hobby, and commitment carries **nature tags** — a
combinable set, never a single box: a funeral is `social + obligation`;
community service is `social + obligation`; a work meetup is `social +
obligation + leisure`; anime with friends is `personal + social +
leisure`; the CAT exam is `obligation`. Three budget tags say *whose time
it is* (self-concordance, Sheldon & Elliot 1999; want-to/have-to
motivation, Milyavskaya et al. 2015: want-to goals meet fewer temptations
and obstacles and are likelier to be attained; have-to goals need
scheduled structure). The fourth — `leisure` — is the time's *character*:
restorative play rather than effortful work, wherever it lives
(harmonious vs obsessive engagement, Vallerand 2003).

**Labels are the user's call, never auto-assigned** — leetcode is work
for most and genuine leisure for some. Forms show a mechanical default
(category/kind-derived) the user can flip; the LLM asks one short
question when ambiguous, unless the profile/bio settles it (a pro
gamer's ranked grind is `personal`, *not* leisure).

Budget resolution from a tag set, in priority order:

1. `obligation` present → kind `work`: the minutes are owed and live
   under the obligations ceiling, even when the time is social (the
   funeral) — have-to work dressed as "you time" undermines the
   detachment that makes leisure restorative (Sonnentag & Fritz 2007).
2. else `social` → kind `connection` (the social budget);
3. else → `personal` (you-time).

The `leisure` tag never moves minutes; it colors them. The balance layer
reads tags cross-cuttingly: `connectionMin` counts connection-kind blocks
PLUS social-tagged blocks in other budgets (the funeral still carries
connection), and `leisureMin` sums leisure-character minutes everywhere.

**The leisure lens** (`QuotaReport.leisure`, band 1–5 h/cycle): a lens,
never a quota. (With `focusStyle.recharge = "engaged"` set, mastery/create
minutes count toward it at a discounted weight — [`ATTENTION_STYLE.md`](ATTENTION_STYLE.md) §3.) Leisure is simultaneously a *need* (recovery — Sonnentag
2007; well-being rises with discretionary time to ~2 h — Sharif 2021), a
*luxury* not every day can afford (time poverty — Giurge, Whillans &
West 2020: thin leisure on a loaded day is circumstance, never a
failing), and in persistent excess a quiet thief of health, wealth, and
responsibility (Sharif 2021's decline past ~5 h when spent passively;
obsessive vs harmonious passion — Vallerand 2003). States none / thin /
ok / high; copy stays kind at both ends and only ever names excess as a
multi-day pattern, not a verdict.

**Needs vs budgets, two views.** The cycle donut shares each minute
exactly once (budgets — where the hours live); the needs bars beside it
let one minute feed several needs at once (a meal while watching anime
fills upkeep, you-time, AND leisure). Two more lenses ride along:
**movement** (body — WHO 2020's 150–300 min/week ≈ 20–60 min/cycle band,
device-measured workout minutes beating the plan) and **deliberate
practice, per stream** (Ericsson 1993: the ~0.5–4 h/day envelope belongs
to ONE skill being trained — 3 h of piano and 2 h of drawing are two
healthy streams, never a five-hour aggregate. Each practice the day
holds gets its own bar; the workday's focus is not practice and is never
counted; there is deliberately NO aggregate "thinking" band). All lenses
are observations, never alarms.

The day's one suggested session is **quota-matched**: among eligible
pursuits, the one whose budget runs furthest under its target leads, the
gradient breaks ties, and a deadline inside the horizon outranks leisure.
Obligation-tagged pursuits are deadline-driven (target date ≤ ~90 days →
a daytime focus session inside the ceiling; days already carrying the
standing `pursuit-study-<id>` block are left alone). Generic hobby blocks
(the standing schedule) remain the fallback when no pursuit fits.

**Exams are pursuits, never hobbies.** The exam meta-flow (sitting-time
pinned practice, confirm-your-slot reminders) lives on the Goals tab: it
creates an obligation pursuit plus a standing `work`-kind practice block
pinned to the exam's typical sitting slot (skill consolidation is
time-of-day specific — train at the hour you must perform), re-pinned when
the real slot is confirmed.

An **eternal** pursuit ("perfect the piano") is a lifelong practice: no
`total`, no `targetDate`, no goal distance — ever. It only accumulates;
`applyProgressLog` never clamps or auto-completes it, no session suggestion
or finish push can target it, and the AI speaks to accumulation and craft
("240 hours into the piano"), never to remaining or "almost done". The
*scheduling* of a recurring practice stays with hobbies (`profile.goals`);
the eternal pursuit is its lifetime ledger.

- **Goal distance** is proportional, not absolute (Kivetz 2006):
  `d_t = (total − current) / total`. People naturally accelerate ~20% as `d_t`
  shrinks; Pendi's job is to ride that gradient, never to manufacture it.
- **Endowed progress** (Kivetz 2006; Nunes & Drèze 2006): creation credits any
  pre-existing progress — watched episodes, hours already played, the HLTB
  main-story estimate as the default game total. A started thing never renders
  at 0%.
- **Explicit logging** (Harkin 2016): progress is recorded by a deliberate
  one-tap act. Auto-detected progress (new watched episodes) is *offered* and
  only logged once the user confirms. Recording beats passive tracking
  (d 0.43 vs 0.29); telling someone roughly triples the private effect — the
  weekly review chat moment (`quotas.weekAnchor`, default Monday — a fresh-start
  landmark, Dai 2014) makes Pendi the recipient.
- **Pace feedback** (Locke & Latham 2002): copy states the current trajectory
  ("at ~2 h a week you'll finish around Jul 5") and, when a target date exists,
  the required pace. Informational, never red, never a streak.
- **The HLTB pace map** (`@pendi/hltb`, shared wrapper over HowLongToBeat's
  search): game search enriches media with main / extras / completionist
  hours; promotion prefills the main-story total; and chat carries the full
  map on game pursuits so a STORY position converts to hours — "I just hit
  act 3 of BG3" → the model estimates the hours typically played by then
  against the ~116 h extras run, logs the absolute current, and says the
  conversion aloud for correction. "Going for 100%" re-aims `total` to the
  completionist figure in the same call.

## Suggestion vs finish push

Two distinct mechanisms, both deterministic in the engine:

**Evening pursuit suggestion** (`placePursuitBlock`, mirrors the release-block
suggestion): when an active pursuit has `d_t ≤ 0.33`, a free evening gap
≥ 45 min exists, no push block is already placed, and no pursuit completed
within the cooldown — one warm, dismissable block is suggested ("…only if it
sounds fun"). Dismissal is the ordinary per-day `exclude` override; it leaves
no trace.

**Finish push** (`composeFinishPush` → temporary ranged `ScheduleVersion`):
user-initiated only — from the pursuit card or the `plan_finish_push` chat tool
— and eligible at `d_t ≤ 0.25` over a range ≤ 14 days.

- Per-day minutes: `clamp(ceil(remainingMin / days), 45, 120)` — the 120-min
  ceiling keeps a push harmonious rather than obsessive.
- The push lands as a recurring block (`uid: pursuit-push-<id>`) in a **new
  schedule version with `priority 10` and `validFrom/validUntil`** — the
  standing temporary-version mechanism from
  [SCHEDULING.md](SCHEDULING.md#append-only--immutable-history). When the range
  ends, resolution falls back to the base version automatically; nothing needs
  cleanup.
- **Pause rules**: if the evening band can't fit the push, *discretionary*
  recurring blocks are omitted from the push version — `goal-*` leisure blocks
  in categories play/read/create only. Never social, relax, or exercise; never
  anchors (meals, gentle start, wind-down); never commitments. Paused blocks
  return by themselves after `validUntil`. Shielding a booked slot this way is
  the single largest implementation-intention effect (d = .77, Gollwitzer &
  Sheeran 2006).
- **Cancel = restore by append**: versions are append-only, so cancelling
  filters the push block out of the effective set and appends that restored set
  with the same range/priority — newest wins the tie.
- **Cooldown** (`cooldownDays = 3`): right after any pursuit completes, no new
  push and no next-pursuit suggestion — effort resets to baseline after a
  finish (Kivetz 2006); the win gets to breathe.

**Known caveat — single-version shadowing.** Day resolution picks *one*
effective version (highest priority covering the date, newest first). While a
push range is active, a base-schedule edit made *during* the range stays hidden
until the range ends. Push confirmations and chat summaries therefore always
state the range; this is accepted v1 behavior, documented here on purpose.

## Quotas — per cycle, not per calendar day

`profile.quotas = { sleepMin?, youTimeMin?, socialMin?, obligatedMaxMin?,
weekAnchor }`, all interpreted **per wake→sleep cycle** — the engine's native
unit (`DayBalance` is computed per cycle; calendar dates are just viewports,
which keeps quotas meaningful for night-shift rhythms). Two principles bind
every consumer: **reality over allotment** (where the device measured
something — sleep — or the user logged it — social / you-time `CycleActuals`
— that number speaks, not the plan) and **the
user's definitions are canonical** (their targets widen any suggested band so
their own number can never read as out-of-bounds; their schedule alone
defines a *free day* — `obligated.loaded: false` — never the calendar, which
means nothing to a retail worker's Saturday or a cram student's Sunday).

- **Sleep**: default = the age-banded `sleepNeedMin()` already in
  `engine/health.ts` (NSF bands: adults 7–9 h). A soft target with a 30-min
  slack before any note appears — never an alarm.
- **You-time**: SOLO discretionary time — social is its own category, never
  folded in. Floor 120 min, ceiling 300 min, default target 210 min (Sharif
  2021's 2–5 h band and 3.5 h midpoint). Under the floor, the day note is
  **pressure relief** ("the squeeze is the schedule, not you") because the
  too-little side is mediated by stress. Over the ceiling there is **no
  warning** — excess discretionary time only dents well-being when spent
  passively, so suggestion copy simply leans active / social / mastery
  (Sonnentag & Fritz's recovery affordances: detachment, relaxation, mastery,
  control — and control means Pendi offers, never locks).
- **Social**: connection-kind time, reported beside you-time (not inside it).
  Default target 60 min/cycle with a 30 min floor and 240 min ceiling — a
  pragmatic default (US time-use averages hover near ~40 min/day of
  socializing; the connection–health literature grounds "too little
  isolates"), evidentially softer than the sleep bands, so the user's own
  number matters more than usual. A user target of **0 is a valid choice**
  and is respected in silence — no thin-connection notes, ever. Day notes
  fire only on a user-set target.
- **Obligated max**: a soft ceiling on per-cycle obligation; `over` surfaces as
  an honest conflict note, not a veto.
- The engine reports adherence per expanded day as `GeneratedDayPlan.quota`
  (`quotaReportFor`), which the Goals tab charts across the last ~14 cycles.
- **The donut & its reflection**: each cycle also renders as a wheel (sleep /
  obligations / you-time / social / upkeep), browsable a fortnight back and a
  week ahead. Past cycles carry their overrides (what actually happened);
  future cycles are the plan as it stands. Measured sleep replaces the
  planned slice when the phone has synced that night, with the freed (or
  borrowed) minutes flowing through the unplanned share — the wheel shows the
  day that happened, not the day on paper. The reflection's tense is strict
  and anchored on the CLIENT's local date: present continuous for today (the
  day is still unfolding), simple past for revisits, plan-speak
  ("would hold") for days ahead. One sentence beneath it
  comes from the reflection seam: the engine supplies the numbers and
  states, the AI finds the human angle using `profile.bio` and age — a
  light-obligations day may gently note that structure has its own comfort
  for someone with a conventional job or studies, and says nothing of the
  sort for a bio that blurs the work-life line (retired, self-employed,
  caregiving, sabbatical). Keyless deployments get a deterministic state
  line; the sparkle marks AI-written words.

### The social-battery modifier (`profile.personality`)

Introvert / extrovert / unset — a *modifier, never a box*. It changes no
target and no band; it only decides which reality Pendi invites the user to
log on the Balance page, and how the words weigh it:

- **Introverts log social hours** — time with people is energy deliberately
  spent, so the explicit recording (Harkin 2016, same principle as pursuit
  logging) goes where the effort is. Thin social on their own say-so is
  logged, not judged; a big social day earns "guard some quiet to recharge".
- **Extroverts log you-time hours** — solo time is their deliberate act;
  carving it gets honored ("counts double"), and a packed social day is
  their element, never an excess.
- **Unset** invites neither; whatever the user volunteers (in chat, via
  `log_cycle_actuals`) is still honored.

Logged actuals ride `BalanceDay.actuals`, pin their donut slice (deltas flow
into you-time exactly as measured sleep does), repaint the fortnight charts,
and reach the reflection model as `socialLogged` / `youTimeLogged` facts. The
AI never names the trait back to the user.

## LLM seams (the science stays deterministic)

Same doctrine as the [energy model](ENERGY_MODEL.md#core-principle-deterministic-science-warm-copy):
the engine decides *what and when*; language models only classify and phrase.

- **Classifier** (`game-classifier.service`): amenity-vs-pursuit disposition
  with the SLP criterion in the system prompt; keyword heuristic floor so
  self-hosted / keyless deployments still work; 7-day cache.
- **Chat tools**: `list_pursuits`, `create_pursuit`, `log_pursuit_progress`,
  `plan_finish_push`, `cancel_finish_push`, `set_quotas`,
  `classify_game_amenity` — all thin delegates into the same services the REST
  routes use. The chat context block carries active pursuits (with `d_t`,
  remaining minutes, required pace) and today's quota report, plus a
  `reviewDue` flag on the week anchor.
- **Copy refinement**: the plan generator's payload includes pursuit context
  and the quota report only when relevant, so the Haiku rewrite can speak to
  closeness warmly — never pressure, never streaks.
- **Persona rules of tone**: celebrate distance covered, never scold distance
  left; credit existing progress; confirmed-then-logged progress; pushes are
  user-initiated; post-completion cooldown; open-ended games are amenities;
  tight you-time gets relief, abundant you-time gets ideas.
