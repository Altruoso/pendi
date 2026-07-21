# Projects — Coherence Plan

**Status:** proposal, not yet scoped into issues.
**Written against:** `main` @ c8778657, after a six-stream audit of the projects
domain, the widgets/dashboard system, the free-time engine, the projects UI,
the agent layer, and cross-app UI grammar.

Companion documents: [`docs/PROJECTS.md`](../PROJECTS.md) (the science of
record — still accurate except where §7 says otherwise),
[`docs/plans/project-tracking.md`](project-tracking.md) (the original build
plan), [`DESIGN.md`](../../DESIGN.md), [`PRODUCT.md`](../../PRODUCT.md).

---

## 1. The diagnosis in one paragraph

Pendi's project engine is the most sophisticated thing in the codebase — PERT
effort, CPM float, a CCPM pooled buffer, a seeded Monte Carlo, an MSPSP group
allocator, commitment pairing. Almost none of that reaches a person's day in a
way they can see, and the reason is structural, not cosmetic: **project
capacity is planned in total ignorance of the user's actual time, and the
projects surface is an orphan route nothing links to.** The system doesn't feel
disjoint because it was built carelessly. It feels disjoint because two
correct halves were never introduced to each other.

Four independent failure classes, in dependency order:

| #     | Class                       | One-line symptom                                        |
| ----- | --------------------------- | ------------------------------------------------------- |
| **A** | The time contract is broken | A project's plan never consults the day it will land in |
| **B** | Orphanhood                  | `/projects` is reachable only from the avatar menu      |
| **C** | Missing concepts            | No recurring project work; no generic headspace         |
| **D** | Surface craft               | The mobile Gantt is unreadable; 20 grammar divergences  |

---

## 2. Class A — the time contract (the keystone)

### 2.1 What's actually wrong

Project scheduling runs in two stages that never speak:

1. **`capacityFill`** (`engine/src/projects.ts:516`) decides _how many minutes
   on which dates_. Its entire notion of available time is
   `budgetFor()` (`projects.ts:413-425`) —
   `project.dailyBudgetMin ?? ctx.dailyBudgetMin ?? 60`. It never reads the
   schedule, free minutes, energy, quotas, or the obligated ceiling.
2. **`placeProjectBlocks`** (`projects.ts:1192`) decides _what clock time_, via
   `firstFreeSlot` — earliest-fit, energy-blind — inside a hardcoded band
   (`wake + 0.2·L` … wind-down). If nothing fits, **the session is dropped for
   that day with a note** and the fill is not re-run.

The consequences are the exact complaints in the brief:

- **Over-commitment is invisible and silent.** Three projects at 90 min/day
  each independently claim 90 minutes. The day absorbs what fits; the rest
  evaporates into notes. Nothing anywhere says "you have promised 4½ hours to
  a day that holds 2."
- **"Your time" is invisible in the timeline** because the timeline literally
  never consulted it. The Gantt draws a plan derived from a constant.
- **The reserved slot for a global answer is dead code.**
  `ProjectCapacityCtx.dailyBudgetMin` and `.workingDays`
  (`projects.ts:69-70`) are read at `projects.ts:415-416` and
  **populated by no caller in the engine, API, or native layer** — verified by
  grep. The architecture anticipated this fix and nobody built it.

Meanwhile the app already has a rich budget vocabulary the projects system
ignores: `DayBalance.freeMin` (`types:878`), `DayBalance.projectMin` (`:888`,
already an "of which" slice of the obligated share),
`QuotaReport.obligated{plannedMin,maxMin,state}`, and `obligatedCeilingFor`
(`pursuits.ts:496`) — which projects.ts imports and uses **only to print an
advisory string** (`projects.ts:1545-1553`).

### 2.2 The hazard to design around

The obvious fix — "make `capacityFill` read the day's free time" — is a
**circular dependency**: `expandSchedule` → `placeProjectBlocks` →
`capacityFill` → would need the day plan → which is `expandSchedule`.

