/**
 * Per-category placement science for goals — the research table behind where a
 * goal lands in the day, derived in docs/ENERGY_MODEL.md §6.
 */
import type {
  GoalCategory,
  ActivityType,
  TimeKind,
  TimeWindow,
} from "@pendi/types";

/** Time-of-day of the slot a goal actually LANDED in — copy reads it so a block
 *  can never claim a morning it didn't get. Evening starts at 18:00 because a
 *  17:05 block before a 19:00 class is still afternoon. */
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
   * Demand-matching bias for the slot's predicted energy. `creative` is the
   * non-obvious one: it wants the OFF-peak (the synchrony effect, Wieth & Zacks
   * 2011), but still awake — not the deep valley `low` asks for.
   */
  energyBias: "high" | "low" | "flex" | "creative";
  /** Don't schedule within this many minutes before sleep (e.g. exercise → 90). */
  avoidBeforeSleepMin: number;
  /** Block colour kind (icon is category-driven in the UI). */
  kind: TimeKind;
  /** Warm one-liner for the block. Must be SHORT — it renders inside the event
   *  block, clamped to two lines — and most categories leave `label` out
   *  entirely, because a free-text label breaks any sentence embedding it. */
  copy: (label: string, daypart: Daypart) => string;
}

export const GOAL_CONFIG: Record<GoalCategory, GoalConfig> = {
  // The 90-min bar: vigorous exercise ending within ~1 h of bed disrupts sleep
  // (Stutz et al. 2019 meta-analysis).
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
  // The copy claims nothing about WHICH hours it got: placement decides that,
  // and a "sharper hours" line on a valley slot contradicts the engine.
  practice: {
    activityType: "focus",
    energyReq: 0.8,
    defaultWindow: "afternoon",
    energyBias: "high",
    avoidBeforeSleepMin: 0,
    kind: "personal",
    copy: () => "One focused, unhurried stretch.",
  },
  // Evening, never the pre-work scramble: insight problems are solved BETTER
  // off-peak (the synchrony effect, Wieth & Zacks 2011).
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
