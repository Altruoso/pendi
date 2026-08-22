/**
 * Day structure — how many distinct activity events a day should hold. Pure: a
 * profile in, an event budget out. Every number below is derived in
 * docs/ENERGY_MODEL.md §5, where several independent literatures converge.
 */
import type { OnboardingProfile } from "@pendi/types";
import { FOCUS_TUNING } from "./catalog.js";
import { awakeWindow } from "./energy-model.js";

export interface EventBudget {
  /** Ideal number of distinct activity events for this person's day. */
  target: number;
  /** Hard rails the planner/AI must not cross. */
  min: number;
  max: number;
  /** Demanding focus events allowed (the ~4 h/day deep-work ceiling). */
  maxFocus: number;
  /** Shortest a real event may be (below this it's a context switch). */
  minBlockMin: number;
}

/** Convergent band: never fewer than 5, never more than 9 events. */
const ABS_MIN = 5;
const ABS_MAX = 9;
const MIN_BLOCK_MIN = 30;
/** One event ≈ one ultradian cycle (~90 min) plus its transition/recovery. */
const MINUTES_PER_EVENT = 140;
/** Minutes of waking time that justify one more demanding focus block. */
const MINUTES_PER_FOCUS = 300;
const MAX_FOCUS = 3;

/** Length of the waking window in minutes (handles wrap past midnight). */
export function wakingMinutes(profile: OnboardingProfile): number {
  const { wake, sleep } = awakeWindow(profile);
  return sleep - wake;
}

/**
 * The day's event budget for this profile. Scales with the waking window and
 * nudges down a little for older adults.
 */
export function eventBudget(profile: OnboardingProfile): EventBudget {
  const waking = wakingMinutes(profile);

  // The loadShape dial re-cuts the day (docs/ATTENTION_STYLE.md §4). Absent
  // leaves the base constants untouched.
  const shape = profile.focusStyle?.loadShape;
  const perEvent =
    shape === "shorter-varied"
      ? FOCUS_TUNING.minutesPerEventShort
      : shape === "fewer-longer"
        ? FOCUS_TUNING.minutesPerEventLong
        : MINUTES_PER_EVENT;
  const absMax =
    shape === "shorter-varied"
      ? FOCUS_TUNING.maxEventsShort
      : shape === "fewer-longer"
        ? FOCUS_TUNING.maxEventsLong
        : ABS_MAX;
  const minBlockMin =
    shape === "shorter-varied"
      ? FOCUS_TUNING.minBlockShortMin
      : shape === "fewer-longer"
        ? FOCUS_TUNING.minBlockLongMin
        : MIN_BLOCK_MIN;

  let target = Math.round(waking / perEvent);
  if (profile.age >= 65) target -= 1;
  target = Math.max(ABS_MIN, Math.min(absMax, target));

  // Deliberately style-blind: the ~4 h/day deliberate-practice ceiling
  // (Ericsson 1993) is human capacity, not preference.
  const maxFocus = Math.max(
    1,
    Math.min(MAX_FOCUS, Math.round(waking / MINUTES_PER_FOCUS)),
  );

  return {
    target,
    min: ABS_MIN,
    max: absMax,
    maxFocus,
    minBlockMin,
  };
}

export function idealEventCount(profile: OnboardingProfile): number {
  return eventBudget(profile).target;
}
