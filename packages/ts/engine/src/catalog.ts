/**
 * THE single source of truth for the engine's science metadata and tunables.
 * Every constant that shapes the energy curve, the activity economy, or the
 * sleep guidance lives here — modules consume this catalog, never their own
 * magic numbers. docs/ENERGY_MODEL.md documents each value with sources.
 */
import type { ActivityType, CommitmentType } from "@pendi/types";

// ── Activity economy (§3) ────────────────────────────────────────────────────

export interface ActivityMeta {
  /** Baseline energy demand/cost ∈ [0,1] (deep focus high, rest ≈ 0). */
  requirement: number;
  /** Expected energy delta the kernel applies (±, before outcome). */
  expectedDelta: number;
  /** Why — keeps the science reviewable next to the number. */
  about: string;
}

export const ACTIVITY_META: Record<ActivityType, ActivityMeta> = {
  movement: {
    requirement: 0.5,
    expectedDelta: 0.1,
    about: "transient acute-exercise alertness boost (PMC5928534)",
  },
  focus: {
    requirement: 0.8,
    expectedDelta: -0.08,
    about: "mental-fatigue after-effect of sustained demand (PMC7785754)",
  },
  leisure: {
    requirement: 0.4,
    expectedDelta: 0.05,
    about: "mildly need-satisfying by default; outcome refines it (SDT)",
  },
  rest: {
    requirement: 0.05,
    expectedDelta: 0.12,
    about: "restorative recovery (Attention Restoration Theory)",
  },
  break: {
    requirement: 0.2,
    expectedDelta: 0.03,
    about:
      "small comfort lift from stepping away; the post-lunch dip is circadian, not the food",
  },
  other: {
    requirement: 0.3,
    expectedDelta: 0,
    about: "neutral default",
  },
};

/** Coefficient for the success/failure outcome offset (Δ ≈ ±c·req·value). */
export const OUTCOME_C = 0.18;

/** Activity kernels decay with this half-life-ish constant (minutes). */
export const BLOCK_KERNEL_DECAY_MIN = 75;

/**
 * Caffeine (docs/ENERGY_MODEL.md §3b). Absorption and elimination are
 * genuinely different timescales, so it gets its own kernel rather than
 * riding the 75-minute activity one: the lift arrives over an hour or so and
 * is still measurably there hours later, which is the entire reason an
 * afternoon coffee is a sleep question.
 *
 * The two pharmacokinetic constants come from the VENDORED measurement the
 * repo already keeps — Lin et al. 2022, `docs/research/lin-2022-recover-caffeine.pdf`
 * (Tmax ≈ 1.75 h, t½ ≈ 4.3 h, corroborated by IOM 2001, NBK223808) — rather
 * than from any figure that can't be checked against a file in this tree.
 *
 * - `riseTauMin` — solved so the Bateman peak lands at Lin's Tmax of 105 min,
 *   given the elimination rate below. Not a free parameter: change either one
 *   and the peak moves off the measurement.
 * - `halfLifeMin` — 258 min (4.3 h).
 * - `maxLift` / `halfSatMg` — saturating dose response: the second cup does
 *   much less than the first, so lift = maxLift · (1 − e^(−mg/halfSatMg))
 *   rather than anything linear. ~130 mg (a flat white) lands near +0.12 on
 *   the normalized curve; 400 mg approaches the ceiling. Amplitude is a design
 *   choice calibrated to the workout (+0.05…0.12) and nap (+0.12) kernel
 *   family, labeled as such — the same honesty the focus-window kernel uses.
 * - `sleepGuardMin` — caffeine 6 h before bed still measurably cost sleep in a
 *   controlled trial (Drake et al. 2013, PMC3805807), which is where the day
 *   plan's note and the `caffeine` cutoff marker both come from.
 */
export const CAFFEINE_TUNING = {
  riseTauMin: 43,
  halfLifeMin: 258,
  maxLift: 0.18,
  halfSatMg: 120,
  sleepGuardMin: 360,
};

/**
 * How long before bed a heavy meal is worth having finished. The evening-meal
 * anchor already targets 2–3 h (§6.1b); the marker takes the research's upper,
 * unambiguous end — a 22:00 vs 18:00 dinner measurably worsened nocturnal
 * glucose and fat oxidation (Gu et al. 2020, doi:10.1210/clinem/dgaa354;
 * St-Onge et al. 2017 AHA statement). A light snack after it is not the thing
 * being talked about.
 */