### 2.3 The proposal: a weekly capacity forecast

Break the cycle by deriving capacity from the **base schedule**, not the
expanded day. `buildBaseSchedule(profile)` (`schedule.ts:214`) produces the
weekly recurring skeleton — sleep, gentle start, breaks, commitments +
commute, wind-down, recurring goals — and is entirely project-independent. It
already runs before project placement.

Add one pure engine function:

```ts
// engine/src/capacity.ts  (new)
export interface DayCapacity {
  weekday: Weekday;
  /** Unclaimed minutes in the placeable daytime band, after the skeleton. */
  freeMin: number;
  /** Minutes available inside each commitment, keyed by commitment id. */
  insideCommitment: Record<string, number>;
}
export function weeklyCapacity(profile: Profile): Record<Weekday, DayCapacity>;
```

Then:

- **Fill `ProjectCapacityCtx`** at its two construction sites
  (`projects.ts:1055`, `:1291`) and the API call site
  (`api/src/plans/plans.service.ts:354`) from this forecast.
- **Reconcile across projects.** A new `reconcileProjectBudgets(projects, capacity)`
  scales the day's competing `dailyBudgetMin` values down to what the day
  actually holds, in the existing earliest-target-date priority order
  (`projects.ts:1280-1287`), and **returns the shortfall as data, not a note.**
  This is the honest-levers moment the product doctrine already calls for
  (`PROJECTS.md:296-299`) — surfaced at the point of promise, not after the
  work silently vanishes.
- **Bill `during` work against headspace, not the whole commitment span.** The
  current clamp (`budgetFor`, `projects.ts:423-424`) caps a `during` budget at
  the commitment's _entire length_, which says an 8-hour job can absorb 8
  hours of side-project work. See §4.2.

### 2.4 Why this is the keystone

One computation, read four ways — the same doctrine `PROJECTS.md:323-326`
already applies to the day plan and the timeline:

| Surface                            | What it renders                                                                                      |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Life › "Your project time" section | the forecast, as the place you **set** the default                                                   |
| Project timeline (Gantt)           | the forecast as the chart's **background band** — this is literally the "make your time visible" fix |
| Today's project widget             | today's slice: spent / remaining                                                                     |
| Agent context                      | `freeMin` + `projectMin`, so Pendi can talk about it                                                 |

Nothing downstream in this plan works properly without it, which is why it
sequences first.

### 2.5 Second-order: energy-blind placement

Separately worth fixing, lower priority. Goals get a full energy-aware scorer
(`schedule.ts:547-654`: window fit, energy bias, post-lunch dip, momentum);
project sessions get `firstFreeSlot`. Every project block is hardcoded
`activityType: "focus"`, `energyRequirement: 0.7` (`projects.ts:1246-1250`) —
a demanding step and a trivial one land identically. `ProjectStep.appeal`
exists and is read only _after_ the slot is fixed.

Fix: give `ProjectStep` a placement descriptor (`energyBias`,
`preferredWindow`) defaulting from the project, and replace the `firstFreeSlot`
calls (`projects.ts:1446`, `:1461`) with a scoring scan modeled on `findSlot`.
Note also that `eventBudget(profile).maxFocus` — the ~4 h/day deep-work ceiling
(`day-structure.ts:50-86`) — is computed and **never enforced anywhere**.

---

## 3. Class B — orphanhood (cheapest coherence win in the plan)

`/projects` is not a tab, not in the sidebar, and **not even in the nav pill's
`ACCOUNT_ROUTES`** (`nav-pill.svelte:42`) — so standing on `/projects`,
`activeId` is null and `navSelectedId` falls back to `tabs[0]`: the nav
**highlights Today while you are on Projects**.

Every entry point that exists today:

1. Avatar → account menu → "Projects" (`account-menu.svelte:152`) — two taps deep.
2. A day block's details sheet → "See the project timeline"
   (`event-details.svelte:56-63`) — requires already having a placed session.
