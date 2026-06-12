/**
 * Activity economy accessors — thin views over the catalog (the single
 * source of truth for per-type metadata). docs/ENERGY_MODEL.md §3.
 */
import type { ActivityType } from "@pendi/types";
import { ACTIVITY_META, OUTCOME_C } from "./catalog.js";

export { ACTIVITY_META, OUTCOME_C } from "./catalog.js";

/** How demanding an activity is, ∈ [0,1] (deep focus high, rest ≈ 0). */
export function requirementFor(type: ActivityType): number {
  return ACTIVITY_META[type].requirement;
}

/** Expected energy delta an activity leaves behind (the kernel magnitude
 *  before outcome). */
export function defaultDelta(type: ActivityType): number {
  return ACTIVITY_META[type].expectedDelta;
}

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
