// The day a person declares before Pendi touches it: commitments, slices,
// goals, amenities, breaks, quotas, consent, profile, and their presets.

import {
  type CalendarDate,
  getLocalTimeZone,
  parseDate,
  today,
} from "@internationalized/date";
import { z } from "zod";
import { CycleInfo, GeoLocation } from "./accounts.js";
import { ClockTime, NatureTag, Sex, TaskAppeal, Weekday } from "./core.js";

/** A scheduled obligation — not just "work" (school, class, appointment, shift…). */
export const CommitmentType = z.enum([
  "work",
  "school",
  "class",
  "appointment",
  "other",
]);
export type CommitmentType = z.infer<typeof CommitmentType>;

/**
 * A fixed recurring commitment. **Profile-driven, never assumed** — days and
 * hours are whatever the user sets (no Mon–Fri / 9–5). The day's anchors.
 */
export const Commitment = z.object({
  id: z.string(),
  type: CommitmentType.default("work"),
  label: z.string().min(1).default("Work"),
  days: z.array(Weekday).default([]),
  start: ClockTime.default("09:00"),
  end: ClockTime.default("17:00"),
  location: z.string().optional(),
  /** One-way travel time (min) reserved before & after as a commute buffer. */
  commuteMin: z.number().int().min(0).max(240).default(0),
  /** Nature tags — a commitment is an obligation by definition, but it can
   *  also be social and/or leisure (the weekly team dinner, community
   *  service, a standing volunteer shift). Unset → ["obligation"]. */
  natures: z.array(NatureTag).optional(),
  /** How this commitment sits with them — see {@link TaskAppeal}. */
  appeal: TaskAppeal.optional(),
  /**
   * How many of this commitment's minutes are actually penetrable — the ceiling
   * for everything placed INSIDE it (paired `during` project work, slices, any
   * focused work). See docs/GOALS.md §"The container ceiling".
   *
   * Unset means unknown, not zero: the engine falls back to the whole span.
   * **Zero is legal and means nothing may be placed inside** — SHORT-CIRCUIT on
   * it rather than clamping to it, and never divide by it (`0/0` sorts as NaN
   * and the fill loop stops converging).
   */
  headspaceMin: z.number().int().min(0).max(1440).optional(),
});
export type Commitment = z.infer<typeof Commitment>;

// ── Time slices: the declared split of time you already committed ────────────

/** What a slice is carved out of. A container is time the person has ALREADY
 *  declared — the point of a slice is to name what happens inside it, never to
 *  claim new hours. */
export const TimeSliceContainerKind = z.enum(["commitment", "pursuit"]);
export type TimeSliceContainerKind = z.infer<typeof TimeSliceContainerKind>;

export const TimeSliceContainer = z.object({
  kind: TimeSliceContainerKind,
  id: z.string(),
});
export type TimeSliceContainer = z.infer<typeof TimeSliceContainer>;

/**
 * What the carved-out time is FOR — a union rather than a kind+optional-id
 * pair, so a reference with nothing to refer to is unrepresentable.
 *
 * `open` is purposeful time with no entity behind it: the three hours a
 * founder spends on marketing, or headspace they simply want kept clear. Its
 * label is required because the name IS the target — it is the only thing
 * distinguishing "marketing" from "admin".
 */
export const TimeSliceTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("open"), label: z.string().min(1).max(80) }),
  z.object({ kind: z.literal("project"), id: z.string() }),
  z.object({ kind: z.literal("pursuit"), id: z.string() }),
  z.object({ kind: z.literal("todo"), id: z.string() }),
]);
export type TimeSliceTarget = z.infer<typeof TimeSliceTarget>;

/**
 * A declared split of a container's time — the middle layer of the timeline,
 * between "a nine-hour workday" and "the task I am doing at 11am".
 *
 * NET-ZERO on the calendar by construction: it subdivides time the person
 * already gave, and never invents evening hours. It does NOT replace
 * `Project.commitment`, whose `around` means "same context, ordinary free
 * time" while a slice always means INSIDE (docs/PROJECTS.md §"Commitment
 * projects"). Where both describe the same project on the same container the
 * slice wins on minutes, under `Commitment.headspaceMin` as the shared ceiling.
 */
