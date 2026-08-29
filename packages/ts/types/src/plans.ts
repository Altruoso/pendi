// A generated day and the readings taken over it — blocks, the energy curve,
// weather, balance, quotas, cycle actuals — plus the board that shows them.

import { z } from "zod";
import {
  ActivityType,
  ClockTime,
  EnergyLevel,
  NatureTag,
  TaskAppeal,
  TimeKind,
} from "./core.js";
import { GoalCategory } from "./time-slices.js";

/** Minutes of head start for a block's "about to start" nudge. */
export const DEFAULT_NOTIFY_LEAD_MIN = 10;

/**
 * Where a block came from, when it did not come from Pendi. PLURAL because RFC
 * 5545 makes `UID` unique per event, so one real meeting legitimately arrives
 * from several connected calendars at once — one block knowing both sources,
 * not two stacked.
 *
 * `name` is denormalized, which is only safe because this is a RESOLVE-TIME
 * value that must never reach a stored row: a renamed or deleted calendar's
 * label would otherwise be pinned in the user's data forever. Every persistence
 * path strips it (`stripOrigin`), and a new one has to as well.
 */
export const BlockOrigin = z.object({
  sources: z
    .array(
      z.object({
        /** The `calendar_source` row id. */
        id: z.string(),
        /** That source's user-given label ("Work", "Family"). */
        name: z.string(),
      }),
    )
    .min(1),
});
export type BlockOrigin = z.infer<typeof BlockOrigin>;

/** A single planned block within a day. */
export const PlanBlock = z.object({
  id: z.string(),
  /** The originating schedule/override block uid — the CRUD target. */
  uid: z.string().default(""),
  /**
   * The uid of the block this one sits INSIDE, when the placer knows it.
   *
   * A HINT, never an invariant: a renderer must also accept containment derived
   * from time, and must degrade to a sibling when the parent is gone or the
   * child has drifted outside it.
   */
  parentUid: z.string().optional(),
  /**
   * How precisely this block claims its time: `slot` happens AT this clock time,
   * `window` happens SOMEWHERE in this span and must be rendered that way.
   *
   * **Absent means UNSTATED, not `slot`** — resolve it with
   * `block.precision ?? precisionForBlock(block)` (core.ts), never
   * `precision ?? "slot"` and never the bare `precisionFor`, which omits the
   * break carve-out. docs/WELLBEING_EVIDENCE.md §9.
   */
  precision: z.enum(["slot", "window"]).optional(),
  /** From the recurring schedule, as against a one-off `add` override. */
  recurring: z.boolean().default(false),
  title: z.string().min(1),
  start: z.iso.datetime(),
  /**
   * **An `end` whose time-of-day is not LATER than `start`'s is the next day.**
   * A block that runs past midnight stays one row on the day it starts, so
   * readers must unfold it ({@link endMinuteOf}) rather than subtract the two
   * wall clocks — plain subtraction gives an overnight block a negative
   * duration. docs/SCHEDULING.md § "A block that runs past midnight".
   */
  end: z.iso.datetime(),
  kind: TimeKind.default("personal"),
  energy: EnergyLevel.default("medium"),
  /** What Pendi suggests doing in this block. */
  recommendation: z.string().default(""),
  /** How this activity affects energy (docs/ENERGY_MODEL.md §3). */
  activityType: ActivityType.default("other"),
  /** Which interest this block features, if any. */
  interest: z.string().optional(),
  category: GoalCategory.optional(),
  /** Baseline energy cost ∈ [0,1]. */
  energyRequirement: z.number().min(0).max(1).default(0.3),
  /** Expected energy delta ∈ [-1,1]. */
  expectedEnergyDelta: z.number().min(-1).max(1).default(0),
  /** Milligrams. Its own kernel, not the block one: a coffee's lift arrives over
   *  ~45 min and outlasts every other activity effect by hours. */
  caffeineMg: z.number().int().min(0).max(600).optional(),
  /** Meaningfulness ∈ [0,1]; scales the success/failure offset. */
  value: z.number().min(0).max(1).default(0.5),
  /** User feedback, which feeds adaptive re-prediction. */
  outcome: z.enum(["success", "fail"]).optional(),
  notes: z.string().optional(),
  /** Carried from the seeding entity. The balance LENS reads these; `kind` stays
   *  the budget the minutes land in. */
  natures: z.array(NatureTag).optional(),
  appeal: TaskAppeal.optional(),
  /** Carried through from whatever seeded the block, so the materialization pass
   *  can read a resolved day and see which blocks asked to be announced. */
  notifyAtStart: z.boolean().optional(),
  /** Absent = {@link DEFAULT_NOTIFY_LEAD_MIN}. */
  notifyLeadMin: z.number().int().min(0).max(120).optional(),
  /** Cost to BEGIN ∈ [0,1] — task initiation, distinct from the energy to
   *  SUSTAIN (`energyRequirement`). docs/ATTENTION_STYLE.md. */
  activationCost: z.number().min(0).max(1).optional(),
  /** A tiny first step and an if-then plan for a hard-to-start block
   *  (docs/ATTENTION_STYLE.md §1). */
  activation: z
    .object({
      firstStep: z.string().max(200).optional(),
      ifThen: z.string().max(240).optional(),
    })
    .optional(),
  /** Unfinished dependencies this session waits on. The block still holds its
   *  place in the day, marked not-yet-startable rather than shown as free time.
   *  Absent = startable. */
  blockedBy: z.string().max(300).optional(),
  /** Absent = one undivided span (docs/ATTENTION_STYLE.md §7). */
  phases: z
    .object({
      warmUpMin: z.number().int().min(1).max(60).optional(),
      wrapUpMin: z.number().int().min(1).max(30).optional(),
      /** Where you stopped and the very next step. */
      wrapUp: z.string().max(200).optional(),
    })
    .optional(),
  /**
   * Which connected calendar(s) this block came in from; absent = Pendi's own.
   * Optional at every hop, so `tsc` cannot police a construction site that drops
   * it — name it explicitly rather than relying on a spread.
   */
  origin: BlockOrigin.optional(),
});
export type PlanBlock = z.infer<typeof PlanBlock>;