export const HEAVY_MEAL_GUARD_MIN = 180;

// ── Observed workouts & naps (§2b) ──────────────────────────────────────────

export const WORKOUT_TUNING = {
  /** kcal/min bands → kernel magnitude. */
  lightMaxKcalPerMin: 5,
  moderateMaxKcalPerMin: 9,
  deltaLight: 0.05,
  deltaModerate: 0.1,
  deltaVigorous: 0.12,
  /** Vigorous sessions past this length halve the boost (depletion). */
  longVigorousMin: 75,
  /** Duration fallback when kcal is missing: ≥ this counts moderate. */
  moderateFallbackMin: 20,
  decayMin: 90,
  /** No boost within this window before the anchor bedtime. */
  lateGuardMin: 90,
  /** Ignore sessions shorter than this (noise). */
  minSessionMin: 5,
  /**
   * Steps→moderate-minutes floor for days without logged workouts: ~100
   * steps/min is the canonical moderate-intensity walking cadence
   * (Tudor-Locke 2018, BJSM). The phone counts steps with zero user action —
   * the whole point is that activity records itself.
   */
  stepsPerModerateMin: 100,
} as const;

export const NAP_TUNING = {
  /** Boost: min(capDelta, base + asleepMin·perMin). */
  boostBase: 0.035,
  boostPerMin: 0.0035,
  boostCap: 0.12,
  /** Naps past this length halve the boost (inertia tax)… */
  longNapMin: 45,
  boostDecayMin: 120,
  /** …and past THIS length earn an explicit inertia dip first. */
  inertiaThresholdMin: 30,
  inertiaBase: 0.2,
  inertiaPerMin: 0.004,
  inertiaCap: 0.3,
  inertiaDecayMin: 20,
  /** No boost within this window before the anchor bedtime. */
  lateGuardMin: 240,
  /** Visible "easing awake" window after a long nap (minutes). */
  groggyWindowMin: 30,
} as const;

// ── Wake dip & wind-down ramp (§2b) ─────────────────────────────────────────

export const DIP_TUNING = {
  depth: 0.35,
  depthMax: 0.55,
  tauMin: 18,
  tauMaxMin: 30,
  /** A night under this (asleep minutes) deepens the dip. */
  shortNightMin: 360,
  /** Visible grogginess window: base + severity stretch (minutes). */
  windowBaseMin: 45,
  windowStretchMin: 30,
} as const;

export const RAMP_TUNING = {
  /** Melatonin window length before the anchor onset (DLMO ≈ 2 h). */
  leadMin: 120,
  /** Curve multiplier at lights-out. */
  floor: 0.55,
} as const;

// ── Sleep quality & readiness multipliers (§2b) ──────────────────────────────

export const SLEEP_TUNING = {
  mMin: 0.8,
  mMax: 1.03,
  debtWeight: 0.12,
  shortfallWeight: 0.08,
  wellRestedBonus: 0.03,
  /** A nap pays this fraction of its minutes against the shortfall. */
  napCredit: 0.5,
} as const;

export const READINESS_TUNING = {
  rhrStrainBpm: 4,
  hrvStrainRatio: 0.8,
  oneSignal: 0.95,
  bothSignals: 0.92,
} as const;

// ── Circadian entrainment (§2d) — shift work is rarely fully entrained ──────

export const ENTRAINMENT_TUNING = {
  /**
   * Natural chronotype spans roughly mid-sleep 01:30–06:30 — within ±3.5 h
   * of the 03:00 reference the phase shift is genuine biology and is fully
   * honored (owls are entrained owls, not "partially adjusted").
   */
  chronoMaxMin: 210,
  /**
   * The fraction of the WORK-IMPOSED excess shift the internal clock is
   * assumed to follow. Only ~3% of permanent night workers fully entrain,
   * ~25% partially (Folkard 2008); consistency raises λ, schedule flipping
   * (day sleep on days off) drags it down.
   */
  lambdaBase: 0.25,
  lambdaStability: 0.45,
  lambdaFlipPenalty: 0.2,
  lambdaMin: 0.15,
  lambdaMax: 0.85,
  /** λ inputs need at least this many nights to mean anything. */
  minNights: 5,
  /** Onset clusters this far apart (min), each with ≥2 nights → flipping. */
  flipGapMin: 180,
  /**
   * Sleeping against the solar day runs short (circadian alerting cuts day
   * sleep by 1–2 h) — projections expect this much less when the bedtime
   * lands in the solar-day zone.
   */
  daySleepPenaltyMin: 75,
  daySleepZoneStartMin: 4 * 60, // bedtime clock 04:00…
  daySleepZoneEndMin: 12 * 60, // …12:00 counts as day sleep
} as const;

