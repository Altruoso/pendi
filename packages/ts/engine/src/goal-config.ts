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

/** Coarse time-of-day of the slot a goal actually LANDED in — copy reads it so
 *  a block can never claim a morning (or an evening) it didn't get. Evening
 *  starts at 18:00: a 17:05 block before a 19:00 class is late afternoon, and
 *  "shake the day off" there would claim an end-of-day that hasn't happened. */
export type Daypart = "morning" | "afternoon" | "evening";
export function daypartOf(startMin: number): Daypart {
  if (startMin < 12 * 60) return "morning";
  if (startMin < 18 * 60) return "afternoon";
  return "evening";
}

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
  /** Warm one-liner for the block — SHORT (it renders inside the event block,
   *  clamped to two lines) and true for the daypart the block was actually
   *  placed in. The block's TITLE already carries the goal's label, so copy
   *  mostly leaves the label out: free-text labels ("Cook something new",
   *  "Practice an instrument") break any sentence that embeds them. */
  copy: (label: string, daypart: Daypart) => string;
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
    copy: (_l, d) =>
      d === "morning"
        ? "Get moving. It sets up the whole day."
        : d === "afternoon"
          ? "Get moving. A session here resets the head."
          : "Get moving. Shake the day off.",
  },
  // Skill practice/learning — consolidates with afternoon/sleep (§6). The copy
  // makes no claim about WHICH hours it got: placement decides that, and a
  // "sharper hours" line on a valley slot reads as the engine contradicting
  // itself.
  practice: {
    activityType: "focus",
    energyReq: 0.8,
    defaultWindow: "afternoon",
    energyBias: "high",
    avoidBeforeSleepMin: 0,
    kind: "personal",
    copy: () => "One focused, unhurried stretch.",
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
    copy: () => "Make something. Loose is fine.",
  },
  play: {
    activityType: "leisure",
    energyReq: 0.4,
    defaultWindow: "evening",
    energyBias: "flex",
    avoidBeforeSleepMin: 0,
    kind: "personal",
    copy: (_l, d) =>
      d === "evening"
        ? "Switch off and enjoy it."
        : "Play that satisfies restores you.",
  },
  // Read/learn — evening, pre-sleep consolidation (§6).
  read: {
    activityType: "leisure",
    energyReq: 0.3,
    defaultWindow: "evening",
    energyBias: "low",
    avoidBeforeSleepMin: 0,
    kind: "personal",
    copy: (_l, d) =>
      d === "evening" ? "Settle in for the night." : "A quiet stretch.",
  },
  social: {
    activityType: "leisure",
    energyReq: 0.45,
    defaultWindow: "evening",
    energyBias: "flex",
    avoidBeforeSleepMin: 0,
    kind: "connection",
    copy: (l) => `Make time for ${l}. Connection is the point.`,
  },
  relax: {
    activityType: "rest",
    energyReq: 0.1,
    defaultWindow: "evening",
    energyBias: "low",
    avoidBeforeSleepMin: 0,
    kind: "rest",
    copy: (l) => `Ease off with ${l}. Rest is doing something.`,
  },
  chores: {
    activityType: "other",
    energyReq: 0.3,
    defaultWindow: "midday",
    energyBias: "flex",
    avoidBeforeSleepMin: 0,
    kind: "personal",
    copy: (l) => `Knock out ${l}. A clear deck clears the mind.`,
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
