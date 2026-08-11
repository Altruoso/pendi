# Plan: Attention-style support (ADHD-spectrum planning)

> Handoff brief for research + implementation. This document grounds a new
> capability in Pendi's existing engine, onboarding, and product philosophy. It
> is a plan, not final code. Where it proposes a concrete shape (field names,
> tunables), treat those as a starting proposal to validate and refine, not a
> spec to type in verbatim. Read [`ENERGY_MODEL.md`](ENERGY_MODEL.md),
> [`GOALS.md`](GOALS.md), and [`SCHEDULING.md`](SCHEDULING.md) first; this plan
> extends all three.

## 1. The problem

Pendi's engine and onboarding quietly assume a neurotypical user: someone who can
choose to start an unengaging task, whose energy follows a two-process circadian
curve, whose rest is restorative when it is quiet, and who moves through a handful
of discrete blocks per day. That model is good, and it stays the default. But it
mis-serves people on the ADHD spectrum, whose lived planning reality differs on
four axes the user named:

1. **Recharge and satisfaction are different.** Understimulating downtime does not
   restore an interest-driven nervous system; engaged, mastery-flavored activity
   often does. A "balanced" day by the current quota model can feel flat or
   draining.
2. **Task parallelism is different.** Some need fewer, longer, immersive blocks;
   others need shorter, varied, interleaved work with novelty to stay engaged. The
   fixed 5-9 events / max-3-focus budget fits neither well.
3. **Starting an unengaging task is disproportionately hard.** Activation energy —
   task initiation — is the central executive-function cost, and the engine has no
   representation of it. It models _energy required to sustain_ a task, never _the
   cost to begin_ it.
4. **Leaving an engaging task is hard.** Hyperfocus. The current model assumes
   focus depletes energy and that people disengage on schedule; it has no notion of
   a block the person cannot stop, and no protection for the meals, movement, and
   sleep that hyperfocus crowds out.

## 2. Guiding principle: a modifier, never a box