export const TimeSlice = z.object({
  id: z.string(),
  /** Persisted rows must ALSO carry a top-level `containerId` mirroring
   *  `container.id`, and a `user`. The composite index must be named
   *  `<table>_user_<col>`: SurrealDB's planner picks candidates by NAME ORDER,
   *  so one sorting before the single-column `<table>_user` is silently never
   *  chosen and every read becomes a full scan of the user's table. */
  container: TimeSliceContainer,
  target: TimeSliceTarget,
  /** Renames the target in the timeline. Applies to REFERENCE targets only;
   *  an `open` slice carries its name on the target and this field is ignored
   *  for it rather than competing with it. */
  label: z.string().max(80).optional(),
  /** Minutes of the container's time this slice takes, per day it runs. On a
   *  project target this and `Project.dailyBudgetMin` are the same number from
   *  two directions — alternatives, never summed (docs/GOALS.md §"The
   *  container ceiling"). */
  minutesPerDay: z.number().int().min(5).max(1440),
  /** Narrows the container's own days — never widens them. Unset = every day
   *  the container runs; an empty array would say the same thing far less
   *  clearly, so it is rejected. */
  days: z.array(Weekday).min(1).optional(),
  /** Whose time this is, and what character it has. Defaults from the container
   *  and stays user-overridable. Load-bearing: an `open` slice has no target
   *  entity to inherit a register from, and guessing one from its label is the
   *  move docs/WELLBEING_EVIDENCE.md §3 forbids. */
  natures: z.array(NatureTag).optional(),
  /** Manual ordering within the container (drag). */
  sortOrder: z.number().int().min(0).optional(),
  archived: z.boolean().default(false),
  createdAt: z.iso.datetime(),
});
export type TimeSlice = z.infer<typeof TimeSlice>;

/** The create contract for a slice — the one shape the manual form and its LLM
 *  tool both speak, derived here so the two paths cannot drift (AI.md). */
export const CreateTimeSliceRequest = TimeSlice.omit({
  id: true,
  createdAt: true,
  archived: true,
});
export type CreateTimeSliceRequest = z.infer<typeof CreateTimeSliceRequest>;

/** Every field optional; `container` deliberately included so a slice can be
 *  moved between containers without being recreated (and losing its id). */
export const UpdateTimeSliceRequest = CreateTimeSliceRequest.partial().extend({
  archived: z.boolean().optional(),
  /** Nullable for the same reason as `UpdateProjectCadenceRequest`'s window
   *  (see projects.ts): unset means "every day the container runs", and a merge
   *  cannot reach that state from a narrowed one without an explicit erase. */
  days: z.array(Weekday).min(1).nullable().optional(),
});
export type UpdateTimeSliceRequest = z.infer<typeof UpdateTimeSliceRequest>;

/** Friendly goal category — fixes the icon, energy demand, and default time window
 *  (the placement science lives in @pendi/engine goal-config; docs/ENERGY_MODEL §6). */
export const GoalCategory = z.enum([
  "exercise",
  "practice",
  "create",
  "play",
  "read",
  "social",
  "relax",
  "chores",
  "other",
]);
export type GoalCategory = z.infer<typeof GoalCategory>;

/** Preferred time of day for a goal (quartiles of the waking day; anytime = flexible). */
export const TimeWindow = z.enum([
  "morning",
  "midday",
  "afternoon",
  "evening",
  "anytime",
]);
export type TimeWindow = z.infer<typeof TimeWindow>;

/**
 * A recurring personal goal/practice (game, piano, cardio, art…). **Uncapped.**
 * `category` drives placement defaults; `preferredWindow` overrides when it goes;
 * `cadencePerWeek`/`byDays` say how often; `durationMin` how long.
 */
export const Goal = z.object({
  label: z.string().min(1),
  category: GoalCategory.default("other"),
  cadencePerWeek: z.number().int().min(1).max(7).default(3),
  byDays: z.array(Weekday).optional(),
  durationMin: z.number().int().min(5).max(480).default(45),
  preferredWindow: TimeWindow.default("anytime"),
  /** One-way travel time (min) reserved before & after (e.g. gym, studio). */
  commuteMin: z.number().int().min(0).max(240).default(0),
  /** Nature tags — the user's reading of this practice, never assumed. Unset →
   *  a mechanical default from the category, shown in the form. */
  natures: z.array(NatureTag).optional(),
  /** How this practice sits with them — see {@link TaskAppeal}. */
  appeal: TaskAppeal.optional(),
});
export type Goal = z.infer<typeof Goal>;

