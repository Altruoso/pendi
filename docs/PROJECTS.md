# Pendi — Projects Model (multi-step, deadline-driven tracking)

Projects are the structured sibling of pursuits: a goal decomposed into ordered
steps with dependencies, three-point effort, and (optionally) a deadline the
engine schedules toward. This document is the science of record; the
deterministic parts are implemented 1:1 in `packages/ts/engine/src/projects.ts`
(constants in `catalog.ts` `PROJECT_TUNING`), the data model is Zod in
`packages/ts/types/src/projects.ts` (`Project`, `ProjectStep`, `ProjectSchedule`),
and the vendored sources live in [`docs/research/`](research/README.md#projects--scheduling-estimation--health-projectsmd)
with per-number extractions in
[`research/EXTRACTED_PARAMETERS.md`](research/EXTRACTED_PARAMETERS.md).

> **Bullets marked NOT IMPLEMENTED / NOT SURFACED state intent, not behaviour.**
> The reasoning and citations are kept because we still mean them; the marker is
> there so nobody reads a formula in this document as a description of the code.

> **Auto-archive is derived, never stored.** An active project whose
> `targetDate` has passed presents on a "past their date" shelf
> (`effectiveShelf` / `pastDue` in `engine/projects.ts`) and the engine stops
> placing sessions for it — no cron, no status mutation, and a new date brings
> it right back. Due TODAY still counts as active.

> **Honesty & ethics.** Deadline math is where planning tools turn into
> taskmasters. Ours must not: the health signal is a comfort cue with honest
> options ("more time per day, a later date, or less scope"), never an alarm.
> Where a constant is an engineering calibration rather than a measured
> finding, this document says so.

## The shape

- A **project** carries a title, an optional `targetDate`, nature tags
  (default `obligation` — deadline work draws from the obligated budget,
  under the ceiling), an optional `dailyBudgetMin`, optional
  `workingDays`, and an optional **`commitment` pairing** (below).
  `dailyBudgetMin` is **per working day**, not per cycle — the field's own
  doc comment said "per-cycle" while `capacityFill` has always spent it inside
  the per-day loop. The code was right; the wording was wrong.
- A **step** is a leaf work package: three-point effort, optional
  `dependsOn` (a DAG; cycles rejected at the door), optional `targetDate`,
  a status (`todo | in-progress | done`), logged minutes, and three pieces
  of the user's own hand the fill honors: `notBefore` (start no earlier
  than — the classic SNET constraint, what dragging a bar's start writes),
  `dayBudgets` (per-day minute pins: "on THIS date, exactly N minutes";
  0 = a rest day for the step), and `breaks` (declared pause periods —
  inclusive date ranges that get literally zero minutes). "Blocked" is
  always derived from `dependsOn`, never stored.
- Everything the engine computes (`ProjectSchedule`) is **recomputed like a
  day plan** — no schedule state is persisted, so replanning is free and the
  baseline can never go stale (Herroelen & Leus 2002: continuously updating
  the chain beats frozen baselines with arbitrary triggers). Pins and SNET
  dates are user INPUT stored on the step — confirmations the fill schedules
  around — never computed schedule state.

Step granularity follows the WBS tradition scaled to one person: the 100%
rule and mutual exclusivity are invariants (NASA/SP-2010-3404; PMI's 8/80 is
the numeric lineage), so the step editor nudges — never blocks — outside
`stepNudgeMinMin = 15` ("fold this into a checklist?") and
`stepNudgeMaxMin = 240` ("worth splitting?" — 4 h ≈ one cycle's project
capacity, the personal-scale reporting-period rule, GAO-16-89G BP3/4).
Depth is deliberately flat: a project → steps, ragged detail welcome
(NASA guideline j: depth follows risk, never uniformity).

## Effort: PERT three-point, honestly synthesized

Each step's expected effort and spread (Malcolm 1959; error bounds per
MacCrimmon & Ryavec 1962):

```
te = (O + 4M + P) / 6        σ = (P − O) / 6        var = σ²
```

- `M` = the user's most-likely estimate (`estimateMin`), default
  `defaultStepEstimateMin = 60` when unset.
- When only `M` is given, the engine synthesizes an **upward-skewed** range —
  `O = 0.85·M`, `P = 1.5·M` (`synthO`, `synthP`) — skewed up because
  elicitation error runs asymmetric (MacCrimmon & Ryavec: pessimistic bounds
  err upward) and field overruns run 1.24–1.84× (Buehler 1994). With
  `focusStyle.timeSense = "optimistic"` the synthesized `P` widens to
  `1.75·M` (`synthPOptimistic`) — the padding lands in the pooled buffer,
  never on the step (see below). Calibrated defaults, labeled as such.