3. A push notification deep link (`notifications.svelte.ts:331`).

Zero entry points from Life. Zero from the Today board. `projectsData` **is**
threaded into the widget context and consumed invisibly by `make-room` and
`wellbeing/detail` as scheduling input — a user can never _see_ a project from
Today.

### 3.1 Three doorways

**Glance → Manage → Work.**

| Doorway    | Surface                                       | Why                                                                                                  |
| ---------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Glance** | A Today-board project widget (§5)             | the day-level "what am I on today"                                                                   |
| **Manage** | A `LifeSection` in Life › Cultivate           | projects are "the structured sibling of pursuits" (`PROJECTS.md:3`), and pursuits already live there |
| **Work**   | `/projects` stays the full multi-view surface | like `/todos` and `/reader` — a detail route, now correctly registered                               |

**Recommendation: Life section + widget + keep `/projects` as a detail route**,
rather than promoting Projects to a fourth nav tab. The 3-tab IA
(Today · Life · Social) is deliberate and hard-coded in both chromes; Life's
grouping already reads "Your world / Cultivate / Your profile", and a project
is unambiguously Cultivate. This is also the cheapest reversible option — if
projects later earn a tab, the section becomes its doorway rather than being
thrown away.

_(This is a genuine product fork and the one decision in this plan worth
confirming before building.)_

### 3.2 The small wiring, all additive

- Add `/projects` to `ACCOUNT_ROUTES` so the nav stops lying.
- Add project tools to `life-signal.svelte.ts`'s `TOOL_ANCHOR_FALLBACK` (it
  claims "keep it exhaustive" and contains **zero** project and zero block
  entries) and subscribe `projects.svelte` to `lifeSignal` — today an
  AI-created project refreshes nothing.
- Add `'project'` to `FORM_EDIT_ANCHORS` (`anchor-meta.ts:44-56`), currently
  excluded with the comment "no consuming editor yet" — `project-editor.svelte`
  exists and is exactly the right consumer — plus a
  `consumeLifeIntent('project')` effect on the page.
- Offer "Project" in `QuickCapture` (the pill's `+` currently offers To-do /
  Reminder / Event only).
- Give `FulfillmentRow` an optional `entityRef` (`fulfillment.ts:56-77`) so a
  make-room project row can deep-link to the actual next step. Today the row's
  prefill is a generic "A session on X" with no step reference, even though
  `projectSteps` is already passed in and used for health.

---

## 4. Class C — the two missing concepts

### 4.1 Recurring / persistent project work

**Support today is zero**, and the audit found exactly why a naive fix breaks:
`capacityFill` terminates on remaining effort reaching zero
(`projects.ts:565`), so an unbounded step either hangs the loop or trips
`FILL_MAX_WORKING_DAYS = 10_000`; `stepEffortMin` / `bufferMin` /
`monteCarloFinish` / `chainCompletePct` all assume finite `te` per step; and
`cpmFloats` is meaningless for a step with no finish.

**Proposal — model recurring work as a standing charge on capacity, not as a
step.** A new sibling entity:

```ts
ProjectCadence = {
  id, projectId, title,
  minutesPerOccurrence: int,
  days: Weekday[] | { everyNDays: int },
  window?: { from: ISODate, to: ISODate },   // defaults to the project's life
  archived: boolean,
}
```

It is deliberately **outside** the DAG, the buffer, the Monte Carlo and
`chainCompletePct`. It consumes the day's project budget **before** the fill
walks the chain.

This is the design's whole point: "send beta invites every Monday" reduces what
is left for the chain, so **the projected finish moves out — because that is
true.** Recurring work composes with every existing formula without corrupting
any of it, and the honest-levers copy keeps working unchanged.

Notes for the build:

- Placed cadence blocks must set `recurring: true` (project blocks are
  currently hardcoded `recurring: false` at `projects.ts:1239`, `:1501`), so
  `resolve-day.ts:59` treats them as movable rather than fixed.