/** What family of resource an amenity is — drives the icon + suggestion tabs. */
export const AmenityCategory = z.enum([
  "home",
  "fitness",
  "outdoor",
  "tech",
  "game",
  "other",
]);
export type AmenityCategory = z.infer<typeof AmenityCategory>;

/** What a leisure session through this amenity/pursuit gives back — the four
 *  validated recovery experiences (Sonnentag & Fritz 2007). The experience
 *  recovers you, not the activity. See docs/GOALS.md. */
export const RecoveryAffordance = z.enum([
  "detachment",
  "relaxation",
  "mastery",
  "control",
]);
export type RecoveryAffordance = z.infer<typeof RecoveryAffordance>;

/**
 * Something the user has access to (kitchen, gym, Quest 3, Beat Saber…).
 * `tags` are free-form capability markers ("indoor", "cardio", "vr"…) the
 * engine and AI use for substitutions — a rainy day swaps an outdoor run for an
 * amenity tagged `indoor`+`cardio`.
 */
export const Amenity = z.object({
  label: z.string().min(1),
  category: AmenityCategory.default("other"),
  tags: z.array(z.string()).default([]),
  /** Cover/box art for media-enriched entries (games via IGDB). */
  imageUrl: z.string().optional(),
  /** Recovery experiences a session here affords (docs/GOALS.md). */
  affordances: z.array(RecoveryAffordance).optional(),
  /** Open-ended: a repeatable need-satisfaction setup, so it never gets
   *  completion semantics (the game test, docs/GOALS.md). */
  openEnded: z.boolean().optional(),
});
export type Amenity = z.infer<typeof Amenity>;

/** Optional HH:MM that treats a cleared time input ("") as unset. */
const OptionalClockTime = z.preprocess(
  (v) => (v === "" ? undefined : v),
  ClockTime.optional(),
);

/** What a break IS — the only thing that changes how the engine treats it
 *  (`meal` carries the circadian food rules, `drink` can carry caffeine,
 *  `pause` is every other reason to step away). Anything not a meal is placed
 *  and protected the same way. See docs/WELLBEING_EVIDENCE.md §9.2. */
export const BreakKind = z.enum(["meal", "drink", "pause"]);
export type BreakKind = z.infer<typeof BreakKind>;

/** Where in the day an un-timed break belongs; the engine places it there. */
export const BreakAnchor = z.enum(["morning", "midday", "evening"]);
export type BreakAnchor = z.infer<typeof BreakAnchor>;

/** One recurring break in the day. The seeded meals hold no privileged position
 *  in the shape, so an 11am coffee is the same kind of thing and adding one
 *  costs no schema change (docs/WELLBEING_EVIDENCE.md §9.2). */
export const DayBreak = z.object({
  /** Stable across renames — the plan block's uid is `break-<id>`. */
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(40),
  kind: BreakKind.default("pause"),
  /** Pinned start. Blank = the engine places it from `anchor` and the day. */
  at: OptionalClockTime,
  /** Where it lands when `at` is blank. */
  anchor: BreakAnchor.default("midday"),
  durationMin: z.number().int().min(5).max(180).optional(),
  /** Caffeine in it, mg — a flat white is ~130, a mug of tea ~47. Feeds the
   *  energy curve and the "this lands too close to bed" note. `drink` only. */
  caffeineMg: z.number().int().min(0).max(600).optional(),
  /** Kept, not deleted: a skipped break stays configured and stays off the
   *  calendar, so turning it back on doesn't mean setting it up again. */
  skip: z.boolean().optional(),
});
export type DayBreak = z.infer<typeof DayBreak>;

/**
 * Daily essentials Pendi anchors the day around: the breaks in it. Blank
 * `breaks` means "not set up yet" and the engine seeds the three meals, so an
 * account that never opens this screen behaves exactly as it always did.
 */
