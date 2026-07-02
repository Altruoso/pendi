/**
 * Attention-style helpers — the small pure vocabulary behind the focus dials
 * (docs/ATTENTION_STYLE.md; constants in catalog.ts `FOCUS_TUNING`). The
 * dials are functional, self-described engine modifiers: opt-in, never a
 * diagnosis, never named back to the user. Absent dials change nothing.
 */
import type {
  ActivityType,
  FocusStyle,
  GoalCategory,
  TimeKind,
} from "@pendi/types";
import { FOCUS_TUNING } from "./catalog.js";

/** The dials, safely — an unset `focusStyle` reads as "no dials set". */
export function dialsOf(profile: { focusStyle?: FocusStyle }): FocusStyle {
  return profile.focusStyle ?? {};
}

/** The shape a block needs to answer the style questions. */
export interface FocusBlockish {
  uid?: string;
  kind?: TimeKind;
  category?: GoalCategory;
  activityType?: ActivityType;
  activationCost?: number;
}

/**
 * Is this block the kind hyperfocus latches onto? Interest-triggered, never
 * difficulty-triggered (Ashinoff & Abu-Akel 2021): play/create goals, fresh
 * releases, and leisure-character blocks.
 */
export function hyperfocusProne(b: FocusBlockish): boolean {
  return (
    b.category === "play" ||
    b.category === "create" ||
    (b.uid?.startsWith("release-") ?? false) ||
    b.activityType === "leisure"
  );
}

/**
 * Derived cost to BEGIN a block ∈ [0,1] — task initiation, distinct from the
 * energy to sustain it. An explicit `activationCost` (user-set) always wins;
 * otherwise low-interest obligated focus work (practice, chores, work-kind
 * focus blocks) is expensive to start, everything else is the neutral default.
 */
export function activationCostOf(b: FocusBlockish): number {
  if (b.activationCost != null) return b.activationCost;
  if (b.category === "practice" || b.category === "chores") {
    return FOCUS_TUNING.activationCostHigh;
  }
  if (b.kind === "work" && b.activityType === "focus") {
    return FOCUS_TUNING.activationCostHigh;
  }
  return FOCUS_TUNING.activationCostDefault;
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