- A step marked `dread` (the per-task appeal) widens its SYNTHESIZED
  pessimistic leg by `dreadSpreadFactor = 1.25` — avoidance and re-approach
  are real risk, and it pools into the buffer, never onto dates; an explicit
  user-entered pessimistic figure is never second-guessed.
- The user's own estimate is never discarded or silently replaced —
  predictions stay rank-valid (r = .36–.77, Buehler 1994) — it is only
  buffered around.

**Why per-step estimates are NOT multiplied up:** the planning fallacy says a
best guess is ≈ the 30–40th percentile outcome (Buehler 1994: theses predicted
33.9 days, actual 55.5; even stated worst cases underestimated the median).
CCPM's answer — adopted here — is to treat the user's estimate as the
_aggressive_ (≈50%) figure and pool all safety into **one visible buffer** at
the end, because per-task padding is eaten by Student Syndrome and
Parkinson's Law (~⅔ of estimators admit embedding safety; padding didn't
convert to earliness — Ghaffari & Emsley 2015). Pendi therefore never renders
per-step due dates with embedded slack.

## Commitment projects: work that belongs to somewhere you already are

Not every project is personal. The report is part of the job; the coursework is
part of the class. Modeling those as free-time work is simply wrong: it invents
evening hours for effort the user is already sitting in a building for, and it
double-counts their obligated day. A project may therefore be **paired to a
commitment** — `commitment: { id, timing? }`, keyed by the commitment's own
`id`, so renaming or reordering commitments never breaks the link.

**Timing has two values, and the distinction is physical, not stylistic:**

- **`during`** — sessions are carved out of the commitment's own span. You are
  there for eight hours; the work belongs in them.
- **`around`** — the pairing is calendar and context only; sessions place in
  ordinary free time. You cannot write the lab report _during_ the lecture.

Absent, `timing` derives from the commitment's type (`defaultPairTiming`),
keyed off the `HOSTS_ITS_OWN_WORK` set in `catalog.ts` rather than a branch, so
a new `CommitmentType` is a decision someone makes rather than one it inherits:
`work` → `during` (a commitment you sit inside can host the work it generates),
everything else → `around`. `other` is deliberately not a member — it is the
catch-all, so it is the type whose hours we know least about, and `around`
assumes less. A default, never a verdict — the editor shows it and the user's
pick always wins.

What a pairing changes, in the engine:

- **The capacity calendar.** A paired project runs on the days its commitment
  runs, for BOTH timings (the coursework rides the class's week). The project's
  own `workingDays` still narrow it — picking Fridays out of a Mon–Fri job means
  Fridays, never Fridays plus the rest — they never widen it.
- **The daily budget**, for `during` only: capped at the commitment's
  **headspace** — `Commitment.headspaceMin`, the minutes inside it that are not
  meetings — falling back to the whole span when that is unset. A one-hour class
  cannot hold three hours of work whatever the budget says, and an eight-hour job
  cannot hold eight hours of side work either, which the span-only cap used to
  imply. `around` work draws on free time, which the commitment's length says
  nothing about. **The cap is never silent**: the engine emits a note naming both
  numbers whenever it bites.
- **Headspace zero means the container hosts no work**, and it is a real answer
  rather than a missing one — a shift with nothing penetrable in it. The engine
  short-circuits it: nothing places `during`, and nothing divides by it, because
  a zero budget makes the fill's remaining total stop decreasing and turns
  `remaining / budget` into NaN in the candidate sort. The note lives on the
  project, said once — repeating it every morning would be a nudge to undo a
  decision the person made (docs/WELLBEING_EVIDENCE.md §4.5).
- **A calendar that comes out empty.** The project's own working days can
  intersect its commitment's to NOTHING (pair to a Mon–Fri job, then narrow the
  project to weekends). The fill refuses to walk such a calendar — it would
  never terminate — and both the day plan and the project's own timeline carry
  an honest note naming both sides and the two exits.
- **The placement window**, for `during` only: the commitment's own hours ARE
  the window, and the daytime band never applies (a 05:00 shift's work belongs
  at 05:00). The commitment's own block stops being an obstacle to its own
  work — but everything ELSE inside it still is, so lunch, meetings, and earlier
  sessions of the same project all stay busy and sessions stack sequentially
  down the span rather than piling onto each other. The container is identified
  by TIME, not by uid spelling: `schedule.ts` builds commitment uids from a slug
  plus a list index and splits them around lunch, and none of that naming is a
  contract this module depends on.