// ── Pursuits & finish pushes (docs/GOALS.md) ─────────────────────────────────

export const PURSUIT_TUNING = {
  /**
   * Finish-push eligibility: proportional goal distance d_t = remaining/total.
   * Effort naturally accelerates ~20% near the end (Kivetz 2006) — the push
   * rides the gradient that's already there, never manufactures one.
   */
  pushMaxDistance: 0.25,
  /** Softer bar for the suggested (dismissable) evening session. */
  suggestMaxDistance: 0.33,
  /** A suggested session never exceeds this (minutes). */
  sessionMaxMin: 60,
  /** Push block per-day bounds (minutes) — the 120 ceiling keeps a push
   *  harmonious rather than obsessive (Przybylski 2010 framing). */
  pushDailyMinMin: 45,
  pushDailyMaxMin: 120,
  /** A push range never exceeds this many days. */
  pushMaxRangeDays: 14,
  /**
   * Post-completion cooldown (days): effort resets to baseline after a
   * finish (Kivetz 2006) — no new push or next-pursuit suggestion while the
   * win breathes.
   */
  cooldownDays: 3,
  /** Server-side cap on a pursuit's stored log tail. */
  logCap: 100,
  /**
   * A game played well past its completion estimate without finishing has
   * usually become a comfort game — a place to return to, not a road to an
   * ending (which is lovely, just a different thing: casual leisure, not a
   * project). 200 h into a ~120 h game crosses this line.
   */
  comfortRatio: 1.5,
} as const;

/** Priority for the temporary ranged finish-push schedule version. */
export const FINISH_PUSH_PRIORITY = 10;

// ── Projects — multi-step, deadline-driven tracking (docs/PROJECTS.md) ──────

/**
 * Commitment types that HOST the work they generate — the ones you sit inside
 * for a stretch, where the report written at the job belongs to the job's
 * hours. Everything else IS the activity (a lecture, an appointment), so its
 * work has to sit around it, not inside it.
 *
 * A keyed set rather than a hardcoded `type === "work" || …` branch: adding a
 * CommitmentType should be a decision made HERE, once, visibly, instead of
 * silently inheriting whichever side of a conditional it happens to fall on.
 * Drives `defaultPairTiming` (docs/PROJECTS.md); the user's pick always wins.
 */
export const HOSTS_ITS_OWN_WORK: ReadonlySet<CommitmentType> = new Set([
  "work",
]);

