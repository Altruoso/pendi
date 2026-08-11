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

// ── Plans, blocks, energy ────────────────────────────────────────────────────

/**
 * Default head start for a block's "about to start" nudge, in minutes. Long
 * enough to finish a sentence and walk to the next thing, short enough that it
 * is still about the block rather than a countdown to it.
 */
export const DEFAULT_NOTIFY_LEAD_MIN = 10;

/**
 * Where a block came from, when it did not come from Pendi.
 *
 * Keyed by the `calendar_source` ROW, never by vendor: a new backend is a new
 * source row, not a schema change. The row's `kind` already carries which
 * transport it speaks, and nothing here should ever learn a brand name.
 *
 * PLURAL because RFC 5545 makes `UID` globally unique per event, so one real
 * meeting legitimately arrives from several connected calendars at once — the
 * same standup on a work feed and a personal one is ONE block that knows both
 * sources, not two blocks stacked on each other.
 *
 * `name` is denormalized so the renderer does not have to fetch the source list
 * to label a block. That is only safe because origin is a RESOLVE-TIME value:
 * it is stamped onto in-memory blocks while a day is generated and must never
 * reach a stored row, or a renamed or deleted calendar's label would be pinned
 * in the user's data forever. The invariant is ENFORCED, not assumed —
 * `ScheduleRepository.append` and `OverrideRepository.upsert` strip it on write
 * (see `stripOrigin` in plans.repository.ts). Do not add a third persistence
 * path without stripping there too.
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
   * The uid of the block this one sits INSIDE, when the placer knows it — a
   * project session carved out of the commitment it is paired `during`, a task
   * inside an allocation. Containment is what makes the timeline layered
   * rather than flat: without it a session inside its commitment reads as two
   * events colliding, which is what the flat lane packer renders today.
   *
   * A HINT, never an invariant. The renderer must also accept containment
   * derived from time, and must degrade to a sibling when the parent is gone
   * or the child has drifted outside it — the same stance `busyInside` takes
   * in engine/src/projects.ts, where the container is identified by TIME and
   * not by uid spelling.
   */
  parentUid: z.string().optional(),
  /**
   * How precisely this block is claiming its time.
   *
   * `slot`   — it happens at this clock time. Right for work: precise
   *            scheduling costs a work-register task nothing.
   * `window` — it happens SOMEWHERE in this span, and the surface must render
   *            it that way. Right for leisure, rest and breaks.
   *
   * This is not decoration. Giving a leisure activity a specific time makes it
   * feel like work and measurably reduces enjoyment of the real thing, and a
   * start time ALONE is enough to do it — "we only set the start, not the end"
   * is not a mitigation. A day-or-window commitment removes the penalty
   * entirely, at a known cost in follow-through
   * (docs/WELLBEING_EVIDENCE.md §4.2).
   *
   * Chosen from the person's declared register (`natures`) by
   * {@link precisionFor}, NEVER from the activity: the same show is a job for one person and an evening off for
   * another, and only they know which (§3). The engine may still reason about
   * a `window` block as a point when it has to place around it; the contract
   * is about what the person is shown and held to.
   *
   * Optional rather than defaulted on purpose: a zod `.default()` makes the
   * field REQUIRED on the inferred output type, which would force every one of
   * the engine's block-construction sites to set it and break this gate's
   * additive promise.
   *
   * **Absent means UNSTATED, not `slot`.** `precision ?? "slot"` would resolve
   * every block in existence — every break, meal, rest and leisure block — to
   * a precise time, which is the harm §4.2 describes rather than the fix. Absent must fall back to the
   * register: `block.precision ?? precisionForBlock(block)` — the shared rule
   * exported from this package, so the engine and the renderer cannot drift.
   * Use `precisionForBlock`, not `precisionFor`: the former adds the one
   * sanctioned break carve-out in the right ORDER, and a break carries no
   * natures, so the register rule alone leaves every meal unstated and it gets
   * a clock time from whatever resolves the absent case. An explicit
   * value is the person overriding that derivation, and the derivation is the
   * default because when in doubt the evidence says choose the unstructured
   * treatment (§8.1).
   *
   * One writer other than the person: `placeProjectBlocks` stamps `window` on
   * a session it nests inside a window-precision container, so a child is
   * never drawn finer than the thing it sits in. It can only ever make a block
   * ROUGHER, never sharper, so "carries a precision" still means "something
   * asked for this to be softer than the register alone would give".
   */
  precision: z.enum(["slot", "window"]).optional(),
  /** True if this came from the recurring schedule (vs a one-time `add` override). */
  recurring: z.boolean().default(false),
  title: z.string().min(1),
  start: z.iso.datetime(),
  end: z.iso.datetime(),
  kind: TimeKind.default("personal"),
  energy: EnergyLevel.default("medium"),
  /** What Pendi suggests doing in this block. */
  recommendation: z.string().default(""),
  /** How this activity affects energy (docs/ENERGY_MODEL.md §3). */
  activityType: ActivityType.default("other"),
  /** Which interest this block features, if any (for the cadence model). */
  interest: z.string().optional(),
  /** Goal category, if this block is a goal — drives the timeline icon. */
  category: GoalCategory.optional(),
  /** Baseline energy demand/cost ∈ [0,1] (§3 economy). */
  energyRequirement: z.number().min(0).max(1).default(0.3),
  /** Expected energy delta the planner applies for this block (§3 kernel). */
  expectedEnergyDelta: z.number().min(-1).max(1).default(0),
  /** Caffeine this block delivers, mg. Its own kernel, not the block one: a
   *  coffee's lift arrives over ~45 min and outlasts every other activity
   *  effect by hours (§3b). Optional and additive — a block without it is
   *  unchanged. */
  caffeineMg: z.number().int().min(0).max(600).optional(),
  /** Meaningfulness ∈ [0,1], scales the success/failure offset. */
  value: z.number().min(0).max(1).default(0.5),
  /** User feedback on how it went; drives adaptive re-prediction. */
  outcome: z.enum(["success", "fail"]).optional(),
  notes: z.string().optional(),
  /** Nature tags carried from the seeding entity — the balance lens reads
   *  these; `kind` stays the budget the minutes land in. */
  natures: z.array(NatureTag).optional(),
  /** How this task sits with the person — see {@link TaskAppeal}. Drives the
   *  task-specific attention machinery (docs/ATTENTION_STYLE.md). */
  appeal: TaskAppeal.optional(),
  /** The per-block nudge opt-in, carried through from whatever seeded this
   *  block (recurring master or that day's override) so the materialization
   *  pass can read a resolved day and see which blocks asked to be announced.
   *  See `RecurringBlock.notifyAtStart`. */
  notifyAtStart: z.boolean().optional(),
  /** Minutes of head start for that nudge. Absent = {@link DEFAULT_NOTIFY_LEAD_MIN}. */
  notifyLeadMin: z.number().int().min(0).max(120).optional(),
  /** Cost to BEGIN this block ∈ [0,1] — task initiation, distinct from the
   *  energy to SUSTAIN it (`energyRequirement`). Engine-derived default from
   *  interest/category; drives activation scaffolds when
   *  `focusStyle.activation === "hard"` (docs/ATTENTION_STYLE.md). */
  activationCost: z.number().min(0).max(1).optional(),
  /** Activation scaffold for hard-to-start blocks: a tiny first step and an
   *  if-then plan (implementation intentions, Gollwitzer & Sheeran 2006;
   *  effective in ADHD samples, Gawrilow & Gollwitzer 2008). Deterministic
   *  templates by default; AI only refines the wording. */
  activation: z
    .object({
      firstStep: z.string().max(200).optional(),
      ifThen: z.string().max(240).optional(),
    })
    .optional(),
  /** Unfinished dependencies this planned session waits on (project blocks):
   *  the block holds its place in the day's IDEAL shape — the engagement is
   *  visible, honestly marked as not-yet-startable, never shown as free
   *  time. Absent = startable. */
  blockedBy: z.string().max(300).optional(),
  /** Intra-block phases — a gentle time-shape: an ease-in at the start (the
   *  §1 activation scaffold's runway) and/or a landing at the end (a §2
   *  ready-to-resume wrap-up). Engine-derived and dial-gated
   *  (docs/ATTENTION_STYLE.md §7); the focused core is the remainder.
   *  Absent = one undivided span. */
  phases: z
    .object({
      /** Minutes of ease-in at the block's start. */
      warmUpMin: z.number().int().min(1).max(60).optional(),
      /** Minutes of landing at the block's end. */
      wrapUpMin: z.number().int().min(1).max(30).optional(),
      /** The wrap-up's ready-to-resume note (deterministic template;
       *  Leroy & Glomb 2018): where you stopped + the very next step. */
      wrapUp: z.string().max(200).optional(),
    })
    .optional(),
  /**
   * Which connected calendar(s) this block came in from. Absent = Pendi's own —
   * the overwhelmingly common case, which is why this is optional rather than a
   * defaulted empty list. See {@link BlockOrigin}.
   *
   * This is the field renderers read, and it is populated: `toPlanBlock` carries
   * it through for a recurring master, and the `add` path carries it off the
   * override patch every imported event arrives on. Both had to be wired by
   * hand, because each builds its result from an enumerated field list rather
   * than a spread — and `tsc` cannot police that, since the field is optional at
   * every hop, so a value set upstream would vanish without a word. Anything
   * added to that chain has to name `origin` explicitly.
   */
  origin: BlockOrigin.optional(),
});
export type PlanBlock = z.infer<typeof PlanBlock>;