- **The obligated ceiling.** A `during` session spends minutes the commitment's
  block already contributed, so it is billed ONCE. Counting both would invent
  obligated hours the user never works and fire the ceiling note on an ordinary
  day.

A commitment deleted out from under a project degrades it to unpaired rather
than erroring: the project keeps every session, just on free time again. The
pairing is validated at the door (the id must be one of the user's own
commitments) on both the hosted and on-device paths, so a project can never hold
a pairing the server would reject.

**Two limits, stated plainly.**

_Group allocation ignores the pairing calendar._ `computeProjectAllocation`
takes no `ProjectCapacityCtx`, so it never sees commitments, and its windows
bypass `capacityFill` entirely. On a day it picks that the commitment does NOT
run, `inside` is undefined and the session falls through to the ordinary
free-time sweep — which is exactly the invented-evening outcome this feature
exists to prevent. Solo projects, the common case, are exact; group `during`
pairings are only exact on days the commitment actually runs.

_Pins do not beat the pairing calendar._ "Pins beat gates" below is scoped to
the gates listed there; the working-day walk has always sat outside it (a pin on
a non-working day was dropped before this feature too), and a paired project's
days now come partly from the commitment rather than wholly from the user. A pin
on a day the commitment does not run is therefore still skipped. Pre-existing
shape, wider blast radius: worth closing, and named here so the bolded promise
below is not read as unconditional.

## Parallelism is the default

Real project steps almost never form a straight line. `dependsOn` is the ONLY
sequencing in the model, and it means "physically impossible or wasteful to
start before" — never preferred order. Everything without a dependency runs
in parallel: the CPM float math already treats it so, the AI drafter is
instructed that a fully sequential chain is almost always wrong, and every
surface that shows a blocked step (the list's "waits on", the board card, the
timeline bar) offers the owner a one-tap "it doesn't need to wait" that
clears the chain. On group projects the timeline uses the allocation's
member-parallel windows: two independent steps with different people OVERLAP
on the calendar instead of pretending one person does everything in sequence
(the single-resource fill remains the solo truth — one person genuinely
cannot parallelize themselves).

## Dependencies and criticality (CPM)

Forward/backward passes over the step DAG (Kelley & Walker 1959), computed in
effort-days over the project's capacity calendar (working days ×
`dailyBudgetMin`), not raw calendar days:

```
forward:   ES(s) = max EF(pred)          EF(s) = ES(s) + d(s)
backward:  LF(s) = min LS(succ)          LS(s) = LF(s) − d(s)
           (LF anchored at targetDate; a step's own targetDate caps its LF)
float:     TF(s) = LS(s) − ES(s)         critical ⇔ TF ≤ 0
```

- Near-critical band: `TF ≤ max(1 day, 0.05 × remaining duration)`
  (synthesized from GAO-16-89G's horizon-tailoring examples — GAO gives
  examples, not a formula). **NOT SURFACED.** `nearCriticalFrac` exists in
  `catalog.ts`, but `ProjectStepPlan` carries only a binary `critical`; no
  near-critical state reaches any surface. Tracked in #180.
- **Negative float is a first-class state**, "this deadline needs recovering
  or renegotiating" — never silent compression (GAO-16-89G BP7).
- Float is shared along a chain, so the UI shows chain-level slack, never
  per-step budgets.
- Single-resource caveat: with one person, CPM float alone overstates freedom;
  effective slack = `min(precedence TF, capacity slack)` where capacity slack
  = available minutes before the deadline minus remaining effort.