export const PROJECT_TUNING = {
  /** Most-likely effort assumed for a step with no estimate (minutes). */
  defaultStepEstimateMin: 60,
  /**
   * Step-granularity nudges (WBS 8/80 scaled to one person, NASA/SP-2010-3404;
   * GAO-16-89G BP3/4): under 15 min → "fold into a checklist?", over 240 min
   * → "worth splitting?". Guidance in the editor, never validation.
   */
  stepNudgeMinMin: 15,
  stepNudgeMaxMin: 240,
  /**
   * Single-estimate synthesis, upward-skewed (MacCrimmon & Ryavec 1962:
   * pessimistic bounds err upward; Buehler 1994: field overruns 1.24–1.84×):
   * O = 0.85·M, P = 1.5·M — widening to 1.75·M for `timeSense: "optimistic"`
   * (the padding pools in the buffer, never on the step). Calibrated defaults.
   */
  synthO: 0.85,
  synthP: 1.5,
  synthPOptimistic: 1.75,
  /** A dreaded step's synthesized pessimistic leg widens by this factor —
   *  avoidance + re-approach are real risk; it pools into the buffer. */
  dreadSpreadFactor: 1.25,
  /**
   * Pooled project buffer (RSEM, Newbold 1998; constants via Geekie & Steyn
   * 2008; Leach's floor; Goldratt's cap):
   * PB = clamp(√(Σ SM²) + 0.15·CC, 0.25·CC, 0.50·CC), CC = Σ te remaining.
   */
  bufferBiasRatio: 0.15,
  bufferFloorRatio: 0.25,
  bufferCapRatio: 0.5,
  /** Seeded Monte Carlo iterations for the P50/P85 finish range (within the
   *  2.5k–10k industry band; Hulett 1996 shows 2.5k suffices). */
  mcIterations: 5000,
  /** Per-cycle minutes a project gets when neither it nor the caller says. */
  defaultDailyBudgetMin: 60,
  /** Session clamp (minutes) — the 90 ceiling doubles as the hyperfocus
   *  overrun cap (docs/ATTENTION_STYLE.md; Albulescu 2022 on real breaks). */
  sessionMinMin: 25,
  sessionMaxMin: 90,
  /** Buffer charged between two DIFFERENT projects sharing a day (Mark 2005:
   *  25 min 26 s to resume a dropped thread). */
  contextSwitchGapMin: 25,
  /** Soft cap on projects in flight (Little's Law copy — warns, never
   *  forbids: with ~1 session/day and 3 projects, each moves every ~3 days). */
  projectsInFlightSoftCap: 3,
  /** Near-critical band: TF ≤ max(1 day, this × remaining duration)
   *  (synthesized from GAO-16-89G's horizon-tailoring examples). */
  nearCriticalFrac: 0.05,
  /** Server-side cap on a project's stored log tail. */
  logCap: 100,
  /**
   * Proficiency → duration scale for group division: duration = te / speed
   * (varDur tradition, Vermeire & Vanhoucke 2025; calibrated defaults).
   */
  skillSpeed: { 1: 0.8, 2: 0.9, 3: 1.0, 4: 1.12, 5: 1.25 } as Record<
    number,
    number
  >,
} as const;

// ── Per-cycle time quotas (docs/GOALS.md) ────────────────────────────────────

export const QUOTA_TUNING = {
  /**
   * Discretionary "you time" comfort band per wake→sleep cycle (Sharif 2021:
   * well-being rises to ~2 h, peaks 2–5 h, declines past 5 h only when the
   * time is spent passively). Under the floor → pressure-relief copy (the
   * stress mediator); over the ceiling → never a warning, suggestions just
   * lean active/social/mastery (the productivity mediator).
   */
  youTimeFloorMin: 120,
  youTimeCeilMin: 300,
  /** Default target: the band's 3.5 h midpoint. */
  youTimeDefaultMin: 210,
  /**
   * Social/connection time per cycle — its own category, never folded into
   * you-time. The default is a pragmatic 1 h (US time-use averages sit
   * around ~40 min/day of socializing; the connection–health literature
   * grounds "too little isolates"); evidence here is softer than the sleep
   * bands, so the user's own number matters more than usual. Floor/ceiling
   * shape the chart band; a user target outside them widens the band —
   * their definition is canonical.
   */
  socialDefaultMin: 60,
  socialFloorMin: 30,
  socialCeilMin: 240,
  /** Sleep shortfall slack before a note appears (soft target, never alarm). */
  sleepWarnSlackMin: 30,
  /**
   * The LEISURE LENS band (min/cycle of leisure-CHARACTER time across all
   * budgets — a leisure-tagged work meetup counts). A lens, never a quota:
   * leisure is both a need (recovery — Sonnentag 2007; well-being rises to
   * ~2 h discretionary — Sharif 2021) and a luxury that not every day can
   * afford (time poverty — Giurge 2020: thin leisure on a loaded day is
   * circumstance, not failing), and in excess it crowds out health, wealth,
   * and responsibility (Sharif 2021's decline past ~5 h when passive;
   * obsessive vs harmonious engagement — Vallerand 2003). States: none /
   * thin (< floor) / ok / high (> ceiling) — copy stays kind at both ends.
   */
  leisureFloorMin: 60,
  leisureCeilMin: 300,
  /**
   * Body-movement lens (min/cycle of movement-kind time). WHO 2020 physical
   * activity guidelines: 150–300 min/week moderate aerobic ≈ 21–43 min/day;
   * floor 20 / ceiling 60 keeps the band gentle (more is fine — `high` just
   * colors the copy, never warns).
   */
  movementFloorMin: 20,
  movementCeilMin: 60,
  /**
   * Deliberate-practice envelope, PER STREAM (Ericsson 1993): effortful,
   * targeted training toward one skill sustains roughly 0.5–4 h a day —
   * per skill, never summed across skills (3 h piano + 2 h drawing are two
   * healthy streams, not a 5 h breach), and never the workday's focus
   * (their subjects worked full days besides practicing). Floor marks a
   * stream barely touched; the ceiling marks where THAT stream's practice
   * quality measurably decays.
   */
  practiceStreamFloorMin: 30,
  practiceStreamCeilMin: 240,
  /**
   * Minutes a cycle spends on its own upkeep — the engine's standing anchors
   * (three meals ≈ 2h, gentle start 30m, wind-down 45m ≈ 3h). Feeds the
   * SUGGESTED obligations ceiling: waking span − you-time target − this.
   */
  maintenanceMin: 180,
} as const;

