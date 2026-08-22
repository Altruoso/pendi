// The shared vocabulary: how a client connects, the canonical enums the domain
// files share, and the register → time-precision rule.

import { z } from "zod";

/** How a client is connected to its planning backend. See docs/ARCHITECTURE.md. */
export const ConnectivityMode = z.enum([
  "hosted", // company-hosted API
  "self-hosted", // user/friend-group-hosted API
  "byok", // standalone, bring-your-own model key
  "on-device", // standalone, local inference
]);
export type ConnectivityMode = z.infer<typeof ConnectivityMode>;

/** Predicted energy band for a block. */
export const EnergyLevel = z.enum(["low", "medium", "high"]);
export type EnergyLevel = z.infer<typeof EnergyLevel>;

/** The budget a block's minutes land in. `break` is the umbrella for stepping
 *  away from the day, MEALS INCLUDED (docs/WELLBEING_EVIDENCE.md §9.2). */
export const TimeKind = z.enum([
  "work",
  "rest",
  "movement",
  "break",
  "connection",
  "personal",
]);
export type TimeKind = z.infer<typeof TimeKind>;

/** The kind of effect an activity has on energy (see docs/ENERGY_MODEL.md §3). */
export const ActivityType = z.enum([
  "movement",
  "focus",
  "leisure",
  "rest",
  "break",
  "other",
]);
export type ActivityType = z.infer<typeof ActivityType>;

export const Sex = z.enum(["female", "male", "other", "prefer_not_to_say"]);
export type Sex = z.infer<typeof Sex>;

/** HH:MM 24-hour clock string. */
export const ClockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM");

/** Weekday, in iCalendar `BYDAY` form so it drops straight into an RRULE. */
export const Weekday = z.enum(["MO", "TU", "WE", "TH", "FR", "SA", "SU"]);
export type Weekday = z.infer<typeof Weekday>;

/**
 * The nature of a stretch of time, as a COMBINABLE tag set — a work meetup is
 * social + obligation + leisure. The three budget tags say WHOSE time it is;
 * `leisure` says what CHARACTER it has and moves no minutes at all. Always the
 * USER's call, never auto-assigned. docs/GOALS.md §"Pursuits" has the
 * budget-resolution order.
 */
export const NatureTag = z.enum([
  "personal", // for me (you-time budget when no stronger tag)
  "social", // with people (social budget; counts toward connection either way)
  "obligation", // owed — to self, career, family (obligated budget, under the ceiling)
  "leisure", // restorative play, whatever budget it lives in
]);
export type NatureTag = z.infer<typeof NatureTag>;

/** Accepts the legacy single string or an array; normalizes to a deduped,
 *  non-empty tag set (empty → personal). */
export const NatureTags = z
  .union([NatureTag, z.array(NatureTag)])
  .transform((v): NatureTag[] => {
    const arr = Array.isArray(v) ? [...new Set(v)] : [v];
    return arr.length ? arr : ["personal"];
  });

/**
 * The register → time-precision rule, in ONE place because both the engine and
 * the renderer need it and neither depends on the other.
 *
 * `undefined` means UNSTATED, not `slot`. Reads `natures` ONLY: inferring the
 * register from the ACTIVITY is forbidden (docs/WELLBEING_EVIDENCE.md §9).
 */
export function precisionFor(
  natures: readonly NatureTag[] | undefined,
): "slot" | "window" | undefined {
  if (!natures?.length) return undefined;
  if (natures.includes("obligation")) return "slot";
  if (natures.includes("leisure")) return "window";
  return undefined;
}

/**
 * The whole answer for a block, and the one to prefer at a call site: the
 * declared register first, then the single activity carve-out for a break,
 * which carries no `natures` and would otherwise pick up a clock time.
 *
 * **Order is the contract** — somebody who declares a break an obligation keeps
 * their declaration.
 */
export function precisionForBlock(block: {
  natures?: readonly NatureTag[];
  kind?: TimeKind;
  activityType?: ActivityType;
}): "slot" | "window" | undefined {
  const declared = precisionFor(block.natures);
  if (declared) return declared;
  const isBreak = block.kind === "break" || block.activityType === "break";
  return isBreak ? "window" : undefined;
}

/** How a task sits with THIS person: their call, per task, never assumed from a
 *  category. UNSET is not `neutral` — it means nothing was said, and the engine
 *  falls back to derived engagement (docs/ATTENTION_STYLE.md). */
export const TaskAppeal = z.enum(["dread", "neutral", "love"]);
export type TaskAppeal = z.infer<typeof TaskAppeal>;