export const Essentials = z.object({
  breaks: z.array(DayBreak).max(12).optional(),
  // ── Superseded by `breaks`, kept so old rows survive the read ────────────
  // The pre-`breaks` meal anchors. Zod strips unknown keys, so dropping them
  // would destroy a stored profile the first time it was parsed, before
  // anything could migrate it. `essentialsToBreaks` folds them in on read;
  // nothing writes them any more.
  /** @deprecated read-only migration source — use `breaks`. */
  breakfast: OptionalClockTime,
  /** @deprecated read-only migration source — use `breaks`. */
  lunch: OptionalClockTime,
  /** @deprecated read-only migration source — use `breaks`. */
  dinner: OptionalClockTime,
  /** @deprecated read-only migration source — use `breaks`. */
  skipBreakfast: z.boolean().optional(),
  /** @deprecated read-only migration source — use `breaks`. */
  skipLunch: z.boolean().optional(),
  /** @deprecated read-only migration source — use `breaks`. */
  skipDinner: z.boolean().optional(),
});
export type Essentials = z.infer<typeof Essentials>;

/** The three meals the day is seeded with, in day order. Presets, not law:
 *  every field is editable and any of them can be removed outright. */
export const DEFAULT_BREAKS: DayBreak[] = [
  { id: "breakfast", label: "Breakfast", kind: "meal", anchor: "morning" },
  { id: "lunch", label: "Lunch", kind: "meal", anchor: "midday" },
  { id: "dinner", label: "Dinner", kind: "meal", anchor: "evening" },
];

/** How long each kind of break runs when nobody has said otherwise. */
export const DEFAULT_BREAK_MIN: Record<BreakKind, number> = {
  meal: 45,
  drink: 15,
  pause: 10,
};

/** Breakfast is the short one — it predates the per-kind defaults. */
const LEGACY_MEAL_MIN: Record<string, number> = {
  breakfast: 30,
  lunch: 45,
  dinner: 45,
};

/**
 * The one place a stored `Essentials` becomes a break list, so every reader
 * agrees. Already migrated → returned as-is; otherwise the legacy meal anchors
 * are folded in with their times and skips. Pure and idempotent — safe to call
 * on every read, which is how it is used.
 */
export function essentialsToBreaks(essentials?: Essentials): DayBreak[] {
  if (essentials?.breaks) return essentials.breaks;
  const e = essentials ?? {};
  const legacy: Record<string, { at?: string; skip?: boolean }> = {
    breakfast: { at: e.breakfast, skip: e.skipBreakfast },
    lunch: { at: e.lunch, skip: e.skipLunch },
    dinner: { at: e.dinner, skip: e.skipDinner },
  };
  return DEFAULT_BREAKS.map((b) => ({
    ...b,
    durationMin: LEGACY_MEAL_MIN[b.id],
    ...(legacy[b.id].at ? { at: legacy[b.id].at } : {}),
    ...(legacy[b.id].skip ? { skip: true } : {}),
  }));
}

/** A break's length, falling back to its kind's default. */
export const breakDurationMin = (b: DayBreak): number =>
  b.durationMin ?? DEFAULT_BREAK_MIN[b.kind];

/**
 * Time quotas the user tends from the Goals tab — all **per wake→sleep cycle**
 * (the engine's native unit; calendar dates are viewports), so they stay
 * meaningful on night-shift rhythms. Every amount is optional and blanks fall
 * back to research defaults. See docs/GOALS.md §"Quotas".
 */
export const ProfileQuotas = z.object({
  /** Target sleep per cycle, minutes. Default: age-banded sleep need. */
  sleepMin: z.number().int().min(360).max(720).optional(),
  /** Target solo "you time" per cycle, minutes (social is its own thing). */
  youTimeMin: z.number().int().min(60).max(480).optional(),
  /** Target social/connection time per cycle, minutes. 0 is a valid choice. */
  socialMin: z.number().int().min(0).max(480).optional(),
  /** Soft ceiling on obligated time per cycle, minutes — a note, never a veto. */
  obligatedMaxMin: z.number().int().min(0).max(960).optional(),
  /** Fresh-start landmark anchoring the weekly quota review (Dai 2014). */
  weekAnchor: Weekday.default("MO"),
});
export type ProfileQuotas = z.infer<typeof ProfileQuotas>;

/** Where the social battery drains: people time (introvert) or alone time
 *  (extrovert). A modifier, never a box — it changes no target, only which
 *  hours Pendi invites the user to log (docs/GOALS.md §"The social-battery
 *  modifier"). */