// ── Fulfillment recommender ("Round out your day", docs/GOALS.md) ────────────

/**
 * Priority weights for the keyless fulfillment selector (fulfillment.ts). One
 * value model, two row kinds. A row's value is `base + Σ weighted components`;
 * the list shows KEEP rows (already placed) first, then the highest-value REACH
 * rows up to `maxReach`. Keeping these here (not inline) makes the ranking
 * auditable and tunable — the same discipline as QUOTA/PURSUIT tuning.
 *
 * KEEP rows are ordered by how committed the engine already is to the block;
 * REACH rows by signal priority (an unmet you-time/social NEED outranks a quiet
 * rhythm) plus the size of the shortfall, so the budget furthest under its
 * target leads (a WSJF/RICE-shaped value-per-need). Cross-cycle fairness
 * (deficit carry-over / aging across days) needs persistent per-user state and
 * is intentionally out of this pure layer.
 */
export const FULFILLMENT_TUNING = {
  /** KEEP: a booked finish-push > a project session > a fresh release > a
   *  recovery nap. */
  keepPursuitPush: 100,
  keepProject: 98,
  keepRelease: 95,
  keepNap: 90,
  /** REACH base priority by signal (a need beats a quiet rhythm). */
  reachYouTimeBase: 60,
  reachSocialBase: 55,
  reachRhythmBase: 40,
  /** Each minute a budget runs under its target adds this much priority, so
   *  the most-deprived budget surfaces first. */
  reachDeficitWeight: 1,
  /** REACH to-dos / reminders: a base ABOVE quiet rhythms (so a task always
   *  outranks leisure), plus the urgency score (priority × deadline proximity,
   *  ≈0.15–4 from urgency.ts) times this weight — so an overdue P0 climbs past
   *  even the quota deficits while a far-off P3 still sits just above rhythms. */
  reachTodoBase: 42,
  reachTodoWeight: 14,
  /** REACH projects: an at-risk/behind project sits above the quota deficits'
   *  bases (deadline work is what the day should make room for), scaled by
   *  the same urgency score as to-dos so a near date climbs, a far one waits. */
  reachProjectBase: 45,
  reachProjectWeight: 14,
} as const;

// ── Attention style (docs/ATTENTION_STYLE.md) ────────────────────────────────

/**
 * The focus-dial constants — `profile.focusStyle` engine modifiers. Every
 * value traces to docs/ATTENTION_STYLE.md (per-number extractions in
 * docs/research/EXTRACTED_PARAMETERS.md "Attention style"). Absent dials
 * never read these: an unset `focusStyle` reproduces today's behavior
 * byte-for-byte (pinned by the guard test in focus-style.test.ts).
 */