/** A point on the predicted energy curve. */
export const EnergyPoint = z.object({
  minutes: z.number().int().min(0).max(1439),
  value: z.number().min(0).max(1),
});
export type EnergyPoint = z.infer<typeof EnergyPoint>;

/** A compact summary of current weather for a day. */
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
});
export type WeatherSummary = z.infer<typeof WeatherSummary>;

/** Where the day's 24 hours go — sleep, obligations, planned personal time, free. */
export const DayBalance = z.object({
  sleepMin: z.number().int().min(0),
  /** Commitments (work/school/class) — the obligated share. */
  obligatedMin: z.number().int().min(0),
  /** Planned personal time: goals, meals, rest, connection. */
  personalMin: z.number().int().min(0),
  /** Waking time left unplanned. */
  freeMin: z.number().int().min(0),
  /** The social share: connection-kind blocks PLUS social-tagged blocks in
   *  other budgets (a funeral, community service, the team dinner). */
  connectionMin: z.number().int().min(0).optional(),
  /** Leisure-character minutes across ALL budgets (a leisure work meetup
   *  counts) — the cross-cutting "is there any play in this day?" lens. */
  leisureMin: z.number().int().min(0).optional(),
  /** Body movement minutes (movement-kind blocks — workouts, walks). */
  movementMin: z.number().int().min(0).optional(),
  /** Project-session minutes — an "of which" slice INSIDE the obligated
   *  share (deadline work is owed time, under the same ceiling), broken out
   *  so the day's time views can show project time as its own block. */
  projectMin: z.number().int().min(0).optional(),
  /** Mental-engagement minutes — focus-character blocks wherever they live
   *  (a workday IS engagement). Purely descriptive: no band, no state —
   *  the per-skill practice envelope lives in `practice` instead. */
  focusMin: z.number().int().min(0).optional(),
  /** Deliberate-practice streams (Ericsson 1993): per-stream minutes for
   *  practice-shaped blocks the user chose (piano drills, CAT prep, deep
   *  work) — NEVER aggregated across streams, because the ~4 h/day practice
   *  envelope is per skill, and never the workday's focus. */
  practice: z
    .array(z.object({ label: z.string(), minutes: z.number().int().min(0) }))
    .optional(),
});
export type DayBalance = z.infer<typeof DayBalance>;

