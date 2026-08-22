/**
 * Attention-style helpers — the pure vocabulary behind the focus dials
 * (docs/ATTENTION_STYLE.md; constants in catalog.ts `FOCUS_TUNING`). Opt-in,
 * never a diagnosis, never named back to the user; absent dials change nothing.
 *
 * **THE DIALS GATE, THE TASK DECIDES.** A dial only turns the machinery on —
 * WHICH blocks it touches is decided per task from the person's declaration
 * (`appeal`, always wins) and the task's own signals, because the underlying
 * dynamics are task-specific rather than categorical (Ashinoff & Abu-Akel 2021;
 * Volkow 2011). Category is at most a mild prior.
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
 * **The user's `appeal` dominates outright**; everything below it is a
 * deterministic floor over the task's own signals (Vallerand; Milyavskaya
 * 2015). The weights are calibrated defaults, labeled as such in
 * docs/ATTENTION_STYLE.md.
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
  // Kind "work" IS the obligated budget, so it counts as a have-to on its own.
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
 * Is THIS block one hyperfocus latches onto? Engagement-gated, so a loved task
 * of ANY kind is prone and a dreaded one never is — interest-triggered, never
 * difficulty-triggered (Ashinoff & Abu-Akel 2021).
 */
export function hyperfocusProne(b: FocusBlockish): boolean {
  return engagementOf(b) >= FOCUS_TUNING.hyperfocusEngagement;
}

/**
 * Cost to BEGIN a block ∈ [0,1] — task initiation, distinct from the energy to
 * sustain it. An explicit `activationCost` wins. Otherwise urgency tears the
 * wall down (delay aversion, Sonuga-Barke), which concentrates the scaffolds on
 * unengaging work with a far-off or absent deadline.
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
 * Ease-in minutes for a scaffolded block (docs/ATTENTION_STYLE.md §7). The
 * phase's existence is evidenced (Altmann & Trafton 2002; Mark 2005); the SHARE
 * is a calibrated default.
 */
export function warmUpMinutesFor(durationMin: number): number {
  return clampInt(
    FOCUS_TUNING.phaseWarmUpFrac * durationMin,
    FOCUS_TUNING.phaseWarmUpMinMin,
    FOCUS_TUNING.phaseWarmUpMaxMin,
  );
}

/**
 * Landing minutes for a hyperfocus-prone block, scaled from Leroy & Glomb
 * 2018's ~1-minute ready-to-resume intervention (a calibrated default).
 */
export function wrapUpMinutesFor(durationMin: number): number {
  return clampInt(
    FOCUS_TUNING.phaseWrapUpFrac * durationMin,
    FOCUS_TUNING.phaseWrapUpMinMin,
    FOCUS_TUNING.phaseWrapUpMaxMin,
  );
}

/** The wrap-up's ready-to-resume note (Leroy & Glomb 2018). A template, never
 *  AI — the scaffold works with zero keys configured. */
export function wrapUpStepFor(): string {
  return (
    "Leave a note for future you: where you stopped, and the very next " +
    "step. Picking this back up will be easy."
  );
}

/**
 * Deterministic tiny first step for a hard-to-start block, phrased to sit
 * naturally after "I will …" in {@link ifThenFor}. Templates, never AI.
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
 * Gawrilow 2011). **The cue must be concrete and perceptible**, so it is the
 * previous block's end where one exists, else the reminder itself. One plan per
 * block, never stacked.
 */
export function ifThenFor(
  cueTitle: string | undefined,
  firstStep: string,
): string {
  const step = firstStep.charAt(0).toLowerCase() + firstStep.slice(1);
  const cue = cueTitle ? `${cueTitle} ends` : "my reminder rings";
  return `When ${cue}, I will ${step}`;
}