- Overrides are already per-date rows, so uid-keyed patch maps inside
  `placeProjectBlocks` are per-day and safe; the uid stays
  `project-<projectId>-<cadenceId>` and parses through `projectRefOfUid`
  unchanged.
- Manual form first (a "Repeating work" section in the project editor); the
  LLM tool is the twin, never the only door.

### 4.2 Headspace inside commitments

The brief's "individuals need headspace and dedicated time inside their
work/commitment hours" is half-built. The **only** way to reserve time inside a
commitment today is to pair a whole project to it with `timing: 'during'` —
nothing else (no goal, pursuit, rhythm, break, or todo) can place inside a
commitment, because `busyIntervalsOf` treats it as solid.

Two changes, both manual-form-first:

1. **`Commitment.headspaceMin`** — declared minutes inside the span that are
   not meetings and are available to focused work. A plain field on the
   commitments editor. This benefits everything, not just projects.
2. **Make the `during` clamp honest.** `budgetFor` currently caps a `during`
   budget at the commitment's _whole span_. It should cap at `headspaceMin`.
   The editor already surfaces the clamp under "Time per day"
   (`project-editor.svelte:219`, `:434-439`), so the explanation site exists.

Also fold in the known-but-unfixed group limit: `computeProjectAllocation`
takes no `ProjectCapacityCtx` (`projects.ts:1598-1603`) and therefore cannot
see commitments, so group `during` pairings fall back to the free-time sweep —
"exactly the invented-evening outcome this feature exists to prevent"
(`PROJECTS.md:156-162`). Threading the ctx through closes it.

---

## 5. The project widget — yes, the instinct is right

**Confirmed, and it is cheap.** `ctx.projects: { list, steps }` already exists
on `WidgetContext` (`widgets/src/lib/types.ts:224-230`), is already fed from
`projectsData` (`today.svelte:274-281`), and is already parity-implemented
on-device (`local-api.ts:571`). Two widgets consume it and **both only forward
it into the engine** — no widget renders project data. The registry holds ten
widgets and none is for projects. It was explicitly deferred as a stretch in
the original plan (`project-tracking.md:570-572`).

**What it should be: "Today's project time" — not a mini-Gantt.** A Gantt on a
2×2 tile repeats the mobile readability failure at a quarter of the size. The
widget's job is the day-level question, which is also the Class A answer made
glanceable:

| `shapeOf(size)` | Content                                                      |
| --------------- | ------------------------------------------------------------ |
| `micro`         | minutes of project time today + health dot                   |
| `strip`         | next session: step title, time, one-tap log                  |
| `rail`/`card`   | today's sessions list + budget spent/remaining + health chip |
| `rich`          | + the week's capacity forecast bar and the next few days     |

Ports to add alongside it: `ctx.projects.refresh()`, a `logStep` port, and a
navigation port to `/projects?p=…`. Note `ctx.projects.list` is `Project[]`,
not `ProjectListItem[]`, so list-level aggregates the API returns are dropped
at `projects-data.svelte.ts:17`.

**Build gotchas** (both previously bit this repo): editing `defaultWidgets`
requires bumping `SEED_VERSION` (`dashboards.svelte.ts:39`) or already-seeded
devices never see it — and existing users will still need to add the widget by
hand, as with weather/motivator. `@pendi/widgets` is consumed only through its
build output, so a new `impl/` folder does nothing until repackaged; never
hand-delete `dist/`.

---

## 6. Class D — surfaces

### 6.1 The mobile Gantt: diagnosis

The root cause is precise and single. In the vertical branch
(`gantt-view.svelte:637-642`):

```
width: calc(100/lanes% - 3px)      // lanes = greedy pack over ALL open steps, unbounded
height: max(barDays * 32 - 4, 26)  // height from PLAN DAYS, never from content
```

with the label at `gantt-view.svelte:703-710` using **`break-words`** — the
only place in the file that does; the horizontal branch correctly uses
`truncate` (`:891-897`).