**We do not ask "Do you have ADHD?" and we never store or display a diagnosis.**
Instead we mirror the exact pattern Pendi already ships for social energy
(`profile.personality`, documented in [`GOALS.md`](GOALS.md#L243-262)): a small set
of **functional, self-described dials** that act as engine _modifiers_, are
**opt-in**, default to today's behavior, and are **never named back to the user**.

This framing is doing three jobs at once:

- **Inclusion.** Everyone benefits (a neurotypical person who "finds mornings hard
  to start" gets the same scaffolding). No one is forced into a label, and people
  who do not want to disclose anything are never asked to.
- **Product safety.** No medical claims, no diagnosis, no App Store health-category
  risk. We describe _how someone tends to work_, not _what they have_.
- **Doctrinal fit.** It slots beside `personality`, `quotas`, and the per-goal
  window/cadence overrides that already personalize planning.

The one place we knowingly go beyond the `personality` precedent: GOALS.md says
`personality` "changes no target and no band." For attention style, changing _what
counts as restorative_ and _how the day is shaped_ is the entire point — the
neurotypical default is the thing being corrected. So these dials **are allowed to
change placement and what-counts-as-recovery, but never to add pressure** (no new
targets to miss, no streaks, no red states). See the open decision in §11.

Tone floor for every surface this feature touches (from PRODUCT.md / DESIGN.md and
the `WARM_LINES` reference in `packages/ts/widgets/src/lib/impl/motivator/lines.ts`):
warm, calm, encouraging; **no streaks, no guilt, no manufactured urgency; no em
dashes in UI copy**; "missing a block is a normal part of a human day." Rejection
sensitivity is common on this spectrum, so the anti-shame rules are not optional
polish here, they are load-bearing.

## 3. What the neurotypical assumption looks like today (grounded)

So the implementer knows exactly what to touch. All engine code is pure and lives
in `packages/ts/engine/src/`; the data model is Zod in
`packages/ts/types/src/`, one file per domain (the profile in `time-slices.ts`,
the day in `plans.ts`).

- **Energy curve** — `energy-model.ts::predictEnergy` builds a two-process circadian
  baseline (`baselineEnergy`, `healthAdjustedBaseline`) and perturbs it with
  activity/workout/nap kernels (`applyActivityEffects`, `workoutBoosts`,
  `napBoosts`). Chronotype is derived from mid-sleep (`midSleep`, `phaseShift`).
  There is no representation of a stimulant/coffee "focus window," and focus is
  modeled as _depleting_ (`ACTIVITY_META` focus: requirement 0.8, delta -0.08 in
  `catalog.ts`).
- **Placement** — `schedule.ts::buildBaseSchedule` + `expandSchedule`. Goals are
  placed most-constrained-first and scored by
  `inWindow*3 + energyScore + centerCloseness + adjacency + eveningBonus - dipPenalty`.
  `energyScore` demand-matches the goal's `energyBias` (via `goal-config.ts`
  `GOAL_CONFIG`). There is no _activation cost_, no _stickiness / transition
  buffer_, and no interest-pairing of hard tasks with engaging anchors.
- **Load budget** — `day-structure.ts::eventBudget` → `{ target, min: 5, max: 9,
maxFocus: 3, minBlockMin: 30 }`. Fixed for everyone.
- **Satisfaction / recovery** — `pursuits.ts::quotaReportFor`, `youTimeTargetFor`
  (210 min), `socialTargetFor` (60 min), `lensOf` (leisure/movement), surfaced by
  `fulfillment.ts::composeFulfillment` and `cycle-donut.ts::cycleDonutModel`.
  Recovery is counted in _minutes of quiet you-time_, not in _affordance quality_.
  The `RecoveryAffordance` enum (`detachment | relaxation | mastery | control`,
  Sonnentag & Fritz) already exists on amenities but does not weight the quota.
- **Task urgency** — `urgency.ts::urgencyScore` = `priorityMultiplier(P0-P3) ×
deadlineUrgency`. Purely importance-and-deadline; no interest/novelty term, no
  activation term.
- **Conflict repair** — `resolve-day.ts::resolveDayConflicts` already relocates
  goals/meals/wind-down when obligations run late, and folds run-over workouts.
  This is the natural hook for hyperfocus overrun protection.
- **The task/block model** — `PlanBlock` (has `interest?`, `value`,
  `energyRequirement`, `expectedEnergyDelta`, `natures?`), `Todo` (has `priority?`,
  `estimatedMin?`, `deadline?`, `notBefore?`), `Pursuit`. `interest` exists but is
  barely used for placement.

## 4. The four dynamics → the levers that address them

| Dynamic (user's words)       | Engine lever(s)                                                                                                                                                                                                                                                                                                  |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Recharge/satisfaction differ | Reweight `quotaReportFor` / `lensOf` / `cycleDonutModel` by `RecoveryAffordance` quality, not just quiet minutes; stimulating mastery activity can satisfy you-time.                                                                                                                                             |
| Task parallelism differs     | Make `eventBudget` attention-style-aware: `shorter-varied` raises event count, lowers `minBlockMin`, encourages interleaving; `fewer-longer` does the inverse.                                                                                                                                                   |
| Starting is hard             | New **activation** model: tiny first step, if-then implementation intention (see §6.3), interest-pairing hard tasks next to engaging anchors, body-doubling nudge. New placement term rewards putting hard-to-start work adjacent to an anchor or just after a peak.                                             |
| Leaving is hard              | New **stickiness** handling: transition buffers after high-interest blocks, soft "surfacing" cue instead of a hard stop, and stronger downstream protection of meals/movement/sleep in `resolve-day.ts`. Optional focus-window kernel so hyperfocus lands _in_ the productive window and the crash is protected. |

## 5. Proposed data model: `profile.focusStyle`

Add one optional block to `OnboardingProfile` in
`packages/ts/types/src/time-slices.ts` (beside `personality` and `quotas`). All
fields optional; **absent = exactly today's behavior**, so every existing profile
is untouched and back-compat is automatic. Proposed starting shape
(validate/rename during research):

```ts
// Attention style. A modifier, never a diagnosis; never named back to the user.
export const FocusStyle = z
  .object({
    // Task initiation cost. 'hard' turns on activation scaffolding.
    activation: z.enum(["easy", "hard"]).optional(),
    // Disengagement. 'sticky' turns on transition buffers + downstream protection.
    disengagement: z.enum(["easy", "sticky"]).optional(),
    // What restores. 'engaged' reweights recovery toward mastery/stimulation.
    recharge: z.enum(["quiet", "engaged"]).optional(),
    // Day shape. Drives eventBudget.
    loadShape: z.enum(["fewer-longer", "shorter-varied"]).optional(),
    // Time blindness. 'optimistic' pads durations + adds transition buffers.
    timeSense: z.enum(["reliable", "optimistic"]).optional(),
    // Optional, generically framed peak-focus window (meds, coffee, or just "mornings").
    // NOT medical. Feeds an energy-curve kernel. See §6.4.
    focusWindow: z
      .object({
        start: ClockTime,
        durationMin: z.number().int().min(30).max(600),
      })
      .optional(),
  })
  .optional();
```

- Persisted through `ProfileRepository.save` (`packages/ts/data/.../profile.repository.ts`)
  and the `POST /profile` upsert like every other profile field. Works identically
  on-device (embedded SurrealDB) and hosted.
- Client-only _appearance/interaction_ toggles that do not affect the engine (e.g. a
  "reduce animation on transitions" nudge, if any) belong in `pendi_prefs`
  (`prefs.svelte.ts`), not on the profile. Note `pendi_prefs` already ships the
  accessibility-relevant `appFont` (`opendyslexic | atkinson`) and `bionic` reading;
  reuse them, do not duplicate.

## 6. Engine changes (pure, offline, file-by-file)

Everything here goes in `@pendi/engine`, stays a pure function of `@pendi/types`,
and therefore runs byte-identically hosted / self-hosted / BYOK / on-device with
zero AI keys. Document the science 1:1 in the docs (see §10), matching how
`ENERGY_MODEL.md` and `GOALS.md` are written today.

### 6.1 Load shape — `day-structure.ts::eventBudget`

Make the budget read `profile.focusStyle?.loadShape`:

- `shorter-varied` → raise `target`/`max`, lower `minBlockMin` (e.g. 20-25), allow
  more transitions, and _interleave categories_ rather than batching (novelty
  sustains attention). Consider raising `maxFocus` cautiously and inserting
  micro-breaks between focus blocks.
- `fewer-longer` → lower `target`/`max`, raise `minBlockMin`, prefer consolidated
  immersive blocks, fewer context switches.
- Absent → today's `{ target, min: 5, max: 9, maxFocus: 3, minBlockMin: 30 }`.

### 6.2 Activation cost — new field + placement term

- Add an optional `activationCost?: number [0,1]` to `PlanBlock` / `RecurringBlock`
  (derive a default from `interest`/`category`: low-interest obligated work = high
  activation). Consider a parallel derivation on `Todo` for the fulfillment path.
- In `schedule.ts` scoring, when `focusStyle.activation === 'hard'`, add an
  **interest-pairing / anchoring** term: reward placing a high-activation block
  _immediately after_ a high-interest or high-energy anchor (temptation bundling /
  behavioral momentum), and _just after_ an energy peak rather than in a dip. This
  is a new additive term alongside `adjacency`, not a rewrite of the scorer.
- Emit an **activation scaffold** on such blocks (new optional
  `activation?: { firstStep?: string; ifThen?: string }` on `PlanBlock`): a tiny
  first step ("open the doc, write one sentence") and an if-then implementation
  intention (§6.3). Deterministic default fills these from templates; AI refines
  the wording (§9). Surface them at the block and as a `fulfillment.ts` "reach" row
  ("Start with the smallest step").

### 6.3 Implementation intentions (if-then) — highest-evidence lever

If-then plans are the single most evidence-backed activation technique, and the
repo already cites the mechanism: `docs/research/gollwitzer-sheeran-nci-implementation-intentions-summary.md`
notes implementation intentions modulate the P300 in children with ADHD. Make an
if-then a first-class, optional string on blocks/todos ("When I finish lunch, I
will open the file and write one line"). Manual path = a two-field template form
("When **_, I will _**"); AI path = generate it from the task. Surface it on the
block card and in reminders. Pairs directly with `notBefore`/`remindAt` on `Todo`.

### 6.4 Stickiness / hyperfocus — `resolve-day.ts` + optional curve kernel

- When `focusStyle.disengagement === 'sticky'`, pad a **transition buffer** after
  high-interest blocks and strengthen `resolveDayConflicts` so downstream anchors
  (meals, movement, wind-down, sleep, and the focus-window taper) are protected more
  aggressively against overrun — reuse the existing run-over relocation machinery
  (`applyDetectedWorkouts`, the ≤180 min chase logic).
- Prefer a **soft surfacing cue** ("good place to pause when you are ready") over a
  hard stop; never a countdown-pressure alarm. This is a copy + reminder concern,
  not a lock.
- **Optional focus-window kernel** in `energy-model.ts`: when `focusStyle.focusWindow`
  is set, add a bounded boost-then-taper to the energy curve over that window,
  modeled exactly like `workoutBoosts`/`napBoosts` (a new `focusWindowBoosts`
  composed in `predictEnergy`). This routes high-activation work _into_ the window
  and lets the scheduler protect the post-window taper (the "crash"). Frame it
  generically as a peak-focus window; make **no** medical claim and never assume a
  medication. If a person leaves it unset, nothing changes.

### 6.5 Recharge / satisfaction — `pursuits.ts` + `cycle-donut.ts`

When `focusStyle.recharge === 'engaged'`, reweight recovery accounting so that
activity carrying `mastery`/`control` `RecoveryAffordance` tags counts toward
you-time restoration, not only quiet `relax` minutes. Adjust `lensOf` /
`quotaReportFor` / `cycleDonutModel.needRows` so a day full of engaging mastery
does not read as "no downtime." Keep the _targets_ the same where possible; change
_what satisfies_ them (this is the honest reading of "their recharges are
different"). Never introduce a red/deficit state for it (comfort cues, not alarms).

### 6.6 Interest term in urgency — `urgency.ts` (lighter touch, validate)

Consider an optional interest/novelty factor so the recommender can _sequence_
around the interest-based nervous system (pair a dull high-urgency task with an
engaging next step) without ever _demoting_ an important task. This is the riskiest
change to the ordering doctrine; treat as a stretch item and gate it behind
research. Do not let interest override deadlines.

## 7. Onboarding & settings surface

Respect "onboarding: no extra steps" and PRODUCT principle 4 ("power arrives
progressively"). Do **not** add a new act.

- **Onboarding (light, skippable, inside Act 1):** add one gentle, optional group to
  `personal-fields.svelte`, right beside the existing `personality` "social battery"
  control. Self-descriptive, warm, fully skippable, all defaulted to neurotypical
  behavior. Draft copy (em-dash-free, model on `WARM_LINES`):
  - "How do you tend to work?" with soft, non-exclusive options like "I find it hard
    to get started," "Once I am in, it is hard to stop," "I need variety to stay
    engaged," and "Quiet time recharges me" vs "I recharge better when I am busy."
  - Never the word ADHD, never a diagnosis, never named back.
- **Settings sub-page (the real home):** add a "How you focus" page under the
  settings hub (`packages/ts/app-core/src/lib/pages/settings/`, registered like
  `essentials.svelte`/`appearance.svelte` in `hub.svelte`) exposing every
  `focusStyle` dial with warm labels and one-line explanations. This is where the
  richer controls (load shape, focus window) live so onboarding stays calm.
- **UI vocabulary is mandated:** `SectionHeader` (icon + serif title + one warm
  subtitle) for sections; `life-section.svelte` collapsibles (default collapsed) if
  it grows; `ResponsiveModal` (never a bare `Dialog`) for any add/edit surface;
  `superforms + zod + formsnap` for the form; sonner toasts, warm and brief.
- **Editability forever:** whatever onboarding captures is editable later in the
  settings page, and the user's edit always wins (never overwritten by a preset).

## 8. AI is a feature, never a gate (compliance)

Per AI.md, every AI capability here needs a deterministic default, a manual form
with identical fields, and exactly one `*.llm.tool.ts` (in
`packages/ts/agent/src/tools/`) whose input maps 1:1 to that form:

- `set-focus-style.llm.tool.ts` ↔ the settings form from §7. Deterministic default:
  the form. AI just lets someone say "I struggle to start things in the morning" and
  it fills the dials, which the user can then edit.
- `break-down-task.llm.tool.ts` ↔ a manual "break it down" control on the todo
  editor. Manual default: the user types subtasks / a first step. AI proposes a tiny
  first step + subtasks, prefilled and editable.
- `set-implementation-intention.llm.tool.ts` (or fold into task breakdown) ↔ the
  "When **_, I will _**" template form from §6.3. Manual default: fill the template.
  AI drafts it from the task.

Deterministic scaffolding (activation first-steps from templates, if-then
templates, load-shape budget, focus-window kernel, recovery reweight) must be fully
useful with **zero keys configured**. The AI only refines copy and converts natural
language to these structured fields; it never owns a capability.

## 9. Accessibility, tone, and copy

- WCAG 2.2 AA is the floor; honor `prefers-reduced-motion` (all transition cues
  degrade to static); full keyboard operability; visible focus. This feature makes
  the existing `appFont` (`opendyslexic`, `atkinson`) and `bionic` reading options
  more discoverable rather than adding new ones.
- Every string em-dash-free, no streaks, no red "behind" state, no urgency. Reframe
  every nudge as an invitation: "start with the smallest step," "a gentle start
  still counts," "good place to pause when you are ready."
- The feature must be invisible to users who never touch it.

## 10. Degradation across modes + docs

- **Engine changes are pure** → automatically correct hosted / self-hosted / BYOK /
  on-device and offline. No mode-specific code.
- **Profile fields optional** → back-compat; existing users see no change.
- **AI tools optional** → keyless works via forms + deterministic scaffolds.
- **Body doubling** (if pursued) is a _connected-mode_ social affordance and must be
  absent-but-graceful in standalone/on-device (a solo "start a focus session" nudge),
  per the collaboration-degradation rule in ARCHITECTURE.md.
- **Docs to write** (match the existing style): a new `docs/ATTENTION_STYLE.md` (or a
  section in `GOALS.md`) documenting each dial and its engine effect 1:1, plus
  literature summaries added to `docs/research/` the way the repo already does.

## 11. Research brief for Fable (validate before building)

Ground each lever in literature and add summaries to `docs/research/` (the repo
already curates primary sources this way). Validate:

- **Executive function, time blindness, delay aversion** (Barkley) → sizes the
  `timeSense` padding and the case for external time cues.
- **Interest-based nervous system / rejection sensitivity** (Dodson, "ICNU" — interest,
  challenge, novelty, urgency) → justifies interest-pairing (§6.2/§6.6) and hardens
  the anti-shame tone rules.
- **Implementation intentions / if-then** (Gollwitzer & Sheeran — already in the repo)
  → §6.3, the strongest evidence base here.
- **Temptation bundling / behavioral momentum** (Milkman et al.) → the anchoring term
  in §6.2.
- **Time-boxing / Pomodoro efficacy and hyperfocus/transition research** → §6.1/§6.4.
- **Body doubling** evidence and how to offer it without pressure → optional §10 item.
- **Stimulant / caffeine pharmacokinetics** as a chronobiology curve shape → decide
  whether the §6.4 focus-window kernel should model a taper/crash and how, while
  staying strictly non-medical and generic.
- **What restores an ADHD nervous system** (active vs passive recovery) → §6.5
  reweight.

Deliverable from research: a short recommendation on each dial's _default magnitude_
(how much to pad, boost, reshape) and a go/no-go on the two riskiest doctrine
changes (interest in urgency §6.6; changing what-counts-as-recovery §6.5).

## 12. Open decisions for the human

1. **May attention-style dials change engine placement and what-counts-as-recovery,**
   or must they stay cosmetic like `personality` (§2, §6.5)? Recommendation: allow
   placement + recovery changes (that is the point), forbid anything that adds a
   target to miss.
2. **Focus window framing** — ship the generic peak-focus window kernel (§6.4), or
   defer it? It is the most powerful lever and the most sensitive; recommend shipping
   it generically framed, with research sign-off.
3. **Onboarding footprint** — the light Act-1 touch in §7, or settings-only with zero
   onboarding change? Recommend the light touch; it is skippable and defaulted.
4. **Tier placement** — deterministic scaffolding is Free (per the never-a-gate rule);
   confirm the AI refinements sit in the Personal tier.

## 13. Phasing

- **Phase 0 — research (§11)** and finalize the `focusStyle` shape + magnitudes.
- **Phase 1 — model + settings + onboarding.** Add `focusStyle` to types + repo +
  form; the settings sub-page; the skippable onboarding touch. No engine effect yet
  (safe to ship: pure data). Persists everywhere.
- **Phase 2 — load shape + recharge reweight** (`eventBudget`, `quotaReportFor`,
  `cycle-donut`). Lowest-risk engine changes, immediately felt.
- **Phase 3 — activation + if-then** (`schedule.ts` term, `PlanBlock.activation`,
  fulfillment rows, the two AI tools with their manual forms).
- **Phase 4 — stickiness + optional focus-window kernel** (`resolve-day.ts`,
  `energy-model.ts`). Gated on the §12.2 decision.
- **Phase 5 — optional body doubling** (connected-mode, graceful degradation).

## 14. Testing

- **Engine specs** (`packages/ts/engine`, the existing vitest suites): `eventBudget`
  flex per `loadShape`; the focus-window kernel shape in `predictEnergy`; the
  activation/anchoring placement term; the recovery reweight in `quotaReportFor` /
  `cycleDonutModel`; hyperfocus overrun protection in `resolveDayConflicts`.
  Assert that **absent `focusStyle` reproduces today's output exactly** (a snapshot
  guard against regressing neurotypical users).
- **E2E** (`apps/pendi/web/e2e`): the settings sub-page renders + persists for a
  signed-in web user (mirror `settings` subpage guard tests); onboarding still
  completes with the new control skipped; run the local-parity suite so on-device
  keeps parity.
- **Keyless run**: verify the deterministic path with zero AI keys does everything
  except copy refinement.

```

```