- Expect few critical steps (~10% in Kelley's du Pont data): new/unplanned
  work routes into high-float steps first, and "give it a push" suggestions
  are offered only for critical ones.

### Cadences — recurring work that never becomes a step

Some project work does not finish: the weekly changelog, the standing review,
invites going out every Monday. A `ProjectCadence` models it, and it is
deliberately **not** a `ProjectStep`, because the whole scheduling apparatus
assumes a step is a finite effort bucket — `capacityFill` terminates on
remaining effort reaching zero, `chainCompletePct` divides by a total, the CCPM
buffer sums per-step safety, and CPM float is meaningless without a finish. An
unbounded step poisons all four.

A cadence is instead designed as a **standing charge on capacity**: it should
consume the day's project minutes _before_ the fill walks the chain, sitting
outside the DAG, the buffer, the Monte Carlo and `chainCompletePct` entirely.

**NOT IMPLEMENTED.** The entity, its routes, its persistence and its form all
exist; `capacityFill` does not read it. A cadence someone declares today is
recorded and changes no schedule. Tracked in #180 — this paragraph states the
contract, not the behaviour, and the two must not be confused while a form is
offering the declaration.

Three recurrence forms, ordered deliberately — `volume` (minutes across a
period, days left open), `weekdays`, `interval`. **The form that builds a
cadence must preselect `volume`**: a volume across a period with the days open
beat a weekday-pinned schedule in the largest field test in the canon (Rai et
al. 2022, N = 9,108; [WELLBEING_EVIDENCE.md](WELLBEING_EVIDENCE.md) §8.3). A
discriminated union has no first-arm default, so left to a component's judgment
the one defaulting decision the evidence asked us to spend gets made by
omission.

When it lands, a cadence must contribute nothing on a project that is not
`active` — on the DERIVED shelf, not stored status, since this codebase never
mutates status when a project stalls. A standing Monday block on something
quietly abandoned is a re-engagement artefact, and those are the one nudge §4.5
asks us not to build.

### Time slices — the declared split of committed time

A `TimeSlice` is the middle layer of the timeline, between "a nine-hour
workday" and "the task I am doing at 11am". It is **net-zero on the calendar by
construction**: it subdivides time the person already gave, and never invents
evening hours for work they are already sitting in a building for.

It does not replace `Project.commitment`. That pairing carries a distinction a
slice cannot express — `around` means "same calendar and context, but the work
happens in ordinary free time", while a slice's container/target relation
always means INSIDE. Where both describe the same project on the same
container, **the slice is the finer statement and wins on minutes**;
`Commitment.headspaceMin` remains the ceiling both are clamped to, and they are
never summed. Surface one control, not two.

`days` narrows the container's own days and never widens them. An `open` slice
— purposeful time with no entity behind it, like three hours of marketing —
carries its name on the target, because the name _is_ the target.

**NOT IMPLEMENTED in the fill.** Slices are declared, persisted and editable,
and the precedence rule above is the contract the engine owes them — but
`capacityFill` does not read a slice yet, so declaring one changes no schedule
today. Same standing as cadences, tracked in #180.

## Capacity fill: which minutes land on which days

A serial fill (the user is one resource) walks working days from today:

- Day capacity = `dailyBudgetMin`. Unset, it is **the week's own forecast**
  (`weeklyCapacity`, `engine/src/capacity.ts`): the median weekday's unclaimed
  daytime minutes, floored at one real session and capped at
  `defaultDailyBudgetMin = 60`. Median so one wide Saturday cannot speak for the
  week; capped because a wide-open week is not a licence for Pendi to plan more
  on its own initiative (§0.0); floored because a fully-booked week returning
  zero is the spin hazard above. A budget the person set themselves always wins
  outright — the forecast only ever replaces the default.
  At placement time the day's real obligated ceiling (`obligatedCeilingFor`,
  docs/GOALS.md) is watched as an honest NOTE, never a gate — reserved work
  is never silently dropped.
- **The forecast is derived from the base schedule, never the day plan.** The
  day places project blocks, which needs the fill, which would need the day —
  so capacity comes from the weekly skeleton (sleep, commitments, breaks,
  wind-down, goals), which is project-independent and already computed. Every
  surface that shows a project's dates resolves the same forecast, so the day
  and the timeline cannot disagree about how much time exists.
- Steps fill in topological order (`dependsOn` first, then `order`), favouring
  **one step at a time** — though `wipStepsPerSession` is **not a real tuning
  key**, and the fill does let a later step take a day's leftover budget, so
  more than one step can advance in a day. The switch-cost reasoning stands;
  the absolute claim overstated the code. Interleaving
  cognitively distinct work burns real switch cost (Rubinstein 2001: 0.65–1.0 s
  per elementary switch, growing with complexity; Mark 2005: 25 min 26 s to
  resume a dropped thread). Little's Law (Little 1961: `L = λW`) is surfaced
  as copy when many projects run at once — a soft cap
  `projectsInFlightSoftCap = 3` warns, never forbids.
- AUTO-FILLED sessions clamp to `[sessionMinMin = 25, sessionMaxMin = 90]` —
  the 90-min ceiling doubles as the hyperfocus overrun cap
  (docs/ATTENTION_STYLE.md). After ~100 min of cognitively demanding
  same-project work the plan inserts a real break, not a micro one
  (a `macroBreakMin`-style constant, were it to exist): micro-breaks restore vigor/fatigue (d ≈ 0.35) but
  demonstrably NOT performance on cognitive work (d = −0.09 n.s., Albulescu 2022) — so break copy promises feeling better, never working better.
  **NOT IMPLEMENTED.** No constant, no code path. Tracked in #180 — implement
  in the fill, or delete this bullet.