On a 375px phone the lane canvas is ~251px after page, card, gutter and gap
padding. Per lane the title box is `251/lanes − 35`px:

| lanes | title box | renders                    |
| ----- | --------- | -------------------------- |
| 1     | ~216px    | fine                       |
| 4     | ~28px     | ~3 characters per line     |
| 6     | ~7px      | **one character per line** |

Then the second half of the failure: a 1-day step is 28px tall at
`leading-tight` ≈ 2 visible lines, and the bar is `overflow-hidden`. So the
title wraps to a one-character column _and is then clipped at two lines_ — the
user sees `Dr` / `af`.

**This is the common case, not an edge case:** `dependsOn` is optional and the
engine schedules unchained steps in parallel by design
(`PROJECTS.md:172-185`), so a typical 5–8 step project lands at 5–8 lanes.

Aggravating: `text-[9px]` axis labels; **one tick per calendar day,
unconditionally** (`:245-252`) so a 3-month project renders 3040px of
un-virtualized page with no zoom and no "jump to today"; every explanatory
affordance is a hover-only `title=` attribute (six of them), dead on touch;
4px drag grips on 3px-apart bars; `pointerdown`-immediate drag with
`touch-none`, competing directly with page scroll.

### 6.2 The mobile Gantt: the rebuild

There is already a proven, on-brand vertical timeline in this repo to borrow
from — `packages/ts/ui/src/lib/components/day-timeline.svelte` (the "Your day"
timeline the Gantt already deep-links into). It solved every one of these
problems:

| Problem           | `day-timeline.svelte`'s answer                                                |
| ----------------- | ----------------------------------------------------------------------------- |
| lane math         | imports the shared `lanePack` helper — **the Gantt re-implements it inline**  |
| narrow lanes      | `truncate`, never `break-words` (`:837`)                                      |
| detail overload   | content gated on `{#if lane.cols < 2}` (`:883-904`)                           |
| infinite length   | window collapsing + "Show early / late hours" that names what's hidden        |
| gutter labels     | a documented compact-label strategy so labels never wrap the gutter           |
| colliding markers | one collision-aware label layer (`labelRows`, `:359-426`)                     |
| touch drag        | 350 ms hold-to-engage with a 10px slop, so scroll is never hijacked           |
| color             | the DESIGN.md energy/kind language — the Gantt invents per-member HSL instead |

**Mobile-first plan, retaining all ~50 information items catalogued in the
audit:**

1. Import `lanePack`; delete the inline packer.
2. **Cap lanes by measured width**: `maxLanes = max(1, floor(canvas / ~92px))`.
   Steps beyond the cap go to an "also running" stack — **never dropped**.
3. `truncate` + `title`-free; degrade content by `lane.cols`, day-timeline style.
4. **Narrow bars become spines.** At 3+ lanes the bar is a thin colored spine
   and titles move to a linked list beneath — the information stays, the
   geometry stops fighting it.
5. Height floor from content, not only from plan days.
6. **Density switch** (day / week / month) + window collapsing instead of one
   tick per day forever. `day-plan-calendar.svelte` already exists, is
   `@internationalized/date`-clean, on-brand — and **is currently exported and
   consumed by nothing**. It is a ready-made month view.
7. Every hover `title=` moves into the existing bar menu or a detail sheet.
8. Hold-to-engage drag with slop.
9. **Render the §2 capacity forecast as the chart background** — free time and
   in-commitment headspace as bands behind the bars. This is the concrete
   answer to "your time is practically invisible in the project timeline."

**Desktop is the same component with a bigger budget**: more lanes before the
spine threshold, inline detail retained, hover affordances additionally
available. Same information; more of it at a glance. Not a different layout.

### 6.3 Date handling — a correctness bug, not just style

`gantt-view.svelte` violates the repo's calendar rule outright:

- `:216-218` raw `Date.parse` + fixed-86.4M-ms arithmetic.
- `:31` `refDate = new Date().toISOString().slice(0,10)` — the component's
  **default prop is UTC "today"**, off by a day for anyone west of Greenwich
  after 16:00 local. The page overrides it correctly, so this is latent.
- `:240` `fmt = MM/DD` hard-coded and locale-blind, used for every date the
  chart shows — so the card renders "Jul 21" via `DateFormatter` and the chart
  directly beneath it renders "07/21". Two date formats, one screen.

Plus raw-ISO leakage into UI copy: "Minutes on 07-21"
(`projects.svelte:1187`), `lands 2026-09-14` (`members-section.svelte:146`),
and six raw `<input type="date">` where `@pendi/ui/date-field` exists.

### 6.4 Grammar convergence

The audit catalogued 20 divergences. Batched by theme, none individually hard:

- **Shell**: bare `<div>` + bespoke `px-4 pt-6 sm:/md:/xl:` ladder instead of
  `<main class="mx-auto max-w-2xl px-5 py-10 pb-28">`; a _third_ breakpoint
  vocabulary (a hand-rolled `cw < 560`) alongside Tailwind's `sm/md` and the
  app's `MediaQuery(768)` — **no `MediaQuery` anywhere in the projects tree**.
- **Safe area**: the Gantt's sticky batch bar is `bottom-2` with no
  `--sysnav-inset-bottom` / `--safe-area-inset-bottom`, and `/projects` is not
  in the web shell's `authRoutes` — so the nav pill **is** rendered and sits on
  top of it on phones.
- **URL state**: two tab strips (`listTab`, `viewTab`) as plain `$state` with
  no `useSyncedTab`; `?tab=` and `?p=` read once on mount, never written back.
  Reload, back/forward and deep links all lose position.
- **Master–detail**: accordion-in-list with a nested `Tabs.Root` — a _third_
  level of tabs on a phone. Today routes detail to a full-page swap with a View
  Transition; Reader uses two panes.
- **Components**: `SectionHeader`/`LifeSection` used **zero times**; two
  hand-rolled empty states where `@pendi/ui/empty-state` exists; step and
  member rows reimplementing `@pendi/ui/list-row`; four hand-rolled chip
  toggles where `chip-select`/`toggle-group`/`weekday-picker` exist; a bare
  `Dialog` for delete where `@pendi/ui/confirm-dialog` exists (and the copy
  even reproduces its "Keep it" by hand); **four different "+ Add" affordances**
  for one verb.
- **Nested cards** (banned by DESIGN.md) in three places; raw Tailwind palette
  in `health-chip.svelte`; HSL member hues outside the OKLCH token system and
  unverified for AA.
- Two live bugs found in passing: `project-editor.svelte:43` declares
  `onSaved(detail, updated)` but the page implements one arg, silently dropping
  the updated project; `members-section.svelte:72-73` calls `onChanged()`
  twice, doing two full refetches per action.

---

## 7. AI integration

The product rule **holds** — every LLM tool has a manual twin, and the
asymmetry runs the safe direction (delete project/step and member management
are manual-only, with no tool). The wins here are unusually cheap:

1. **One line, biggest win:** `context.ts:199-216` builds `todayPlan` from
   `{weather, conflictNotes, blocks[]}` and **drops `balance` entirely** — so
   the agent cannot see `freeMin` or `projectMin` without a `get_day_plan`
   round-trip. Adding `balance` lets Pendi say "you have 3h free and 90 min of
   it is already project time" with no new tool.
2. `projectContextFor` (`engine/src/projects.ts:1920-1951`) already computes
   `nextStepTitle`; `context.ts` ignores it, forcing a `list_projects`
   round-trip before the model can name what's next.
3. A **`plan` card kind** for proposals. `ChatCardField` is a flat
   `{label,value}` capped at 12, so a step list or a per-day allocation table
   cannot be rendered today — `create_project` emits three rows for a whole
   decomposition. The new card keeps the same `commit: {tool, input}` contract
   so the existing confirm plumbing works unchanged.
