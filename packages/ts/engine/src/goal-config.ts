/**
 * Per-category placement science for goals — the research table behind where a
 * goal lands in the day. Each `GoalCategory` fixes the energy demand, a default
 * time window, an energy *bias* (does it want a high-energy slot, a low one, or
 * is it flexible), how close to sleep it may run, the derived activity type and
 * the warm copy. Grounded in docs/ENERGY_MODEL.md §6.
 */
import type {
  GoalCategory,
  ActivityType,
  TimeKind,
  TimeWindow,
} from "@pendi/types";

export interface GoalConfig {
  /** Energy-effect type (drives the §3 kernel + colour). */
  activityType: ActivityType;
  /** Baseline demand ∈ [0,1] used for demand-matching. */
  energyReq: number;
  /** Default time-of-day when the user hasn't chosen one. */
  defaultWindow: TimeWindow;
  /**
   * Demand-matching bias for the slot's predicted energy:
   *  - `high`     — wants the person's peak (analytic/executive work, strength);
   *  - `low`      — wants the valleys (rest, pre-sleep reading);
   *  - `flex`     — doesn't mind, sits near the middle;
   *  - `creative` — wants the OFF-peak (insight/divergent work is better when
   *                 inhibitory control is lower — the synchrony effect,
   *                 Wieth & Zacks 2011), but still awake, not the deep valley.
   */
  energyBias: "high" | "low" | "flex" | "creative";
  /** Don't schedule within this many minutes before sleep (e.g. exercise → 90). */
  avoidBeforeSleepMin: number;
  /** Block colour kind (icon is category-driven in the UI). */
  kind: TimeKind;
  /** Warm one-liner for the block. */
  copy: (label: string) => string;
}

export const GOAL_CONFIG: Record<GoalCategory, GoalConfig> = {
  // Exercise — morning/afternoon best; vigorous exercise ending within ~1 h of
  // bed disrupts sleep (Stutz et al. 2019 meta-analysis), so keep a 90-min bar.
  exercise: {
    activityType: "movement",
    energyReq: 0.55,
    defaultWindow: "morning",
    energyBias: "high",
    avoidBeforeSleepMin: 90,
    kind: "movement",
    copy: (l) =>
      `Get moving — ${l}. A morning lift sets the tone, and you'll sleep better for it.`,
  },
  // Skill practice/learning — sharper hours; consolidates with afternoon/sleep (§6).
  practice: {
    activityType: "focus",
    energyReq: 0.8,
    defaultWindow: "afternoon",
    energyBias: "high",
    avoidBeforeSleepMin: 0,
    kind: "personal",
    copy: (l) =>
      `Focused practice on ${l} — give it your sharper hours; it sticks with sleep after.`,
  },
  // Create — insight problems are solved BETTER at off-peak hours (the
  // synchrony effect, Wieth & Zacks 2011), and creative work wants loose,
  // unhurried time — so it defaults to the evening, never the pre-work scramble.
  create: {
    activityType: "leisure",
    energyReq: 0.45,
    defaultWindow: "evening",
    energyBias: "creative",
    avoidBeforeSleepMin: 0,
    kind: "personal",
    copy: (l) =>
      `Make something — ${l}. Off-peak hours are when ideas arrive sideways; let it be loose.`,
  },
  play: {
    activityType: "leisure",
    energyReq: 0.4,
    defaultWindow: "evening",
    energyBias: "flex",
    avoidBeforeSleepMin: 0,
    kind: "personal",
    copy: (l) =>
      `Switch off and enjoy ${l} — play that satisfies actually restores you.`,
  },
  // Read/learn — evening, pre-sleep consolidation (§6).
  read: {
    activityType: "leisure",
    energyReq: 0.3,
    defaultWindow: "evening",
    energyBias: "low",
    avoidBeforeSleepMin: 0,
    kind: "personal",
    copy: (l) => `Settle in with ${l} — winding toward sleep helps it land.`,
  },
  social: {
    activityType: "leisure",
    energyReq: 0.45,
    defaultWindow: "evening",
    energyBias: "flex",
    avoidBeforeSleepMin: 0,
    kind: "connection",
    copy: (l) => `Make time for ${l} — connection is the point, not an extra.`,
  },
  relax: {
    activityType: "rest",
    energyReq: 0.1,
    defaultWindow: "evening",
    energyBias: "low",
    avoidBeforeSleepMin: 0,
    kind: "rest",
    copy: (l) => `Ease off with ${l} — rest is doing something, not nothing.`,
  },
  chores: {
    activityType: "other",
    energyReq: 0.3,
    defaultWindow: "midday",
    energyBias: "flex",
    avoidBeforeSleepMin: 0,
    kind: "personal",
    copy: (l) =>
      `Knock out ${l} while it's quick — a clear deck clears the mind.`,
  },
  other: {
    activityType: "other",
    energyReq: 0.3,
    defaultWindow: "anytime",
    energyBias: "flex",
    avoidBeforeSleepMin: 0,
    kind: "personal",
    copy: (l) => `Make space for ${l}.`,
  },
};