/** A quota with a user/suggested target and a 3-state adherence read —
 *  you-time and social share this shape. */
const TargetBand = z.object({
  plannedMin: z.number().int().min(0),
  targetMin: z.number().int().min(0),
  state: z.enum(["under", "ok", "high"]),
});
/** A soft-band lens: planned against a floor/ceil research band, no hard
 *  target and never an alarm — leisure and movement share this shape. */
const LensBand = z.object({
  plannedMin: z.number().int().min(0),
  floorMin: z.number().int().min(0),
  ceilMin: z.number().int().min(0),
  state: z.enum(["none", "thin", "ok", "high"]),
});

/**
 * How the planned day sits against the user's per-cycle quotas
 * (docs/GOALS.md). States carry tone, not judgment: `under` you-time is a
 * pressure problem (relieve), `high` you-time is never a warning — it only
 * biases suggestions toward active/social/mastery leisure (Sharif 2021).
 */
export const QuotaReport = z.object({
  sleep: z.object({
    plannedMin: z.number().int().min(0),
    targetMin: z.number().int().min(0),
    state: z.enum(["under", "ok"]),
  }),
  /** Solo discretionary time — social is reported separately below. */
  youTime: TargetBand,
  /** Connection time — its own category, never folded into you-time. */
  social: TargetBand,
  /** The user's ceiling when set, the suggested one otherwise. `loaded`
   *  is false on the user's own free days (no obligations scheduled) —
   *  free days are defined by THEIR schedule, never by the calendar. */
  /** The leisure LENS — character minutes across all budgets against a soft
   *  research band. A lens, not a quota: no user target, never an alarm. */
  leisure: LensBand.optional(),
  /** Body-movement lens (WHO 2020: 150–300 moderate min/week ≈ 21–43/day). */
  movement: LensBand.optional(),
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

/** One expanded cycle's balance — the quota-adherence history row. */
/** User-logged reality for one cycle — hours the plan can't see. The
 *  personality modifier decides which one Pendi invites (introverts log
 *  social, extroverts log you-time); both are welcome from anyone. */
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
  /** What the user said actually happened (reality over allotment). */
  actuals: CycleActuals.omit({ date: true }).optional(),
});
export type BalanceDay = z.infer<typeof BalanceDay>;