4. New tools for §4 (cadence, dedication) — each shipped **after** its manual
   form, per the standing rule.
5. Drive-by bug: `life-signal.svelte.ts:68` maps a tool named `set_essentials`
   that **does not exist**; the real tool is `set_break`, which is absent from
   the map. `persona.ts:320` references the phantom name too.

Everything else the assistant needs already exists and is unused: `blockedBy`
on placed sessions, `plan_updated` → `planSignal` (project tools already emit
`mutatedDate`, so project writes already reflow Today), the `understanding`
notes channel, and `refine.ts`'s zero-key-degrading decomposition seam.

---

## 8. Doc reconciliation (do not skip)

`docs/PROJECTS.md` is the science of record and has drifted. Each of these is
either a missing implementation or a doc correction — decide per row:

| `PROJECTS.md` claims                                                           | Reality                                                                                  |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `contextSwitchGapMin = 25` charged between two projects sharing a day (`:254`) | constant exists in `catalog.ts:322`; **no code reads it**                                |
| macro break after ~100 min of same-project work (`:231`)                       | no implementation, no constant                                                           |
| `wipStepsPerSession = 1` (`:227`)                                              | not a key in `PROJECT_TUNING`; the fill lets a later step take the day's leftover budget |
| near-critical band `nearCriticalFrac = 0.05` (`:200`)                          | constant exists; `scheduleCore` emits only binary `critical`                             |
| `Project.dailyBudgetMin` documented "per-cycle" (`types:2200`)                 | the engine treats it as **per working day**                                              |
| "roster mirrors circles" (`types:3944`)                                        | roster is friendships-only                                                               |
| pins beat gates (`:238`)                                                       | scoped carve-outs already noted at `:163-170`; keep in sync                              |

---

## 9. Sequencing

```mermaid
graph TD
  A["A · Capacity forecast<br/>engine + reconciler"]
  B["B · IA wiring<br/>doorways, signals, anchors"]
  D1["D1 · Mobile timeline rebuild"]
  D2["D2 · Grammar + date sweep"]
  W["W · Project widget"]
  C1["C1 · Headspace"]
  C2["C2 · Recurring cadence"]
  AI["AI · context, cards, tools"]
  DOC["Doc reconciliation"]

  A --> W
  A --> C1
  A --> C2
  A --> AI
  A --> D1
  C2 --> AI
  D1 --> D2
  A --> DOC
```

**Independent of everything (start immediately, in parallel):** B, D2.
**The gate:** A. W, C1, C2, AI and the timeline's capacity background all want
it. D1's _readability_ fix does not — only its background band does, so D1 can
start and land the layout work in parallel.

Suggested track split for a 2-person team, per the repo's multi-system
convention (one worktree per system, non-overlapping file territory, two
adversarial reviewers per change, merge to the working branch, run checks on
the merged result in the containers):

| Track | Territory                                                               | Depends on                  |
| ----- | ----------------------------------------------------------------------- | --------------------------- |
| 1     | `engine/` — capacity, reconciler, cadence, headspace, placement scoring | —                           |
| 2     | `app-core/` projects UI — timeline rebuild, grammar sweep, dates        | —                           |
| 3     | IA wiring + widget + `widgets/`                                         | 1 (for numbers only)        |
| 4     | `agent/` — context, cards, tools                                        | 1, and cadence for its tool |

Tracks 1 and 2 barely touch the same files, which is what makes this
parallelizable at all.

---

## 10. What "coherent" means when this is done

A person should be able to say, and have the app agree at every surface:

> _I give this project 45 minutes a day, four days a week, mostly inside the
> headspace I've carved out at work — plus a recurring Monday hour for beta
> invites. That is 4 hours a week out of the 11 I actually have. I can see the 11. I can see the 4. When I promise more than 11, Pendi tells me before I
> commit, not after the work silently vanishes._

Today the app can express **none** of that sentence. Every clause maps to one
numbered section above.