export const FOCUS_TUNING = {
  /**
   * loadShape §4 — how a day is cut. `shorter-varied` caps the cost of a
   * single attention lapse with more, shorter, interleaved blocks (RT-
   * variability tau g = 0.99, Kofler 2013; variety as stimulation, Söderlund
   * 2016); `fewer-longer` consolidates (adults show ~60% of the child
   * magnitude). Minute floors are calibrated defaults, user-tunable.
   */
  minutesPerEventShort: 105,
  maxEventsShort: 11,
  minBlockShortMin: 20,
  minutesPerEventLong: 200,
  maxEventsLong: 7,
  minBlockLongMin: 45,
  /** §4 — placement-scorer term: penalize same-category adjacency for
   *  `shorter-varied` (interleave), reward it for `fewer-longer`. Sized so
   *  that with the plain adjacency bonus (0.25) it outweighs the window-
   *  center pull (max 0.5): consolidation must actually consolidate. */
  sameCategoryAdjacency: 0.3,
  /**
   * recharge §3 — when `engaged`, mastery/control minutes (practice, create)
   * count toward the leisure/you-time restoration lens at this discounted
   * weight — deliberately below movement (≈1.0) and green time (≈0.8);
   * Sonnentag & Fritz 2007 mastery/control recovery, labeled a heuristic.
   */
  masteryRestorativeWeight: 0.45,
  /**
   * activation §1 — placement bonus for hard-to-start work starting directly
   * AFTER an already-placed block (behavioral momentum, Mace 1988;
   * temptation bundling, Milkman 2014; within the [0, +0.25] band the
   * reward-pathway findings justify, Volkow 2011).
   */
  anchorAfterBonus: 0.25,
  /**
   * §1 — task-specific engagement, the floor under the person's own `appeal`
   * (which always wins outright: love → 1, dread → 0). Signals: a featured
   * interest / tracked release, the leisure vs obligation character the USER
   * gave the entity (want-to vs have-to, Milyavskaya 2015), novelty for
   * one-off adds (ICNU's N), and mild category priors explicit signals
   * override. Calibrated defaults, labeled in docs/ATTENTION_STYLE.md.
   */
  engagementBase: 0.4,
  engagementInterest: 0.35,
  engagementLeisure: 0.3,
  engagementObligation: 0.3,
  engagementNovelty: 0.1,
  engagementCategoryPrior: 0.15,
  /** §2 — a block is hyperfocus-prone above this engagement (interest-
   *  triggered, never difficulty-triggered — Ashinoff & Abu-Akel 2021). */
  hyperfocusEngagement: 0.65,
  /** §1 — the activation wall: cost = base − slope·engagement, then eased by
   *  urgency (a due-now task activates on its own — delay aversion). A block
   *  scaffolds at cost ≥ activationCostHigh. */
  activationBase: 0.85,
  activationSlope: 0.7,
  urgencyRelief: 0.6,
  activationCostHigh: 0.7,
  activationCostDefault: 0.3,
  /**
   * disengagement §2 — transition buffer after high-interest blocks, sized
   * past one "just one more" re-engagement cycle (mean minimum hyperfocus
   * episode 8–18 min, Groen 2020); the pre-sleep variant is wider because
   * the AHQ's own cost priority puts sleep first (Hupfeld 2024).
   */
  stickyBufferMin: 15,
  stickyBufferPreSleepMin: 25,
  /** §1/§2 asymmetry — a DREADED block is hard to enter (extra runway before
   *  its start when the activation dial is on) and fast to leave (no reset
   *  period after; its end is a relief moment, not a momentum anchor). */
  dreadLeadInMin: 10,
  /**
   * Intra-block phases §7 — the time-shape of the §1 scaffold (ease-in) and
   * a §2 landing (wrap-up). EXISTENCE is the evidenced part: task starts pay
   * a goal-reconstruction cost (memory-for-goals, Altmann & Trafton 2002;
   * real-interruption resumption lag averages 25 min 26 s, Mark 2005), and a
   * ~1-minute end-of-session ready-to-resume note (where I stopped + the
   * next step) removes most attention residue (Leroy 2009; Leroy & Glomb
   * 2018). The minute SHARES below are calibrated defaults, labeled as such
   * in docs/ATTENTION_STYLE.md — the studies justify the phases, never these
   * exact fractions.
   */
  phaseMinBlockMin: 30,
  phaseWarmUpFrac: 0.15,
  phaseWarmUpMinMin: 5,
  phaseWarmUpMaxMin: 15,
  phaseWrapUpFrac: 0.08,
  phaseWrapUpMinMin: 3,
  phaseWrapUpMaxMin: 8,
  /** timeSense §5 — transition breathing room between placed goal blocks
   *  doubles (GAP 10 → 20): variance is the bigger problem than bias
   *  (precision g = 0.66 > accuracy g = 0.40, Zheng 2022). */
  optimisticGapMin: 20,
  /**
   * focusWindow §6 — trapezoid-with-tail kernel on the energy curve. Shape
   * from pharmacokinetics read purely as curve geometry (Volkow 2005; Kimko
   * 1999; Lin 2022); amplitude is a design choice calibrated to the workout
   * (+0.05…0.12) and nap (+0.12) kernel family, labeled as such.
   * ramp R = clamp(fwRampFrac·d, fwRampMinMin, fwRampMaxMin); hold fwAmp;
   * tail τ = clamp(fwTaperFrac·d, fwTaperMinMin, fwTaperMaxMin)/2;
   * guard d > fwGuardStartMin ⇒ A × max(fwGuardFloor, 1 − (d − 240)/600).
   */
  fwAmp: 0.1,
  fwRampFrac: 0.25,
  fwRampMinMin: 20,
  fwRampMaxMin: 45,
  fwTaperFrac: 0.3,
  fwTaperMinMin: 45,
  fwTaperMaxMin: 90,
  fwGuardStartMin: 240,
  fwGuardFloor: 0.6,
} as const;