- **Pins beat gates.** A `dayBudgets` pin is the user's explicit call for a
  date: the fill allocates the pinned minutes VERBATIM — skipping the
  dependency gate, the `notBefore` gate, the session clamp, the shared daily
  budget, and even the step's remaining effort ("I intend to take 120
  minutes on this" stands whatever the estimate says; only the bookkeeping
  of what's left caps at the remainder). Future pinned minutes stay reserved
  so the auto-fill can never eat the effort a pinned day is owed; a 0-minute
  pin keeps the day clear of that step. Pins are how the timeline and the
  day plan talk BOTH ways: resizing a placed session block on a day writes
  that date's pin, and pinning a date on the timeline changes what that
  day's plan holds.
- **Breaks beat everything.** A declared break period (`step.breaks`, an
  inclusive date range written from the timeline's bar menu) is absolute:
  the fill and the group walk assign literally ZERO minutes inside it —
  no auto session, and a pin on a break day neither lands nor reserves
  effort. Stepping away from one step for a stretch is a first-class,
  guilt-free move: the schedule flows around the break and picks the step
  back up the day after, recomputed like everything else. (A whole-project
  pause stays what it always was: "let it rest" — the shelf.)
- When two different projects must share a day, a
  `contextSwitchGapMin = 25` buffer is charged between them (Mark 2005). The
  same buffer separates a session from any block it would otherwise abut — it
  is what stops project work landing on a coffee break's exact ending minute.
  **Best effort, in three named ways.** The free sweep retries WITHOUT the
  buffer when nothing fits, because breathing room is a preference and the
  session is the point; a goal-hosted session takes its host's own span
  unpadded; and the `during` path applies no buffer at all, since a
  commitment's hours are the window. It also pads only the END of a busy
  stretch, so a session can still finish on the minute the next block starts.
- **When several projects want the same day, the engine reports and does not
  act.** `reconcileProjectBudgets` computes per-weekday demand against the
  forecast — free time, `during` time and a linked goal's own time as SEPARATE
  pools (see "What a project is a kind of"), because summing them invents
  capacity nobody has — and returns the shortfall as data with
  the three levers attached. It deliberately does not rescale: three projects
  declared at ninety minutes a day is the person's declaration, and quietly
  scaling them would move every projected finish without anyone asking. The
  day plan never narrates it; the contract on the exported type is that a
  surface shows it ONCE at the moment of commitment, never as a standing
  scoreboard (docs/WELLBEING_EVIDENCE.md §4.4).

## The pooled buffer and the health signal (CCPM)

Per-step safety margins aggregate into one project buffer (RSEM, Newbold 1998;
formula constants per Geekie & Steyn 2008; Leach's floor):

```
SM(s) = P(s) − M(s)                          (per-step safety, minutes)
PB    = clamp( √(Σ SM²) + 0.15·CC ,  0.25·CC ,  0.50·CC )
```

where `CC` = remaining chain length (Σ te of unfinished steps). The `0.15·CC`
bias term covers merge/error/rework bias (Leach's 5–30% bands); the `0.25·CC`
floor fixes RSEM's proven undersizing on short chains (<10 steps — exactly
personal-project scale); the `0.50·CC` cap is Goldratt's rule, which Geekie &
Steyn showed already exceeds the 99%-confidence buffer.

**Fever chart** (recomputed statelessly on every read):

```
PC = chain complete      = done te / total te        (earned-value flavored:
                                                      a done step earns its
                                                      BUDGET, not its logged
                                                      minutes — NASA/SP-2018-599)
BC = buffer consumed     = 1 − slackDays / PB_days
     slackDays           = working days between projected finish and targetDate
health:  done      all steps done
         ahead     slackDays ≥ PB_days (BC ≤ 0)
         on-track  BC ≤ max(1/3, PC)
         at-risk   BC ≤ max(2/3, PC + 1/3)
         behind    otherwise, or projected finish past targetDate
```

The `max(…, PC)` terms encode the literature's _relative_ zones — burning
buffer no faster than you complete the chain is always green; zones are
narrow early and generous late (Geekie & Steyn 2008; Herroelen & Leus 2002;
zone constants are practitioner canon, labeled tunable). Without a
`targetDate` there is nothing to miss **by design**: health stays `on-track`
and the engine reports only the projected finish — no target, no pressure.

`behind` never shouts. It offers the three honest levers: more minutes per
cycle, a later date, or less scope — and when the remaining plan is provably
over-optimistic the copy says so plainly (the TCPI > CPI + 0.05 re-plan
signal, GAO-20-195G, is future work once per-user logging matures).

## The projected finish is a range, not a date

Once cadences reach the fill, recurring work will reduce what is left for the
chain, so a project carrying them will project a **later** finish than the same
project without. That is not pessimism, it is the arithmetic being honest about
time already spoken for — but it does not happen yet (see § Cadences), and a
finish date today ignores them entirely.

The deterministic chain-sum date is an **optimistic floor** — PERT's
calculated mean is always biased optimistically at path merges, with network
errors of 10–30% of the range (MacCrimmon & Ryavec 1962; GAO-16-89G: two
parallel 60%-likely paths merge at 36%). So the engine runs a **seeded Monte
Carlo** (`mcIterations = 5000`, within the 2.5k–10k industry band):

- Per remaining step, sample a triangular distribution over `(O, M, P)` by
  inverse CDF (exact moments: mean `(a+m+b)/3`, MacCrimmon & Ryavec) — chosen
  because it needs only `sqrt`, which is correctly rounded per IEEE-754, so
  the same seed gives byte-identical output on every platform.
- PRNG = mulberry32 seeded from an FNV-1a hash of the project id + step
  signature — same inputs → same percentiles, so re-renders are stable and
  the engine stays pure (no `Math.random`).
- Serial capacity fill per iteration (one resource serializes the DAG; in
  group mode the DAG forward pass applies), then report **P50** ("likely")
  and **P85** ("a safe promise") finish dates. P85 is the commitment
  percentile (GAO uses P80 as the conservative promise; agile practice
  standardizes P85).

## What a project is a kind of

A project may name the recurring profile Goal it belongs to —
`Project.linkedGoalLabel`, by label, exactly as `Pursuit.linkedGoalLabel`
does. "Digital art" on a drawing project; "Piano" on a repertoire project.

**Why it has to exist.** Placement is otherwise blind to what a block MEANS.
`busyIntervalsOf` maps every block on the day to a plain `[start, end)` — no
kind, no category, no interest — and `firstFreeSlot` returns the FIRST gap
that fits. So a person's own art hour and their drawing project are, to the
placer, two unrelated obstacles, and a drawing session lands wedged against
whatever the morning happened to leave open while the block it obviously
belongs beside sits empty in the evening. There is no scoring subtlety to
tune here: without a declared link there is nothing to match on at all.

**What the link does.** A linked project's sessions prefer to sit INSIDE
today's block for that goal, on the same principle a `during` commitment
pairing uses: the host is not an obstacle to its own guest, so the sweep runs
over the day's busy intervals with the host block filtered out. (Not
`busyInside`, which is Commitment-typed and split-aware; a goal's block is a
single block identified by uid, so it needs none of that.) The session then
carries a `parentUid` naming the host, which is what lets the day render it
nested inside the art hour rather than as a second block colliding beside it —
and it inherits the host's RESOLVED precision (`precision ?? the register
rule`), so nesting work inside a leisure window cannot hand that window back
the crisp clock its rendering exists to withhold (WELLBEING_EVIDENCE §4.2).
This is the one place other than the person that writes `PlanBlock.precision`,
and it can only ever make a block rougher.
When the goal has no block today, or its block cannot hold even a minimum
session, placement degrades to ordinary free-time search. The link is a
preference, never a constraint.

A host that fits a MINIMUM session but not the whole one keeps the session and
shortens it: a 45-minute art hour caps a 60-minute session at 45. That is the
arrangement working rather than the day falling short, so it deliberately does
NOT raise the "couldn't hold every planned session" note — a note driven by a
standing preference would fire every day forever, which is manufactured
pressure (PRODUCT.md) and unread by the second week. The cost is real and
worth knowing: a small recurring block caps every session while the fill still
plans against the full daily budget, so a linked project can run slower than
its projection implies.

**It is always declared, never inferred.** Two people mean different things
by a "drawing" project, and guessing silently relocates someone's work. The
field is on the manual project form and on the LLM tool 1:1, and the user's
choice always wins (AI.md, "AI Is a Feature, Never a Gate"). A label that
matches no current goal degrades to no link, the same
hint-never-an-invariant stance `parentUid` and the commitment pairing take.

**Capacity.** Minutes taken inside a host block are that block's own minutes,
so the obligated-hours tally does not bill them twice. On the GOAL path a
session is excluded only when its host is itself counted — a leisure goal's
block is `kind: "personal"`, not `"work"`, so excluding its guest would count
those obligated minutes zero times and quietly lighten the day.

The `during` path still excludes unconditionally, which is right for the
ordinary case (a commitment's block is `kind: "work"` and contributes its own
minutes) and **wrong for a leisure-tagged commitment** — a standing volunteer
shift, a band practice — where the same zero-count applies. Known, narrow, and
not yet fixed: stated here rather than left for someone to rediscover.

`reconcileProjectBudgets` buckets demand into THREE pools — free, `during`,
and the goal's own time (`CapacityPool.kind: "goal"`, keyed by
`blockSlug(label)` and summed across the day's sittings) — with the same
precedence the placer uses: a `during` pairing outranks a goal link, and a
goal link outranks free time. A forecast that bucketed demand differently from
the placer would be a number nobody could act on, so the goal pool is used
only when it holds at least what the placer needs for one session; below that
the demand goes to free, which is where the placer will put it.

The third pool is not a refinement, it is a correctness fix. `freeMin`
subtracts every skeleton block, goal blocks included, so those minutes were
never in the free pool; charging a linked project's demand there double-counted
it and reported some OTHER project as the one being squeezed. §4.4 exists so a
person can resolve contention, and a wrong name is worse than a wrong total.
A goal that does not run on a given day, runs entirely outside the placement
band, or cannot hold one session contributes no pool at all, and its project
falls back to free — which is exactly where the placer will put that session.
No key rather than a key worth zero: a zero still reads as "there is a pool"
to a presence test, which reported a project wholly squeezed on days its work
schedules without trouble.

## The day mirrors the ideal timeline

`placeProjectBlocks` lays EVERY session the fill (or, on group projects,
the allocation's member-parallel walk) plans for a date onto that day's
plan — one block per (project, step) session: `kind: "work"`,
`activityType: "focus"`, uid `project-<projectId>-<stepId>`. The day plan
and the timeline view are one computation read two ways, so the two
surfaces can never disagree:

- **Accepted work reserves its time.** A step assigned-and-accepted (or the
  owner's own/unassigned work) holds its planned days whether it is blocked
  today or starts weeks out. A blocked step's sessions sit where the fill
  projects them — after its dependencies finish IN THE PLAN — so only a pin
  can put a still-blocked step's work on a day, and that block wears an
  honest "waits on X" chip. A proposed hand-off is nobody's work until
  consented.
- **Anchored at the real today.** The fill runs from `projectsRefDate` (the
  actual today), so a future day's plan shows THAT day's planned sessions,
  never a fresh restart, and past days hold history only. Nothing is
  stored: any change to steps, assignments, pins, or dates reflows every
  member's days on the next read (the Herroelen & Leus stance, unchanged).
- **The user's hand stays on top.** A day's block is dismissable via the
  ordinary `exclude` override on its uid (the UI writes a 0-minute pin
  alongside, so the timeline shows the day going quiet); moving it writes a
  position-only `modify` override the placer honors; resizing writes the
  date's pin — the pin is the single truth for minutes, never duplicated
  into an override. Overrides on `project-` uids are always PATCHES over the
  placed session (legacy `add` rows included), never a second materialized
  block.
- **Ceilings inform, never gate.** Obligation-natured sessions count against
  the obligated ceiling (docs/GOALS.md), but a day past its ceiling gets an
  honest note instead of silently dropped work; a day too full to hold every
  session at size notes the trim. When the day is tight, the
  earliest-target-date project takes the best slot. Sessions placed INSIDE a
  paired commitment are billed once, not twice (see above).
- **Paired `during` work lands in its commitment's hours**, sweeping that span
  instead of the daytime free band, and gets no session at all on a date the
  commitment does not run.

Exam practice keeps strict precedence (a dated exam outranks project
sessions); pursuits place after projects (leisure yields to deadline work,
except on you-time-starved days — the existing doctrine).

For pick-ONE surfaces ("what first?"), the WSJF/EDD ordering remains
available (`pickTodayProject`), reusing the urgency doctrine (`urgency.ts`,
docs/GOALS.md) via Smith's rule — `score = urgencyScore(targetDate) /
remainingDays`, provably optimal for total weighted completion time on a
single processor — with an **EDD override** for any at-risk subset (EDD
minimizes maximum tardiness; both Smith 1956) and anti-starvation tiebreaks
toward the longest-untouched project.

## Group projects (hosted): dividing the work

The division is a **deterministic multi-skill scheduler** (MSPSP), not an AI
call — AI may only annotate the result. Members carry `dailyCapacityMin`,
working days, time off, and skills with self-rated proficiency 1–5.

Algorithm (priority-rule list scheduling; Kolisch & Hartmann 1999; Vermeire &
Vanhoucke 2025; Snauwaert & Vanhoucke 2023):

1. Backward CPM pass → `LF`, `LS`, successor counts.
2. Feasibility gate: every step's `requiredSkill` must be covered by at least
   one member — a missing skill is reported as a gap, never silently
   scheduled around.
3. Parallel schedule-generation over calendar days (natively absorbs time off
   and per-day capacity): at each day, start eligible steps in priority order
   — **min LF first, tie-break most-total-successors, then min LS, then the
   user's own drag order, then id** (LFT is the best-performing classic rule:
   within ~1.4–2.9% of best-known on standard benchmarks; the order tiebreak
   is the human's say once the deadline math is exhausted — dragging a bar
   earlier re-ranks it).
4. Assignment per step: among qualified members, pick the one who **finishes
   it earliest** given current load and calendar (min-completion-time), with
   scarce-skill members reserved for the steps that need them (lowest-breadth
   first — save the generalists). Proficiency scales duration:
   `duration = te / speed(level)` with `speed = {1: 0.8, 2: 0.9, 3: 1.0,
4: 1.12, 5: 1.25}` (`skillSpeed` — calibrated defaults in the varDur
   tradition, Vermeire & Vanhoucke 2025; labeled tunable).
5. A manual assignment always wins: the engine proposes for unassigned steps
   only and reschedules around the user's picks.

Assignment is consent-gated end to end: joining the roster starts as an
INVITE (`project_member.status: "invited"` — no project access until the
person accepts, declining always available), and a step handed to someone
else starts `assigneeStatus: "proposed"`, counting as NOBODY's work until
the delegate accepts (absent = accepted, covering self-pickup and legacy
rows). Only an ACCEPTED assignment reserves time on someone's day, and that
reservation follows the allocation's member-parallel windows — each
member's day plan mirrors the same timeline everyone sees, recomputed for
everyone on every change.

Expected quality at Pendi scale (tens of steps, 2–8 people): effectively
optimal, in milliseconds, with zero model calls.

## LLM seams (the science stays deterministic)

Per the AI-is-never-a-gate rule, every AI touch maps 1:1 to a manual form:

- **Decomposition** (`suggestProjectPlan`): proposes a step list with effort
  triples — it PREFILLS the same editable step editor; the user's edit wins.
  Zero keys → the form starts empty and works completely.
- **Effort autofill** (`estimateStepEffort`): prefills the three-point triple.
  The estimate form surfaces "last time, a step like this took you…" once
  history exists — the recall-relevant prompt is the only intervention shown
  to eliminate the planning fallacy (on-time 60.0% vs 29.3%, Buehler 1994
  Study 4); the Kahneman & Tversky (1979) reference-class correction
  (`corrected = classMean + ρ·(estimate − classMean)`) is the follow-up once
  per-user actuals accumulate.
- **Chat tools** (`create-project`, `add-project-steps`, `log-project-step`,
  `set-project-pace`, `plan-project`) call the same services the forms call.
  The scheduling math is never delegated to the model.

## Sources

Vendored PDFs + extractions: see
[`research/README.md`](research/README.md#projects--scheduling-estimation--health-projectsmd)
and [`research/EXTRACTED_PARAMETERS.md`](research/EXTRACTED_PARAMETERS.md).
Load-bearing: Kelley & Walker 1959 (CPM); Malcolm 1959 + MacCrimmon & Ryavec
1962 (PERT and its limits); GAO-16-89G 2015 (schedule practice, merge bias);
Goldratt 1997 / Newbold 1998 / Leach 1999 via Geekie & Steyn 2008 and
Herroelen & Leus 2002 (CCPM buffers, fever zones); She, Chen & Hall 2021
(parametric safety margins); Buehler, Griffin & Ross 1994 + Kahneman &
Tversky 1979 + Flyvbjerg 2006 (planning fallacy, reference-class); Smith 1956

- Little 1961 + Reinertsen 2009 (sequencing, WIP); Rubinstein 2001 + Mark
  2005 (switch cost); Lipke 2003 + NASA/SP-2018-599 + GAO-20-195G (earned
  value/schedule); Kolisch & Hartmann 1999 + Hartmann & Briskorn 2010 +
  Snauwaert & Vanhoucke 2023 + Vermeire & Vanhoucke 2025 (RCPSP/MSPSP);
  NASA/SP-2010-3404 (WBS); Albulescu 2022 (micro-breaks).
