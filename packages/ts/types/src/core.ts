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
 *  `break` is the umbrella for stepping away from the day: meals are the
 *  research-backed case of it, but a coffee, a tea or a smoke is the same
 *  shape of time and belongs to the same kind. */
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
 * The nature of a stretch of time, as a COMBINABLE tag set — a funeral is
 * social + obligation; community service is social + obligation; a work
 * meetup is social + obligation + leisure; anime with friends is personal +
 * social + leisure. Three budget tags say WHOSE time it is (self-concordance,
 * Sheldon & Elliot 1999; want-to/have-to, Milyavskaya et al. 2015); the
 * leisure tag says what CHARACTER it has — restorative play vs effortful
 * work (harmonious vs obsessive engagement, Vallerand 2003; leisure as both
 * a need and a luxury, Giurge 2020; Sharif 2021's too-little/too-much arc).
 * Labels are the USER's call (or the LLM asking, profile in hand) — never
 * auto-assigned: leetcode is work for most and leisure for some.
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
 * `obligation` → `slot`: precise scheduling costs a work-register task
 * nothing. `leisure` → `window`: it costs a leisure-register one real
 * enjoyment, and a start time alone is enough to do it. Anything else →
 * `undefined`, meaning UNSTATED — not `slot`. Defaulting an untagged block to
 * a clock time is how every rest block acquires one
 * (docs/WELLBEING_EVIDENCE.md §4.2, §8.1).
 *
 * **`obligation` beats `leisure` when a block carries both**, and the reason is
 * that they are not competing answers to one question. Per docs/GOALS.md the
 * three budget tags say WHOSE time it is; `leisure` "never moves minutes, it
 * colors them" — it is the time's character. Precision follows whose time it
 * is. The team dinner and the community-service shift are `obligation +
 * leisure`: owed time that happens to be pleasant, and owed time is kept.
 *
 * This is not the §8.1 doubt case. "When in doubt, default to the unstructured
 * treatment" governs the ABSENCE of a signal, which is why no tags at all
 * returns `undefined` rather than `slot`. A block tagged both ways is not
 * doubt — it is two declarations about two different axes, and the person made
 * both.
 *
 * Reads only `natures`, which is the person's own declaration. It must never
 * be extended to infer the register from the ACTIVITY — the same show is a job
 * for one person and an evening off for another, and that inference is the one
 * move the evidence directly forbids (§3). The single sanctioned exception is
 * a break, which carries no natures and which §4.2 names outright ("give a
 * break a home, not a timestamp"); callers handle that case explicitly rather
 * than smuggling it in here.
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
 * The whole answer for a block: the person's declared register first, then the
 * one sanctioned activity carve-out.
 *
 * `precisionFor` deliberately refuses to look at the activity, so a break —
 * which the engine emits with no `natures` at all — would fall through it
 * unstated and be rendered as a slot by whatever resolves the absent case.
 * §4.2 names that exact failure ("give a break a home, not a timestamp") and
 * calls out the commit that introduced it, so the carve-out has to live
 * somewhere. Here, composed, so every surface gets the same answer.
 *
 * **Order is the contract.** The register runs FIRST: someone who declares a
 * break an obligation — a rostered break, a medication-with-food break — keeps
 * their declaration, and the activity never overrides it. Reversing these two
 * lines is the §3 violation, which is why they are one function rather than a
 * convention each caller re-implements.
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
 * assumed from a category (docs/ATTENTION_STYLE.md: engagement is
 * task-specific; interest drives hyperfocus, aversion drives avoidance —
 * Ashinoff & Abu-Akel 2021; Volkow 2011). `love` marks work that absorbs
 * them (guarded landing room when the sticky dial is on, never a "start
 * small" nudge); `dread` marks work that fights back (a first step + honest
 * padding, and no absorption buffer — dreaded work gets escaped, not
 * overrun). Unset = neutral; the engine falls back to derived signals.
 */
export const TaskAppeal = z.enum(["dread", "neutral", "love"]);
export type TaskAppeal = z.infer<typeof TaskAppeal>;