/** Minute-of-day of a plan datetime's wall clock. */
export const clockMinuteOf = (iso: string): number => {
  const m = /T(\d{2}):(\d{2})/.exec(iso);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
};

/** Minute-of-day a block starts at — the frame {@link endMinuteOf} unfolds into. */
export const startMinuteOf = (block: { start: string }): number =>
  clockMinuteOf(block.start);

/**
 * A block's end in {@link startMinuteOf}'s frame, past 1440 when it runs into
 * the next day. **THE way to read {@link PlanBlock.end}** — see the invariant
 * there. An end equal to the start reads as zero minutes, not a full day.
 */
export const endMinuteOf = (block: { start: string; end: string }): number => {
  const s = clockMinuteOf(block.start);
  const e = clockMinuteOf(block.end);
  return e >= s ? e : e + 1440;
};

/** A point on the predicted energy curve. */
export const EnergyPoint = z.object({
  minutes: z.number().int().min(0).max(1439),
  value: z.number().min(0).max(1),
});
export type EnergyPoint = z.infer<typeof EnergyPoint>;

/** A notable stretch of weather within the day (from the hourly forecast). */
export const WeatherEvent = z.object({
  startLocal: ClockTime,
  endLocal: ClockTime,
  kind: z.enum([
    "cloudy",
    "fog",
    "drizzle",
    "rain",
    "showers",
    "snow",
    "thunderstorm",
    "breezy",
    "gusty",
  ]),
  label: z.string(),
});
export type WeatherEvent = z.infer<typeof WeatherEvent>;

/** A compact summary of current weather for a day. */
export const WeatherSummary = z.object({
  tempC: z.number(),
  code: z.number().int(),
  label: z.string(),
  isDaylight: z.boolean().optional(),
  /** Local "HH:MM" sunrise/sunset for the day, when known. */
  sunrise: z.string().optional(),
  sunset: z.string().optional(),
  /** Hour-resolution weather stretches, for marking on the timeline. */
  events: z.array(WeatherEvent).optional(),
  /**
   * The place this reading is FOR, stamped by whoever resolved it. It travels
   * WITH the summary rather than being re-derived from the profile at display
   * time, because a plan on screen was built against the location the profile
   * held THEN. Absent only on a summary predating the field — never because the
   * reading came from nowhere.
   */
  place: z.string().optional(),
});
export type WeatherSummary = z.infer<typeof WeatherSummary>;

/** Where the day's 24 hours go. The first four partition the day; the rest are
 *  CROSS-CUTTING lenses that re-count the same minutes by character. */
export const DayBalance = z.object({
  sleepMin: z.number().int().min(0),
  obligatedMin: z.number().int().min(0),
  /** Goals, meals, rest, connection. */
  personalMin: z.number().int().min(0),
  /** Waking time left unplanned. */
  freeMin: z.number().int().min(0),
  /** Connection-kind blocks PLUS social-tagged blocks in other budgets — a
   *  funeral, community service, the team dinner. */
  connectionMin: z.number().int().min(0).optional(),
  /** Leisure CHARACTER across all budgets, so a leisure work meetup counts. */
  leisureMin: z.number().int().min(0).optional(),
  movementMin: z.number().int().min(0).optional(),
  /** An "of which" slice INSIDE `obligatedMin`, not a fifth budget. */
  projectMin: z.number().int().min(0).optional(),
  /** Focus character wherever it lives — a workday IS engagement. Descriptive
   *  only: no band and no state, unlike `practice` below. */
  focusMin: z.number().int().min(0).optional(),
  /** Per-STREAM minutes, NEVER aggregated across streams: the ~4 h/day
   *  deliberate-practice envelope is per skill (docs/GOALS.md). */
  practice: z
    .array(z.object({ label: z.string(), minutes: z.number().int().min(0) }))
    .optional(),
});
export type DayBalance = z.infer<typeof DayBalance>;

