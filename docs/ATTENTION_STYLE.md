# Pendi — Attention Style (focus dials: activation, disengagement, recharge, load shape, time sense, focus window)

How someone tends to work is not one-size. `profile.focusStyle` is a small set
of **functional, self-described dials** that act as engine modifiers — the
same pattern as the social battery (`profile.personality`, docs/GOALS.md):
opt-in, never a diagnosis, never named back to the user. This document is the
science of record; the engine implements it 1:1 across
`packages/ts/engine/src/{day-structure,schedule,resolve-day,pursuits,energy-model,fulfillment}.ts`
with constants in `catalog.ts` `FOCUS_TUNING`, the data model in
`packages/ts/types/src/time-slices.ts` (`FocusStyle`, `FocusWindow`) and
`packages/ts/types/src/core.ts` (`TaskAppeal`), and vendored sources in
[`docs/research/`](research/README.md#attention-style-attention_stylemd) with
per-number extractions in
[`research/EXTRACTED_PARAMETERS.md`](research/EXTRACTED_PARAMETERS.md).

> **Honesty & ethics.** We never ask "do you have ADHD?", never store or
> display a diagnosis, and make no medical claims. Every dial is framed as
> "how do you tend to work," benefits anyone who picks it, and **absent means
> exactly today's behavior** — a guard test pins that byte-identically. Dials
> may change placement and what counts as restorative; they may never add a
> target to miss, a streak, or a red state. Rejection-flavored copy is a
> hazard here (emotion dysregulation is a documented ADHD-associated feature;
> "RSD" itself is practitioner-level and unvalidated — we use it as a tone
> guardrail, never an engine signal). The anti-shame rules are load-bearing.

## The dials at a glance

| Dial            | Values (unset = today)          | Engine effect                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `activation`    | `easy · hard`                   | activation scaffolds (tiny first step + if-then) on hard-to-start blocks; anchoring bonus after engaging blocks; an ease-in phase makes the start part of the plan (§7)                                                                                                                                                                                                                                              |
| `disengagement` | `easy · sticky`                 | transition buffers after high-interest blocks; wind-down honestly chases them; soft surfacing cues; a wrap-up phase with a ready-to-resume note (§7)                                                                                                                                                                                                                                                                 |
| `recharge`      | `quiet · engaged`               | mastery/control activity counts (discounted) toward restorative you-time                                                                                                                                                                                                                                                                                                                                             |
| `loadShape`     | `fewer-longer · shorter-varied` | event budget: count, minimum block length, interleaving vs consolidation; shorter-varied also unlocks the burst fallback: a day that can't hold a practice's full length gets a shorter sitting, never below `minBlockShortMin`, never a silent skip (Lally 2010: automaticity grows with repetition frequency, and a shorter repetition still counts; Cepeda 2006: distributed practice beats massed for retention) |
| `timeSense`     | `reliable · optimistic`         | wider transition gaps; wider effort spreads (padding pools into buffers)                                                                                                                                                                                                                                                                                                                                             |
| `focusWindow`   | `{start, durationMin}`          | a bounded boost-then-taper kernel on the energy curve                                                                                                                                                                                                                                                                                                                                                                |

**The dials gate, the task decides.** Attention dynamics are task-specific:
hyperfocus latches onto tasks that interest THIS person, never onto a category
(Ashinoff & Abu-Akel 2021 — interest-triggered, never difficulty-triggered);
the activation wall stands in front of tasks unrewarding to them (Volkow
2011); a dreaded task gets escaped as fast as possible, not overrun; and
urgency is itself an activator (delay aversion — starting at the deadline is
the norm, not the exception). So a dial only turns machinery on; which blocks
it touches is decided per task:

- **`appeal`** — the person's own per-task call (`dread | neutral | love`),
  settable on events, commitments, recurring practices, pursuits, to-dos, and
  project steps. It wins outright: love ⇒ engagement 1, dread ⇒ 0. A dreaded
  commitment is still mandatory, but it is hard to ENTER (entry runway
  `dreadLeadInMin = 10` when the activation dial is on, plus a scaffold) and
  fast to LEAVE (no reset period after; its end is a relief moment, never a
  momentum anchor — the anchor must be reinforcing, Mace 1988 / Zuluaga &
  Normand 2008).
- **Engagement floor** (when appeal is unset), `engagementOf` in
  `focus-style.ts`: base `0.4`, `+0.35` for a featured interest or tracked
  release, `+0.3` for a leisure character the user gave the entity
  (want-to — Vallerand's harmonious engagement), `−0.3` for an obligation
  character or plain obligated work time without one (have-to — Milyavskaya
  2015), `+0.1` novelty for one-off adds (ICNU's N), `±0.15` mild category
  priors every explicit signal overrides. Calibrated defaults, labeled.
- **Urgency relief**: the derived activation cost is
  `(0.85 − 0.7·engagement) × (1 − 0.6·deadlineUrgency)` — a due-now task
  activates on its own, so scaffolds concentrate on unengaging work whose
  deadline is far or absent (projects and dated obligation pursuits feed
  their deadline urgency in).
- **Hyperfocus-prone** ⇔ engagement ≥ `0.65`: a loved WORK block gets landing
  room (the classic all-night session); a dreaded leisure-shaped event never
  does.

## 1. Activation — starting is the expensive part (`activation: "hard"`)

The engine models energy to _sustain_ a task; task _initiation_ is a separate,
real cost (Barkley 1997: ADHD as self-regulation across time; Volkow 2011:
motivation tracks reward-pathway function, r = 0.39–0.41, and correlates with
inattention r ≈ −0.43 — neurobiology, not character). Two levers:

**Activation scaffolds.** Blocks whose derived `activationCost` clears the
bar — unengaging for THIS person (dreaded, or have-to without a featured
interest) and not already activated by a near deadline — get a deterministic
scaffold: a tiny first step and an **if-then plan** —

```
"When <concrete cue>, I will <one tiny action>."
```

Implementation intentions are the single best-evidenced technique in this
space, replicated _in ADHD samples_: replacing a bare goal with an if-then
gave d ≈ 1.09 for initiation/waiting (Gawrilow 2011, 2 studies) and d ≈ 0.48
for inhibition (Gawrilow 2008); a bare goal reminder did roughly nothing.
Hard rules the studies establish, encoded in the templates:

- The cue is **concrete and perceptible** — prefilled deterministically as
  "When ⟨previous block⟩ ends" or "When my ⟨HH:MM⟩ reminder rings", never a
  state of mind.
- One plan per block; never stacked (Guderjahn 2013: progressive beats
  front-loading — the field is an upgrade, not a default wall).
- The reminder speaks the **full if-then sentence at the cue moment** (the
  mechanism is cue detection), not minutes before.
- Difficulty-gated: no scaffold on easy/enjoyable blocks (controls at ceiling
  gained nothing).

The same fields exist manually on todos (`firstStep`, `ifThen`, `subtasks` —
the "break it down" checklist; chunking + external structure are core
evidence-based CBT-for-ADHD skills, Safren 2005 d = 1.2 / 2010 d ≈ 0.6 vs
active control). AI may only prefill the same editable fields.

**Anchoring (interest-pairing).** Hard-to-start work placed **immediately
after** a genuinely engaging block gets a placement bonus
(`anchorAfterBonus = 0.25` on the additive scorer, inside the [0, +0.25]
band the reward-pathway findings justify — Volkow 2011; Luman 2005:
reinforcement helps ADHD more than controls). Direction and contiguity are
load-bearing: after the anchor, back-to-back (behavioral momentum, Mace 1988;
bundling decays ~15%/week toward a sustained +10–14%, Milkman 2014 / Kirgios
2020 — the decay/reset machinery is future work). The dip-avoidance penalty
extends to all high-activation goals, and the post-lunch dip is avoided for
them regardless of energy bias.

## 2. Disengagement — leaving is hard too (`disengagement: "sticky"`)

Hyperfocus is real, common (82.7% of 1,124 general-population adults report
it — Groen 2020 — so the machinery is tone-safe for everyone; the dial raises
aggressiveness), interest-triggered (never difficulty-triggered), and costly
exactly where the AHQ items say: "miss meals, stay up all night, forget to
eat" (Hupfeld 2024, α = .93). During it, passively perceived cues are tuned
out; a **response-demanding** stimulus reliably breaks it (Ashinoff &
Abu-Akel 2021).

Engine effects when `sticky`:

- **Transition buffer** `stickyBufferMin = 15` after hyperfocus-prone blocks
  — engagement-gated per task (loved or interest-featured work of ANY kind;
  never a dreaded event, which gets escaped rather than overrun) — sized past
  one "just one more" re-engagement cycle (mean minimum episode 8–18 min,
  Groen 2020), and `stickyBufferPreSleepMin = 25` when the next anchor is
  wind-down/sleep.
- **Wind-down honestly chases high-interest leisure**: the resolve-day pass
  treats a late-running high-interest block like a late class — wind-down
  lands after it with an honest note, instead of pretending they don't
  overlap. Protected anchors, in the AHQ's own priority: sleep > meals >
  movement > everything else.
- **Soft surfacing cue** on the block ("a good place to pause when you're
  ready — ⟨next thing⟩ is next"): names the next anchor, never a countdown,
  never an alarm. The cue _copy_ ships now; an escalating response-demanding
  reminder ladder is documented future work (the disengagement tactics
  themselves have no controlled-trial backing — engineering translation of
  the duration data plus labeled practitioner consensus).
- Open-ended high-interest sessions cap near 90 min (the pursuit/project
  session ceilings double as the overrun cap; episode right tail runs
  ~78 min with SD ≈ 136, Groen 2020). An explicit per-day minute pin on a
  project step (docs/PROJECTS.md §Pins) is the user's own declared call, no
  longer open-ended, and exempt from the cap.

## 3. Recharge — what restores is personal (`recharge: "engaged"`)

The quota model counts quiet minutes as restoration. For an under-aroused
nervous system that reads as flat: added stimulation _normalizes_ performance
in ADHD while impairing already-optimal controls (white noise, η² ≈ .15,
Söderlund 2007/2016; optimal-stimulation theory, Zentall & Zentall 1983) — so
this reweight is **dial-gated, never a global default**.

When `engaged`, minutes in mastery/control-affordance activity (the
Sonnentag & Fritz 2007 recovery experiences already tagged on amenities —
practice, create, skill-building play) count toward the leisure/you-time
restoration lens at a **discounted weight**
`masteryRestorativeWeight = 0.45` — deliberately below movement (≈1.0;
aerobic exercise on ADHD attention SMD ≈ 0.84, Cerrillo-Urbina 2015; ~30 min
canonical bout, Den Heijer 2017) and green time (≈0.8; a 20-min park walk
d ≈ 0.52–0.77, medication-comparable, Faber Taylor & Kuo 2009). The direct
evidence for engaged-mastery-as-recovery is theory-plus-proxy, so the weight
is labeled a heuristic. Hard guards: targets never change (what _satisfies_
them changes); sleep and movement are never crowded out; no new deficit
state exists — a quiet-rest day is never "wrong".

Reach suggestions flavor accordingly: an `engaged` profile's "time for
yourself" reaches suggest something alive (a practice session, a project of
one's own) instead of only quiet rest.

## 4. Load shape — how a day is cut (`loadShape`)

The event budget (`day-structure.ts::eventBudget`, docs/ENERGY_MODEL.md §5)
becomes style-aware. The ADHD deficit is **periodic lapses, not uniform
jitter** (RT-variability meta over 319 studies: overall g = 0.71, but the
slow-lapse tau component g = 0.99 — Kofler 2013), so short blocks cap the
cost of any single lapse; variety supplies the stimulation under-aroused
systems need (Söderlund; Zentall). Adults show the deficit at ~60% of the
child magnitude (g = 0.46 vs 0.76), which motivates the consolidation
counter-profile.

```
shorter-varied:  MINUTES_PER_EVENT 140 → 105   (≈1.33× target count)
                 ABS_MAX 9 → 11,  minBlockMin 30 → 20
                 interleave: same-category adjacency penalized
                 (sameCategoryAdjacencyPenalty = 0.2 on the placement scorer)
fewer-longer:    MINUTES_PER_EVENT 140 → 200   (≈0.7× target count)
                 ABS_MAX 9 → 7,   minBlockMin 30 → 45
                 consolidate: same-category adjacency rewarded (+0.2)
absent:          exactly today's { target, 5–9, maxFocus 3, 30 }
```

`maxFocus` stays 3 in both — the ~4 h/day deliberate-practice ceiling
(Ericsson 1993) is about human capacity, not style. The exact minute floors
(20/45) are calibrated defaults in the Pomodoro/CBT tradition — the trials
prescribe _idiographic_, timer-measured spans (Safren 2005/2010), so the
numbers are user-tunable, not measured constants. Micro-breaks between short
blocks restore vigor/fatigue (d ≈ 0.35) regardless of activity, but not
cognitive performance (Albulescu 2022) — break copy promises energy, never
output.

## 5. Time sense — estimates are input, not truth (`timeSense: "optimistic"`)

Time perception in ADHD shows a medium accuracy deficit (g ≈ 0.40) and a
larger _precision_ deficit (g ≈ 0.66, Zheng 2022) with an overestimation
tendency; everyone underestimates completion times (actual/predicted
1.24–1.84×, Buehler 1994). Because **variance is the bigger problem than
bias**, the dial widens buffers more than it shifts point estimates:

- Transition breathing room between placed goal blocks doubles:
  `GAP 10 → optimisticGapMin = 20`.
- Project/exam effort spreads widen (`synthPOptimistic = 1.75·M` — the
  padding pools into the project buffer, per docs/PROJECTS.md; never onto
  per-step dates).
- Time is **externalized**: the plan shows elapsed/remaining rather than ever
  asking the user to estimate mid-task ("an unfair assumption" for this
  population — Ptacek 2019).

The specific minute constants are engineering extrapolations from day-scale
error data (labeled tunable); the deficit's existence, direction, and
magnitude are the peer-reviewed part.

## 6. The focus window — a generic peak, no substances assumed (`focusWindow`)

A user may declare a peak-focus window ("my mornings", "after coffee",
9:30 + 240 min). The energy curve gets a **trapezoid-with-tail kernel**
(`energy-model.ts::focusWindowBoosts`, composed exactly like
`workoutBoosts`/`napBoosts`):

```
ramp   R = clamp(0.25·d, 20, 45) min      rise 0 → A over [s, s+R]
hold   A = +0.10                          over [s+R, s+d]
tail   A·exp(−(t−(s+d))/τ), τ = clamp(0.30·d, 45, 90)/2
guard  d > 240 min ⇒ A × max(0.6, 1 − (d−240)/600)
```

The _shape_ is grounded in pharmacokinetics read purely as curve geometry
(onset ~20–60 min, peak by ~1–2 h, taper over a ~2.5–5 h half-life —
Volkow 2005; Kimko 1999; Lin 2022; IOM 2001); the _amplitude_ is a design
choice calibrated to the existing kernel family (workout +0.05…0.12/decay 90;
nap +0.12/decay 120) and labeled as such. A post-window "crash" dip ships
**off**: within-dose crashes are not a clean PK phenomenon (documented dips
are clinical rebound in a subset, and withdrawal in habituated users) — so it
is not assumed for a generic window. High-activation work is routed _into_
the window (the placement scorer reads the boosted curve), and the taper is
protected like any low-energy stretch. Strictly non-medical framing; unset =
no kernel, no change.

## 7. Intra-block phases — ease in, focused core, land (rides §1 + §2)

A block that qualifies for the §1 scaffold or the §2 landing gets a gentle
time-shape: `PlanBlock.phases = { warmUpMin?, wrapUpMin?, wrapUp? }`, the
focused core being the remainder. Drawn on the timeline as quiet bands and
spelled out in the event details; informational, never a timer, never an
alarm.

- **Ease-in (`warmUpMin`)** — stamped on the same blocks that earn a §1
  scaffold (activation dial `hard`, urgency-eased cost ≥ `activationCostHigh`,
  never on meals/rest/wind-down/gentle-start). Starting is real work: task
  starts pay a goal-reconstruction cost (memory-for-goals — Altmann & Trafton
  2002), and real-world resumption lag averages 25 min 26 s (Mark 2005). The
  ease-in makes that cost part of the plan instead of a private failure:
  `warmUpMin = clamp(round(0.15·d), 5, 15)`. The §1 first step is the
  ease-in's content; the phase gives it minutes.
- **Wrap-up (`wrapUpMin` + `wrapUp`)** — stamped on hyperfocus-prone blocks
  under the sticky dial (same per-task engagement gate as §2, same anchor
  exclusions). Leaving a task without closure leaves attention residue that
  degrades the next task (Leroy 2009); a ~1-minute **ready-to-resume note**
  — where I stopped, what the very next step is — removes most of it (Leroy
  & Glomb 2018) and is itself a response-demanding act, exactly what breaks
  hyperfocus (Ashinoff & Abu-Akel 2021). `wrapUpMin = clamp(round(0.08·d),
3, 8)`; `wrapUp` is a deterministic template. It lives in `phases.wrapUp`,
  never appended to `recommendation` (the saved-copy path overwrites that).
- **Per-task asymmetry** (§1/§2's appeal logic carries through): a dreaded
  block eases in and never lands (escaped, not overrun); a loved block lands
  and never needs an ease-in. Mutually exclusive by construction under
  derived engagement.
- **Noise floor**: blocks under `phaseMinBlockMin = 30` stay one undivided
  span. All shares are calibrated defaults, labeled as such — the studies
  justify the phases' existence, never these exact fractions.
- Dial-gated end to end: absent dials produce no `phases` key anywhere (the
  §0 guard pins this byte-identically). User-editable phases and a
  wrap-up-start reminder are deferred (§10).

## 8. Surfaces

- **Onboarding**: one gentle, optional, skippable group beside the social
  battery in act 1 ("How do you tend to work?") — soft phrases, no new step,
  everything defaulted to unset.
- **Life › You › How you focus** (`components/settings/focus-style-fields.svelte`,
  rendered in `pages/life.svelte`): the full set of dials with warm labels and
  one-line consequences; the onboarding capture stays editable here forever; the
  user's edit always wins. The AI may also fill these from chat via
  `set_focus_style` (confirm-gated).
- The word "ADHD" appears nowhere in the product surface. The dials describe
  how someone works, and every one of them helps anyone who picks it.

## 9. AI seams (manual forms first, always)

- `set-focus-style` chat tool ↔ the settings form, 1:1 ("I really struggle to
  get started in the mornings" → prefilled dials, editable).
- `break-down-task` chat tool ↔ the todo editor's "break it down" checklist +
  first step + if-then fields, 1:1. Deterministic templates fill the scaffold
  with zero keys; AI only rephrases wording.

## 10. Researched and deliberately deferred

- **Body doubling** ("focus together"): community-originated, subjectively
  valued (84.5% of 220 ND respondents), one tiny positive controlled study
  (n = 12, VR; AI presence ≡ human presence), two null objective studies, no
  documented harm (Eagle 2023/2024; Ara 2025; Schuenke 2025). Verdict: safe
  to ship small, but the solo focus session (the Pomodoro) already exists and
  is the evidence-legitimate base mode — the connected presence layer is
  deferred to its own slice. When built: coarse presence only, camera-free,
  initiation ("was it easier?") as the only metric, never partner-visible
  productivity stats.
- **Interest term in urgency**: GO with a hard clamp per the evidence review
  (interest may reorder _within_ a deadline band, never across bands — ADHD
  users already under-weight distant deadlines, delay discounting d = 0.43,
  Jackson & MacKillop 2016), but it touches the ordering doctrine, so it
  ships behind the fulfillment reach copy only (interest-flavored phrasing),
  not as a score term, until real usage justifies it.
- **AHQ-D disposition score** and the escalating response-demanding reminder
  ladder (§2): documented, deferred.
- **ICNU as a formula** and **RSD as an engine signal**: NO-GO (practitioner
  vocabulary and tone guardrail respectively — neither has a validated,
  quantified model to encode).

## Sources

Vendored PDFs + extractions: see
[`research/README.md`](research/README.md#attention-style-attention_stylemd)
and [`research/EXTRACTED_PARAMETERS.md`](research/EXTRACTED_PARAMETERS.md).
Load-bearing for §7: Altmann & Trafton 2002 (memory for goals: task starts
pay a reconstruction cost); Mark 2005 (25 min 26 s resumption lag); Leroy
2009 (attention residue); Leroy & Glomb 2018 (the ready-to-resume note).
Load-bearing: Gawrilow & Gollwitzer 2008 / Gawrilow 2011 / Gawrilow 2013
(if-then in ADHD); Gollwitzer & Sheeran 2006 (already vendored); Volkow 2011

- Luman 2005 + Tripp & Wickens 2008 + Jackson & MacKillop 2016 (interest and
  immediacy); Milkman 2014 + Kirgios 2020 + Mace 1988 (bundling/momentum);
  Ashinoff & Abu-Akel 2021 + Groen 2020 + Hupfeld 2019/2024 (hyperfocus);
  Kofler 2013 + Söderlund 2007/2016 + Zentall 1983 + Safren 2005/2010 (load
  shape); Barkley 1997 + Ptacek 2019 + Zheng 2022 + Sonuga-Barke (time sense,
  delay aversion); Buehler 1994 (planning fallacy); Volkow 2005 + Kimko 1999 +
  Lin 2022 + IOM 2001 (focus-window curve shape); Cerrillo-Urbina 2015 +
  Den Heijer 2017 + Faber Taylor & Kuo 2009 + Sonnentag & Fritz 2007
  (recharge); Eagle 2023/2024 + Ara 2025 + Schuenke 2025 (body doubling).
