// The shared vocabulary: how a client connects, the canonical enums the domain
// files share, and the register → time-precision rule.

import { z } from "zod";

/**
 * Shared Zod schemas for Pendi.
 *
 * These are the single source of truth for data shapes that cross the wire
 * between the API, web, native clients, and the @pendi/engine package. Derive
 * TypeScript types from the schemas with `z.infer` rather than declaring them
 * separately.
 */

/** How a client is connected to its planning backend. See docs/ARCHITECTURE.md. */
export const ConnectivityMode = z.enum([
  "hosted", // company-hosted API
  "self-hosted", // user/friend-group-hosted API
  "byok", // standalone, bring-your-own model key
  "on-device", // standalone, local inference
]);
export type ConnectivityMode = z.infer<typeof ConnectivityMode>;

// ── Canonical enums (source of truth; the UI re-exports these types) ──────────

/** Predicted energy band for a block. */
export const EnergyLevel = z.enum(["low", "medium", "high"]);
export type EnergyLevel = z.infer<typeof EnergyLevel>;

/** Kinds of time — all visually equal in legitimacy (holistic, not work-first).
 *  `break` is the umbrella for stepping away from the day, meals included; see
 *  docs/WELLBEING_EVIDENCE.md §9.2. */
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
 * `leisure` says what CHARACTER it has and never moves minutes, it colors
 * them. Labels are the USER's call, never auto-assigned: leetcode is work for
 * most and leisure for some. See docs/GOALS.md §"Pursuits" for the tag
 * semantics, the citations, and the budget-resolution order.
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
 * `obligation` → `slot`, `leisure` → `window`, anything else → `undefined`
 * meaning UNSTATED — not `slot`. `obligation` wins when a block carries both.
 * Reads `natures` ONLY: inferring the register from the ACTIVITY is the one
 * move the evidence directly forbids. See docs/WELLBEING_EVIDENCE.md §9.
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
 * The whole answer for a block: the declared register first, then the one
 * sanctioned activity carve-out — a break, which carries no `natures` and so
 * would otherwise fall through unstated and pick up a clock time.
 *
 * **Order is the contract**: someone who declares a break an obligation keeps
 * their declaration. Prefer this over {@link precisionFor} at every call site.
 * See docs/WELLBEING_EVIDENCE.md §9.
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

/**
 * How a specific task sits with THIS person — their call, per task, never
 * assumed from a category. `love` marks work that absorbs them, `dread` work
 * that fights back; unset = neutral and the engine falls back to derived
 * engagement. See docs/ATTENTION_STYLE.md §"The dials gate, the task decides".
 */
export const TaskAppeal = z.enum(["dread", "neutral", "love"]);
export type TaskAppeal = z.infer<typeof TaskAppeal>;