// ── Spaced practice / retention (retention.ts) ───────────────────────────────

/**
 * The forgetting curve + spacing schedule for skill practice. An FSRS-lite
 * model (Free Spaced Repetition Scheduler, the DSR family): recall probability
 * decays as a power function of elapsed-time / stability, and a successful,
 * well-spaced session GROWS stability (the spacing effect — reviewing when
 * recall has dropped is a "desirable difficulty", Bjork). Defaults are the
 * published FSRS curve constants; the rest are gentle, no-pressure tunings.
 * Sources: Woźniak SM-2; open-spaced-repetition/FSRS; Cepeda et al. 2008
 * (the exam "ridgeline"); Karpicke & Roediger 2007 (don't test too soon).
 */
export const RETENTION_TUNING = {
  /** Power forgetting curve R(t) = (1 + factor·t/S)^decay. At t = S, R = 0.9. */
  decay: -0.5,
  factor: 19 / 81,
  /** The recall probability we aim to catch a review at (the workload knob). */
  targetRetention: 0.9,
  /** Surface a review once recall drops to/below this (≈ "getting rusty"). */
  reviewThreshold: 0.9,
  /** A brand-new skill: ~2 days until recall falls to 90%. */
  initialStabilityDays: 2,
  minStabilityDays: 0.5,
  maxStabilityDays: 365,
  /** A review found at retrievability below this counts as a relapse (forgot). */
  lapseRetrievability: 0.6,
  /** Stability resets toward this after a relapse (prior learning part-credited). */
  lapseStabilityDays: 1,
  /** Stability growth coefficient on a good review — bigger when more was due. */
  stabilityGrowth: 3,
  /** Exam ridgeline (Cepeda 2008): aim for this many spaced review sessions… */
  examSessions: 5,
  /** …with the last one this many days before the sitting (never a night-before cram). */
  examLeadDays: 1,
} as const;

// ── Sleep guidance (§2c) — defends the user's target ────────────────────────

export const GUIDANCE_TUNING = {
  /**
   * Chronic drift walks back toward the profile target at most this many
   * minutes per night (practical phase-advance rate is 15–30 min/day —
   * chronotherapy practice; Eastman & Burgess). One late night never moves
   * the recommendation: the observed value is a multi-night median.
   */
  walkBackStepMin: 30,
  /** Debt pulls bedtime earlier by up to this much… */
  debtAdvanceMaxMin: 30,
  /** …but never below target − this (regularity beats heroics). */
  earlyFloorMin: 45,
  /** And never below observed − this (the forbidden zone is real). */
  forbiddenZoneFloorMin: 60,
  /** A ≥30-min nap ending within 6 h of bed pushes it later by this. */
  lateNapDelayMin: 30,
  lateNapWindowMin: 360,
  lateNapMinLengthMin: 30,
  /** Sliding: trigger lead and the next-recommendation buffer. */
  slideTriggerLeadMin: 15,
  slideBufferMin: 30,
  /** Sliding gives up at min(next sunrise, base + this). */
  slideCapMin: 8 * 60,
  /** Never slide within this window after the last sleep ended (just woke —
   *  the night is done; tonight's recommendation is the base one). */
  justWokeGuardMin: 120,
  /** The observed median is consulted from this many nights. */
  minNightsForObserved: 3,
} as const;
