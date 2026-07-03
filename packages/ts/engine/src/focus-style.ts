/**
 * Attention-style helpers — the pure vocabulary behind the focus dials
 * (docs/ATTENTION_STYLE.md; constants in catalog.ts `FOCUS_TUNING`). The
 * dials are functional, self-described engine modifiers: opt-in, never a
 * diagnosis, never named back to the user. Absent dials change nothing.
 *
 * THE DIALS GATE, THE TASK DECIDES. Attention dynamics are task-specific:
 * hyperfocus is triggered by interest in THAT task, never by its category or
 * difficulty (Ashinoff & Abu-Akel 2021), the activation wall stands in front
 * of tasks that are unrewarding TO THIS PERSON (Volkow 2011), a dreaded task
 * gets escaped as fast as possible rather than overrun, and urgency itself
 * is an activator (delay aversion, Sonuga-Barke; the ICNU vocabulary). So a
 * dial only turns the machinery on; WHICH blocks it touches is decided per
 * task from the person's own declaration (`appeal` — always wins) and the
 * task's signals: a featured interest, its nature tags (want-to vs have-to,
 * user-declared per entity), and novelty. Category is at most a mild prior.
 */
import type {
  ActivityType,
  FocusStyle,
  GoalCategory,
  NatureTag,
  TaskAppeal,
  TimeKind,
} from "@pendi/types";
import { FOCUS_TUNING } from "./catalog.js";

/** The dials, safely — an unset `focusStyle` reads as "no dials set". */
export function dialsOf(profile: { focusStyle?: FocusStyle }): FocusStyle {
  return profile.focusStyle ?? {};
}

/** The shape a block/goal/step needs to answer the style questions. */
export interface FocusBlockish {
  uid?: string;
  kind?: TimeKind;
  category?: GoalCategory;
  activityType?: ActivityType;
  activationCost?: number;
  /** Which declared interest this features, if any. */
  interest?: string;
  natures?: NatureTag[];
  /** The person's own per-task call — see TaskAppeal. Always wins. */
  appeal?: TaskAppeal;
  /** False for one-off adds (novelty); true for the standing schedule. */
  recurring?: boolean;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** The person's per-task declaration as a sign: dread −1, love +1, else 0. */
export function appealOf(b: FocusBlockish): -1 | 0 | 1 {
  if (b.appeal === "love") return 1;
  if (b.appeal === "dread") return -1;
  return 0;
}

/**
 * Task-specific engagement ∈ [0,1] — how much THIS task pulls THIS person.
 * The user's `appeal` dominates outright (their call is the ground truth);
 * otherwise a deterministic floor adds the task's own signals: a featured
 * interest or a tracked release (+), a leisure character the user gave it
 * (+, restorative play — Vallerand's harmonious engagement), an obligation
 * character without one (−, have-to — Milyavskaya 2015), novelty for one-off
 * adds (+, ICNU's N), and mild category priors (chosen play/create lean
 * engaging; practice/chores/deep work lean effortful) that every explicit
 * signal overrides. Weights are calibrated defaults, labeled in the doc.
 */
export function engagementOf(b: FocusBlockish): number {
  const a = appealOf(b);
  if (a > 0) return 1;
  if (a < 0) return 0;
  let e = FOCUS_TUNING.engagementBase;
  if (b.interest) e += FOCUS_TUNING.engagementInterest;
  if (b.uid?.startsWith("release-")) e += FOCUS_TUNING.engagementInterest;
  const natures = b.natures ?? [];
  const leisureChar = natures.includes("leisure");
  if (leisureChar) e += FOCUS_TUNING.engagementLeisure;
  // Have-to without restorative character: an obligation nature, or plain
  // obligated work time (kind "work" is the obligated budget by definition).
  if (!leisureChar && (natures.includes("obligation") || b.kind === "work")) {
    e -= FOCUS_TUNING.engagementObligation;
  }
  if (b.recurring === false) e += FOCUS_TUNING.engagementNovelty;
  // Mild category priors — never decisive on their own.
  if (b.category === "play" || b.category === "create") {
    e += FOCUS_TUNING.engagementCategoryPrior;
  } else if (
    b.category === "practice" ||
    b.category === "chores" ||
    b.activityType === "focus"
  ) {
    e -= FOCUS_TUNING.engagementCategoryPrior;
  }
  return clamp01(e);
}

/**
 * Is THIS block one hyperfocus latches onto? Purely engagement-gated: a
 * loved or interest-featured task of ANY kind is prone (the classic
 * all-night work session included), a dreaded one never is — dreaded work
 * gets escaped, not overrun (Ashinoff & Abu-Akel 2021: interest-triggered,
 * never difficulty-triggered).
 */
export function hyperfocusProne(b: FocusBlockish): boolean {
  return engagementOf(b) >= FOCUS_TUNING.hyperfocusEngagement;
}

/**
 * Derived cost to BEGIN a block ∈ [0,1] — task initiation, distinct from the
 * energy to sustain it. An explicit `activationCost` (user/AI-set) wins.
 * Otherwise the wall is as tall as the task is unengaging — and URGENCY
 * tears it down: a due-now task activates on its own (delay aversion makes
 * "finally starting at the deadline" the norm, not the exception), so
 * scaffolds concentrate where they help: unengaging work with a far-off or
 * absent deadline.
 */
export function activationCostOf(b: FocusBlockish, urgency = 0): number {
  if (b.activationCost != null) return b.activationCost;
  const wall =
    FOCUS_TUNING.activationBase -
    FOCUS_TUNING.activationSlope * engagementOf(b);
  const u = clamp01(urgency);
  return clamp01(wall * (1 - FOCUS_TUNING.urgencyRelief * u));
}

const clampInt = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, Math.round(v)));