export const Personality = z.enum(["introvert", "extrovert"]);
export type Personality = z.infer<typeof Personality>;

/** A generically framed peak-focus window ("my mornings", "after coffee") — NOT
 *  medical, never assumes a substance. Feeds a bounded boost-then-taper kernel
 *  on the energy curve (docs/ATTENTION_STYLE.md §6). */
export const FocusWindow = z.object({
  start: ClockTime,
  durationMin: z.number().int().min(30).max(600),
});
export type FocusWindow = z.infer<typeof FocusWindow>;

/**
 * Attention style — how someone tends to work: functional, self-described dials
 * acting as engine *modifiers*, opt-in, never a diagnosis, never named back to
 * the user. Every field optional and **absent = exactly today's behavior**.
 * Dials may change placement and what counts as restorative; they never add a
 * target to miss, a streak, or a red state. Section refs below are
 * docs/ATTENTION_STYLE.md.
 */
export const FocusStyle = z.object({
  /** Task initiation cost. `hard` turns on activation scaffolding (tiny first
   *  step + if-then plan) and anchors hard-to-start work after engaging
   *  blocks — §1. */
  activation: z.enum(["easy", "hard"]).optional(),
  /** `sticky` adds transition buffers after high-interest blocks and protects
   *  downstream anchors from overrun; cues stay soft, never alarms — §2. */
  disengagement: z.enum(["easy", "sticky"]).optional(),
  /** What restores. `engaged` lets mastery/control activity count toward
   *  restorative you-time at a discount, not only quiet minutes — §3. */
  recharge: z.enum(["quiet", "engaged"]).optional(),
  /** Day shape: `shorter-varied` = more, shorter, interleaved events;
   *  `fewer-longer` = fewer consolidated immersive blocks — §4. */
  loadShape: z.enum(["fewer-longer", "shorter-varied"]).optional(),
  /** `optimistic` widens buffers and effort spreads more than it shifts point
   *  estimates — §5. */
  timeSense: z.enum(["reliable", "optimistic"]).optional(),
  /** Optional peak-focus window — see {@link FocusWindow}. Unset = no change. */
  focusWindow: FocusWindow.optional(),
});
export type FocusStyle = z.infer<typeof FocusStyle>;

/**
 * Versions of the legal documents the user accepted at signup. Bump when the
 * Privacy Policy or Terms change materially so a fresh acceptance is recorded.
 */
export const PRIVACY_VERSION = "2026-06-19";
export const TERMS_VERSION = "2026-06-19";

/** Minimum account age (COPPA "child" line). */
export const MIN_AGE = 13;
/** Age at which adult-only features (e.g. the RSS reader's external content)
 *  unlock. Used to keep unfiltered external content away from minors. */
export const ADULT_AGE = 18;
/** Upper sanity bound for a stated age / derived age from a date of birth. */
export const MAX_AGE = 120;

/**
 * Whole-years age from an ISO `YYYY-MM-DD` date of birth, computed against the
 * current local date. Uses @internationalized/date — never raw `Date` math, per
 * DESIGN.md — so it stays correct across DST/timezones and at the birthday edge.
 */
export function computeAge(dob: string, on?: CalendarDate): number {
  const t = on ?? today(getLocalTimeZone());
  const b = parseDate(dob);
  let age = t.year - b.year;
  if (t.month < b.month || (t.month === b.month && t.day < b.day)) age -= 1;
  return age;
}

/**
 * The profile's age. Derived from `dob` when present (so it's always current —
 * a user who crosses 18 passes the adult gate on their actual birthday), else
 * the legacy stored `age` (back-compat for profiles created before DOB).
 */
export function profileAge(p: { dob?: string; age: number }): number {
  return p.dob ? computeAge(p.dob) : p.age;
}

/** Exact phrase an OAuth-only (passwordless) user must type to confirm account
 *  deletion — the typed-confirmation stand-in for the password check. Shared so
 *  the client prompt and the server validation can never drift. Compared
 *  case-insensitively after trimming. */
export const DELETE_ACCOUNT_PHRASE = "delete my account";

/** Record of the user's signup-time consent — proof of acceptance for GDPR. */
export const Consent = z.object({
  acceptedAt: z.iso.datetime(),
  privacyVersion: z.string(),
  termsVersion: z.string(),
});
export type Consent = z.infer<typeof Consent>;