/** A quota with a target the user set or Pendi suggested. */
const TargetBand = z.object({
  plannedMin: z.number().int().min(0),
  targetMin: z.number().int().min(0),
  state: z.enum(["under", "ok", "high"]),
});
/** Planned against a research floor/ceil band. No hard target, and never an
 *  alarm — a lens is a reading, not something to hit. */
const LensBand = z.object({
  plannedMin: z.number().int().min(0),
  floorMin: z.number().int().min(0),
  ceilMin: z.number().int().min(0),
  state: z.enum(["none", "thin", "ok", "high"]),
});

/**
 * How the planned day sits against the user's per-cycle quotas (docs/GOALS.md).
 * A `high` state is never a warning — it biases suggestions, nothing more.
 */
export const QuotaReport = z.object({
  sleep: z.object({
    plannedMin: z.number().int().min(0),
    targetMin: z.number().int().min(0),
    state: z.enum(["under", "ok"]),
  }),
  /** SOLO discretionary time; connection is `social`, never folded in here. */
  youTime: TargetBand,
  social: TargetBand,
  leisure: LensBand.optional(),
  /** WHO 2020: 150–300 moderate min/week ≈ 21–43/day. */
  movement: LensBand.optional(),
  /** `loaded` is false on a day with no obligations scheduled — a free day is
   *  defined by the user's own schedule, never by the calendar. */
  obligated: z
    .object({
      plannedMin: z.number().int().min(0),
      maxMin: z.number().int().min(0),
      state: z.enum(["ok", "over"]),
      loaded: z.boolean().default(true),
    })
    .optional(),
});
export type QuotaReport = z.infer<typeof QuotaReport>;

/** User-logged reality for one cycle — hours the plan cannot see. Which one
 *  Pendi INVITES follows the personality modifier; both are accepted from
 *  anyone. */
export const CycleActuals = z.object({
  date: z.iso.date(),
  socialMin: z.number().int().min(0).max(1440).optional(),
  youTimeMin: z.number().int().min(0).max(1440).optional(),
});
export type CycleActuals = z.infer<typeof CycleActuals>;

export const LogCycleActualsRequest = CycleActuals.refine(
  (v) => v.socialMin != null || v.youTimeMin != null,
  { message: "log at least one of socialMin / youTimeMin" },
);
export type LogCycleActualsRequest = z.infer<typeof LogCycleActualsRequest>;

export const BalanceDay = z.object({
  date: z.iso.date(),
  balance: DayBalance,
  quota: QuotaReport.optional(),
  /** What the user said actually happened, which outranks what was allotted. */
  actuals: CycleActuals.omit({ date: true }).optional(),
});
export type BalanceDay = z.infer<typeof BalanceDay>;

/** One warm sentence about how a cycle's hours landed — AI-written when
 *  configured, a deterministic state line otherwise. */
export const BalanceReflectionResponse = z.object({
  date: z.iso.date(),
  text: z.string().default(""),
  /** True when the sentence came from, or could have come from, the AI seam. */
  aiAvailable: z.boolean(),
});
export type BalanceReflectionResponse = z.infer<
  typeof BalanceReflectionResponse
>;

/**
 * One needs-bar row, shared by the engine's donut model and `@pendi/ui`'s
 * NeedsBars so the two cannot drift. An interface, not a schema: it never
 * crosses the wire.
 */
export interface CycleNeedRow {
  label: string;
  /** A CSS color, `var(--kind-…)`. */
  color: string;
  /** Minutes the day holds for this need. */
  value: number;
  /** Soft band in minutes; omit both for a plain bar. */
  floor?: number;
  ceil?: number;
  target?: number;
  /** Inverts the reading: UNDER `ceil` is the good place. */
  ceilingMode?: boolean;
  /** Right-hand reading, e.g. "1½h actually · target 1h". */
  amount: string;
  note?: string | null;
  /** Provenance chip: "yours" | "suggested" | "logged" | "measured". */
  src?: string | null;
  srcTitle?: string;
}

// A user's dashboards on the wire: structurally `@pendi/widgets`' store state.
// Widget internals stay loose here — the server only stores and returns the
// board JSON, and `@pendi/widgets` owns the strict shape.

export const SyncedWidget = z.object({
  uid: z.string(),
  type: z.string(),
  size: z.string(),
  x: z.number().int(),
  y: z.number().int(),
  w: z.number().int(),
  h: z.number().int(),
  config: z.record(z.string(), z.unknown()).optional(),
});
export type SyncedWidget = z.infer<typeof SyncedWidget>;

export const SyncedDashboard = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(["mobile", "tablet", "desktop"]),
  widgets: z.array(SyncedWidget),
});
export type SyncedDashboard = z.infer<typeof SyncedDashboard>;

export const DashboardState = z.object({
  version: z.literal(1),
  dashboards: z.array(SyncedDashboard),
  activeId: z.string(),
});
export type DashboardState = z.infer<typeof DashboardState>;