/**
 * Ease-in minutes for a scaffolded block — the §1 activation scaffold's
 * time-shape (docs/ATTENTION_STYLE.md §7). Existence evidenced (goal
 * reconstruction at task start: Altmann & Trafton 2002; Mark 2005); the
 * share is a calibrated default.
 */
export function warmUpMinutesFor(durationMin: number): number {
  return clampInt(
    FOCUS_TUNING.phaseWarmUpFrac * durationMin,
    FOCUS_TUNING.phaseWarmUpMinMin,
    FOCUS_TUNING.phaseWarmUpMaxMin,
  );
}

/**
 * Landing minutes for a hyperfocus-prone block — the §2 wrap-up's
 * time-shape, scaled gently from Leroy & Glomb 2018's ~1-minute
 * ready-to-resume intervention (calibrated default, labeled).
 */
export function wrapUpMinutesFor(durationMin: number): number {
  return clampInt(
    FOCUS_TUNING.phaseWrapUpFrac * durationMin,
    FOCUS_TUNING.phaseWrapUpMinMin,
    FOCUS_TUNING.phaseWrapUpMaxMin,
  );
}

/**
 * The wrap-up's ready-to-resume note (Leroy & Glomb 2018): externalizing
 * "where I stopped + the very next step" lets the mind release the task.
 * A template, never AI; warm, never a demand.
 */
export function wrapUpStepFor(): string {
  return (
    "Leave a note for future you: where you stopped, and the very next " +
    "step. Picking this back up will be easy."
  );
}

/**
 * Deterministic tiny first step for a hard-to-start block — one warm,
 * concrete line, phrased to sit naturally after "I will …" in the if-then.
 * Templates, never AI: the scaffold works with zero keys configured.
 */
export function firstStepFor(
  category?: GoalCategory,
  activityType?: ActivityType,
): string {
  if (category === "practice") return "Set up and run the first two minutes.";
  if (category === "chores") return "Pick the smallest piece and start it.";
  if (category === "create") return "Lay things out and make one rough mark.";
  if (activityType === "focus") {
    return "Open the first file or page and read one line.";
  }
  return "Start with the first two minutes.";
}

/**
 * The if-then plan (implementation intention — Gollwitzer & Sheeran 2006;
 * d ≈ 1.09 in ADHD samples, Gawrilow 2011). The cue must be concrete and
 * perceptible: the end of the previous block when one exists, else the
 * reminder itself. One plan per block, never stacked.
 */
export function ifThenFor(
  cueTitle: string | undefined,
  firstStep: string,
): string {
  const step = firstStep.charAt(0).toLowerCase() + firstStep.slice(1);
  const cue = cueTitle ? `${cueTitle} ends` : "my reminder rings";
  return `When ${cue}, I will ${step}`;
}