/** One warm sentence about how a cycle's hours landed (Goals tab donut) —
 *  AI-written when configured, a deterministic state line otherwise. */
export const BalanceReflectionResponse = z.object({
  date: z.iso.date(),
  text: z.string().default(""),
  /** True when the sentence came from (or could come from) the AI seam. */
  aiAvailable: z.boolean(),
});
export type BalanceReflectionResponse = z.infer<
  typeof BalanceReflectionResponse
>;

/**
 * One needs-bar row's data — shared by the engine's single-cycle donut model
 * (`cycleDonutModel`) and the `@pendi/ui` NeedsBars component, so the two can
 * never drift. Value against a soft band (floor→ceil, optional target tick) or
 * against a ceiling (obligations). Never validated on the wire — a plain shape.
 */
export interface CycleNeedRow {
  label: string;
  /** CSS color (var(--kind-…)). */
  color: string;
  /** Minutes the day holds for this need. */
  value: number;
  /** Soft band, in minutes. Omit both for a plain bar. */
  floor?: number;
  ceil?: number;
  /** Optional target tick inside the band. */
  target?: number;
  /** Ceiling mode (obligations): under `ceil` is the good place. */
  ceilingMode?: boolean;
  /** Right-hand reading, e.g. "1½h actually · target 1h". */
  amount: string;
  /** One quiet line under the bar. */
  note?: string | null;
  /** Provenance chip: "yours" | "suggested" | "logged" | "measured" | null. */
  src?: string | null;
  srcTitle?: string;
}

// ── Home dashboards (the customizable widget board) — synced per device ──────
//
// The wire shape for a user's dashboards: structurally the @pendi/widgets store
// state, kept here (the shared package) so the API can validate it and the client
// can transport it. Widget internals are kept loose on the server — it just
// stores and returns the user's board JSON; @pendi/widgets owns the strict shape.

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