/** Where an understanding note sits — the dimensions of a person Pendi watches. */
export const UnderstandingCategory = z.enum([
  "rhythm", // sleep/wake, when they run hot or flat
  "energy", // what drains, what restores
  "focus", // how they concentrate / disengage
  "social", // people-time vs alone-time leanings
  "preferences", // tastes, likes / dislikes
  "context", // life situation, work, relationships, constraints
]);
export type UnderstandingCategory = z.infer<typeof UnderstandingCategory>;

/** One discrete observation Pendi has authored about the user, in Pendi's own
 *  words. Never a clinical label — the behaviour, not a diagnosis. */
export const UnderstandingNote = z.object({
  id: z.string(), // short, for targeted edit / removal
  text: z.string().min(1).max(200),
  category: UnderstandingCategory.optional(),
  at: z.iso.datetime(), // when Pendi recorded it
});
export type UnderstandingNote = z.infer<typeof UnderstandingNote>;

/** Pendi's OWN evolving read of the user — the mirror of the user's `bio`, but
 *  authored by the assistant from conversation (via update_understanding) rather
 *  than by the user. Always visible and fully editable/deletable in the app; the
 *  one mutation exempt from the chat confirm gate (it changes no plan and no
 *  canonical field). Optional → round-trips with no migration. */
export const Understanding = z.object({
  summary: z.string().max(1200).optional(), // a few sentences of synthesis
  notes: z.array(UnderstandingNote).max(40).default([]),
  updatedAt: z.iso.datetime().optional(),
});
export type Understanding = z.infer<typeof Understanding>;

/** Everything captured at onboarding. Lives server-side (web) or locally (native). */
export const OnboardingProfile = z.object({
  name: z.string().min(1),
  /** Date of birth (`YYYY-MM-DD`) — the source of truth for the user's age.
   *  Optional so legacy profiles (which carry only `age`) still parse; new
   *  signups always set it. When present, `age` is derived from it at the data
   *  boundary (see `profileAge` / ProfileRepository.get). */
  dob: z.iso
    .date()
    .refine(
      (d) => {
        const a = computeAge(d);
        return a >= MIN_AGE && a <= MAX_AGE;
      },
      {
        message: `Enter a date of birth for an age between ${MIN_AGE} and ${MAX_AGE}.`,
      },
    )
    .optional(),
  /** 13+ floor: COPPA's "child" line — Pendi does not knowingly serve
   *  under-13s, so it avoids verifiable parental consent. Enforced server-side
   *  by this schema. A DERIVED MIRROR of `dob` when that is set (kept fresh at
   *  the data boundary); the stored value is the pre-DOB fallback. */
  age: z.number().int().min(MIN_AGE).max(MAX_AGE),
  sex: Sex,
  wake: ClockTime,
  sleep: ClockTime,
  /** Accepts legacy plain strings; normalized to tagged `Amenity` objects. */
  amenities: z
    .array(
      z
        .union([z.string().min(1), Amenity])
        .transform(
          (a): Amenity =>
            typeof a === "string"
              ? { label: a, category: "other", tags: [] }
              : a,
        ),
    )
    .default([]),
  /** Fixed scheduled obligations (work, school, class…) — profile-driven. */
  commitments: z.array(Commitment).default([]),
  /** Recurring goals/practices the user wants; uncapped. */
  goals: z.array(Goal).default([]),
  location: GeoLocation,
  cycle: CycleInfo.optional(),
  /** The day's breaks (meals, coffees, anything else); blanks are auto-placed. */
  essentials: Essentials.default({}),
  /** Per-cycle time quotas (sleep / you-time / obligations) — Goals tab. */
  quotas: ProfileQuotas.optional(),
  /** A line about life right now ("final-year student", "retired, two
   *  grandkids", "running my own studio") — context the AI reads so its
   *  reflections fit the person's actual situation. Never judged. */
  bio: z.string().max(500).optional(),
  /** Social battery: which hours cost energy and deserve the explicit log —
   *  introverts log social time (their deliberate spend), extroverts log
   *  you-time (theirs). Unset = in between / unsaid; nothing is asked. */
  personality: Personality.optional(),
  /** Attention style — optional dials that tune placement, day shape, and
   *  what counts as restorative (docs/ATTENTION_STYLE.md). Absent = exactly
   *  today's behavior; never a diagnosis, never named back to the user. */
  focusStyle: FocusStyle.optional(),
  /** Signup-time acceptance of Privacy Policy + Terms (16+ self-attestation).
   *  Optional so pre-existing profiles validate; new signups always set it. */
  consent: Consent.optional(),
  /** How the Pendi chat should treat the user's requests. `autoConfirm` flips
   *  the default from "preview every change and wait for a yes" to "act
   *  directly"; absent/false = always confirm. Destructive removals still
   *  confirm regardless. Surfaced to the model via the chat context block. */
  assist: z.object({ autoConfirm: z.boolean().optional() }).optional(),
  /** Pendi's own read of the user — NOT the user's `bio`. Surfaced to the model
   *  each turn so it doesn't re-ask what it knows. See {@link Understanding}. */
  understanding: Understanding.optional(),
  /** Did the user FINISH the onboarding wizard? The row can exist before the
   *  wizard is done (the chat-fill accelerator saves it early), so mere
   *  existence must NOT count as onboarded. The app gate treats `false` — and
   *  only false — as "still onboarding"; legacy profiles are undefined and
   *  grandfathered as complete. */
  onboardingComplete: z.boolean().optional(),
});
export type OnboardingProfile = z.infer<typeof OnboardingProfile>;

