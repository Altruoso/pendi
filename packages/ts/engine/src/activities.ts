/**
 * Activity catalog — baseline energy requirement (cost), the default energy
 * delta (after-effect kernel magnitude), and the success/failure outcome offset.
 * docs/ENERGY_MODEL.md §3 (activity-effects layer + economy).
 */
import type { ActivityType } from "@pendi/types";

/** How demanding an activity is, ∈ [0,1] (deep focus high, rest ≈ 0). */
export function requirementFor(type: ActivityType): number {
  switch (type) {
    case "focus":
      return 0.8;
    case "movement":
      return 0.5;
    case "leisure":
      return 0.4;
    case "meal":
      return 0.2;
    case "rest":
      return 0.05;
    default:
      return 0.3;
  }
}

/**
 * Expected energy delta an activity leaves behind (the kernel magnitude before
 * outcome). Movement/rest restore; sustained focus fatigues; leisure mildly
 * restorative by default (refined by outcome). docs/ENERGY_MODEL §3.
 */
export function defaultDelta(type: ActivityType): number {
  switch (type) {
    case "movement":
      return 0.1; // transient acute-exercise boost
    case "rest":
      return 0.12; // restorative recovery
    case "leisure":
      return 0.05; // assume mildly need-satisfying unless outcome says otherwise
    case "meal":
      return 0.03;
    case "focus":
      return -0.08; // mental-fatigue after-effect
    default:
      return 0;
  }
}

/** Coefficient for the success/failure offset (Δ ≈ ±c·req·value). */
export const OUTCOME_C = 0.18;

/** Energy offset from how an activity actually went (success boosts, failure drains). */
export function outcomeOffset(
  requirement: number,
  value: number,
  outcome?: "success" | "fail",
): number {
  if (!outcome) return 0;
  const mag = OUTCOME_C * requirement * value;
  return outcome === "success" ? mag : -mag;
}