// ── Suggestions (curated presets + optional AI "more ideas") ─────────────────

export const SuggestKind = z.enum(["goals", "amenities", "feeds"]);
export type SuggestKind = z.infer<typeof SuggestKind>;

export const GoalSuggestion = z.object({
  label: z.string().min(1),
  category: GoalCategory.default("other"),
  durationMin: z.number().int().min(5).max(480).default(45),
  cadencePerWeek: z.number().int().min(1).max(7).default(3),
  preferredWindow: TimeWindow.default("anytime"),
  blurb: z.string().default(""),
});
export type GoalSuggestion = z.infer<typeof GoalSuggestion>;

export const AmenitySuggestion = z.object({
  label: z.string().min(1),
  category: AmenityCategory.default("other"),
  tags: z.array(z.string()).default([]),
  blurb: z.string().default(""),
});
export type AmenitySuggestion = z.infer<typeof AmenitySuggestion>;

export const FeedSuggestion = z.object({
  title: z.string().min(1),
  url: z.string().min(1),
  blurb: z.string().default(""),
});
export type FeedSuggestion = z.infer<typeof FeedSuggestion>;

/** Response of POST /suggest — AI-personalized additions to the curated presets. */
export const SuggestResponse = z.object({
  aiAvailable: z.boolean(),
  goals: z.array(GoalSuggestion).default([]),
  amenities: z.array(AmenitySuggestion).default([]),
  feeds: z.array(FeedSuggestion).default([]),
});
export type SuggestResponse = z.infer<typeof SuggestResponse>;

/** POST /motivation — ask the AI layer for ONE warm line, sized to the caller.
 *  `maxWords` lets a small widget request a shorter line; `seed` varies it (taps).
 *  An optional accelerator: with no key the response carries `text: null` and the
 *  caller falls back to its built-in warm lines. */
export const GenerateMotivationRequest = z.object({
  maxWords: z.number().int().min(3).max(40).optional(),
  seed: z.number().int().optional(),
});
export type GenerateMotivationRequest = z.infer<
  typeof GenerateMotivationRequest
>;

export const GenerateMotivationResponse = z.object({
  text: z.string().nullable(),
  aiAvailable: z.boolean(),
});
export type GenerateMotivationResponse = z.infer<
  typeof GenerateMotivationResponse
>;

/** Response of POST /amenities/enrich — capability tags for a free-text entry. */
export const EnrichAmenityResponse = z.object({
  category: AmenityCategory,
  tags: z.array(z.string()),
  /** False when only the keyword heuristic ran (no key, or the user is not AI-
   *  entitled / over budget) — the client keeps the deterministic tags and hides
   *  the AI affordance rather than erroring. */
  aiAvailable: z.boolean().optional(),
});
export type EnrichAmenityResponse = z.infer<typeof EnrichAmenityResponse>;
