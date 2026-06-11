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

/** Kinds of time — all visually equal in legitimacy (holistic, not work-first). */
export const TimeKind = z.enum([
  "work",
  "rest",
  "movement",
  "meal",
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
  "meal",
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

// ── Accounts & auth (web is account-required) ─────────────────────────────────

/** A public user account (never includes the password hash). */
export const User = z.object({
  id: z.string(),
  email: z.email(),
  name: z.string().min(1),
});
export type User = z.infer<typeof User>;

/** Login credentials. */
export const Credentials = z.object({
  email: z.email(),
  password: z.string().min(8, "At least 8 characters"),
});
export type Credentials = z.infer<typeof Credentials>;

/** Sign-up request (account step of onboarding). */
export const SignupRequest = z.object({
  name: z.string().min(1),
  email: z.email(),
  password: z.string().min(8, "At least 8 characters"),
});
export type SignupRequest = z.infer<typeof SignupRequest>;

/** Response from signup/login: a bearer token + the user. */
export const AuthResponse = z.object({
  token: z.string(),
  user: User,
});
export type AuthResponse = z.infer<typeof AuthResponse>;

/** "Forgot password" form: which account to email a reset link to. */
export const ForgotPasswordRequest = z.object({
  email: z.email(),
});
export type ForgotPasswordRequest = z.infer<typeof ForgotPasswordRequest>;

/** "Reset password" form: the new password (token comes from the email link). */
export const ResetPasswordForm = z.object({
  password: z.string().min(8, "At least 8 characters"),
});
export type ResetPasswordForm = z.infer<typeof ResetPasswordForm>;

// ── Onboarding profile ────────────────────────────────────────────────────────

/** Opt-in menstrual-cycle info; modulates predicted energy (docs/ENERGY_MODEL.md §2). */
export const CycleInfo = z.object({
  enabled: z.boolean().default(false),
  lastPeriodStart: z.iso.date().optional(),
  avgCycleLength: z.number().int().min(20).max(40).default(28),
});
export type CycleInfo = z.infer<typeof CycleInfo>;

/** A general geographic location; lat/lon/timezone are resolved from `label`. */
export const GeoLocation = z.object({
  label: z.string().min(1),
  lat: z.number().optional(),
  lon: z.number().optional(),
  timezone: z.string().optional(),
});
export type GeoLocation = z.infer<typeof GeoLocation>;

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
});
export type Commitment = z.infer<typeof Commitment>;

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

/**
 * Something the user has access to (kitchen, gym, Quest 3, Beat Saber…).
 * `tags` are free-form capability markers ("indoor", "cardio", "vr"…) the
 * engine and AI use for substitutions — e.g. a rainy day swaps an outdoor run
 * for an amenity tagged `indoor`+`cardio`. `imageUrl` is cover/box art for
 * media-enriched entries (games via IGDB).
 */
export const Amenity = z.object({
  label: z.string().min(1),
  category: AmenityCategory.default("other"),
  tags: z.array(z.string()).default([]),
  imageUrl: z.string().optional(),
});
export type Amenity = z.infer<typeof Amenity>;

/** Optional HH:MM that treats a cleared time input ("") as unset. */
const OptionalClockTime = z.preprocess(
  (v) => (v === "" ? undefined : v),
  ClockTime.optional(),
);

/**
 * Daily essentials Pendi anchors the day around. Each is a start time;
 * leave blank and the engine places it from your wake/sleep rhythm.
 */
export const Essentials = z.object({
  breakfast: OptionalClockTime,
  lunch: OptionalClockTime,
  dinner: OptionalClockTime,
  /** Some people don't eat all three — a skipped meal is never scheduled. */
  skipBreakfast: z.boolean().optional(),
  skipLunch: z.boolean().optional(),
  skipDinner: z.boolean().optional(),
});
export type Essentials = z.infer<typeof Essentials>;

/** Everything captured at onboarding. Lives server-side (web) or locally (native). */
export const OnboardingProfile = z.object({
  name: z.string().min(1),
  age: z.number().int().min(13).max(120),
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
  /** Meal-time anchors (breakfast/lunch/dinner); blanks are auto-placed. */
  essentials: Essentials.default({}),
});
export type OnboardingProfile = z.infer<typeof OnboardingProfile>;

// ── Plans, blocks, energy ────────────────────────────────────────────────────

/** A single planned block within a day. */
export const PlanBlock = z.object({
  id: z.string(),
  /** The originating schedule/override block uid — the CRUD target. */
  uid: z.string().default(""),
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
  /** Meaningfulness ∈ [0,1], scales the success/failure offset. */
  value: z.number().min(0).max(1).default(0.5),
  /** User feedback on how it went; drives adaptive re-prediction. */
  outcome: z.enum(["success", "fail"]).optional(),
  notes: z.string().optional(),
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
});
export type DayBalance = z.infer<typeof DayBalance>;

// ── Media releases (episodes/chapters/patches the user tracks) ───────────────

export const MediaKind = z.enum([
  "anime",
  "manga",
  "movie",
  "tv",
  "game",
  "book",
  "webtoon",
  "fiction",
]);
export type MediaKind = z.infer<typeof MediaKind>;

/** An upcoming/just-out release for tracked media — drives watch-time placement. */
export const MediaRelease = z.object({
  provider: z.string(),
  externalId: z.string(),
  kind: MediaKind,
  title: z.string(),
  /** "Ep 5", "Ch 112", "Season finale", "Patch 7.2"… */
  label: z.string(),
  releaseAt: z.iso.datetime(),
  url: z.string().optional(),
  imageUrl: z.string().optional(),
});
export type MediaRelease = z.infer<typeof MediaRelease>;

/** A generated day: greeting, weather, the predicted energy curve, and blocks. */
export const GeneratedDayPlan = z.object({
  date: z.iso.date(),
  intro: z.string(),
  weather: WeatherSummary.optional(),
  /** Ideal number of distinct activity events for this day (docs/ENERGY_MODEL.md §5). */
  targetEvents: z.number().int().min(1).default(7),
  energyCurve: z.array(EnergyPoint).default([]),
  blocks: z.array(PlanBlock).default([]),
  /** How the 24h split across sleep / obligations / planned personal / free. */
  balance: DayBalance.optional(),
  /** Human-readable notes from per-day conflict resolution ("wind-down moved…"). */
  conflictNotes: z.array(z.string()).default([]),
});
export type GeneratedDayPlan = z.infer<typeof GeneratedDayPlan>;

// ── Recurring schedule + per-day overrides (the iCalendar master/override model) ─

/**
 * A recurring block in a schedule — the master component. `rrule` (an iCalendar
 * RRULE string, e.g. `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR`) says which days it
 * recurs; `startLocal`+`durationMin` place it. docs/SCHEDULING.md.
 */
export const RecurringBlock = z.object({
  uid: z.string(),
  title: z.string().min(1),
  kind: TimeKind.default("personal"),
  activityType: ActivityType.default("other"),
  rrule: z.string(),
  startLocal: ClockTime,
  durationMin: z.number().int().min(5).max(1440),
  /** The goal label this block fulfills, if any. */
  goal: z.string().optional(),
  /** Goal category, if this block is a goal — drives the timeline icon. */
  category: GoalCategory.optional(),
  energyRequirement: z.number().min(0).max(1).default(0.3),
  value: z.number().min(0).max(1).default(0.5),
  recommendation: z.string().default(""),
});
export type RecurringBlock = z.infer<typeof RecurringBlock>;

/**
 * A schedule version. Append-only and time-versioned: past schedules are
 * immutable. A day resolves to the highest-`priority` version whose
 * [validFrom, validUntil] covers it (base = priority 0, open-ended; a temporary
 * change is a higher-priority bounded version that reverts afterward).
 */
export const ScheduleVersion = z.object({
  id: z.string(),
  priority: z.number().int().default(0),
  validFrom: z.iso.date(),
  validUntil: z.iso.date().nullable().default(null),
  blocks: z.array(RecurringBlock).default([]),
  source: z.enum(["profile", "user", "llm"]).default("profile"),
  createdAt: z.iso.datetime(),
});
export type ScheduleVersion = z.infer<typeof ScheduleVersion>;

/** The fields a per-day override may change on a block (for `modify`/`add`). */
export const OverridePatch = z
  .object({
    title: z.string(),
    startLocal: ClockTime,
    durationMin: z.number().int().min(5).max(1440),
    kind: TimeKind,
    activityType: ActivityType,
    recommendation: z.string(),
    goal: z.string(),
    category: GoalCategory,
    energy: EnergyLevel,
    outcome: z.enum(["success", "fail"]),
  })
  .partial();
export type OverridePatch = z.infer<typeof OverridePatch>;

/**
 * A standalone per-day adjustment over the resolved schedule — does NOT create a
 * schedule version. `exclude` → EXDATE (skip), `modify` → RECURRENCE-ID override,
 * `add` → a one-off event that day. Written by the user or the LLM anomaly layer.
 */
export const DayOverride = z.object({
  id: z.string(),
  date: z.iso.date(),
  uid: z.string(),
  op: z.enum(["modify", "exclude", "add"]),
  patch: OverridePatch.optional(),
  source: z.enum(["user", "llm"]).default("user"),
  createdAt: z.iso.datetime(),
});
export type DayOverride = z.infer<typeof DayOverride>;

/** Input to append a schedule version (server assigns id + createdAt). */
export const ScheduleUpdateRequest = z.object({
  blocks: z.array(RecurringBlock).default([]),
  validFrom: z.iso.date().optional(),
  validUntil: z.iso.date().nullable().optional(),
  priority: z.number().int().optional(),
  source: z.enum(["profile", "user", "llm"]).default("user"),
});
export type ScheduleUpdateRequest = z.infer<typeof ScheduleUpdateRequest>;

/** Input to save a per-day override (server assigns id + createdAt). */
export const SaveOverrideRequest = z.object({
  date: z.iso.date(),
  uid: z.string(),
  op: z.enum(["modify", "exclude", "add"]),
  patch: OverridePatch.optional(),
});
export type SaveOverrideRequest = z.infer<typeof SaveOverrideRequest>;

/** Request body for generating/resolving a single day. */
export const GenerateDayPlanRequest = z.object({
  profile: OnboardingProfile,
  date: z.iso.date(),
  /** Force a fresh AI copy-rewrite instead of serving the cached one. */
  refresh: z.boolean().default(false),
  /** false → deterministic plan only (fast, zero AI credits) — used by the
   *  web after manual edits; the AI polish happens on explicit re-tune. */
  refine: z.boolean().default(true),
});
export type GenerateDayPlanRequest = z.infer<typeof GenerateDayPlanRequest>;

/** Ask whether a manual edit warrants an AI re-tune of the day. */
export const AssessPlanRequest = z.object({
  date: z.iso.date(),
  /** Human summary of what changed ("Moved \"Reading\" to 14:00"). */
  change: z.string().min(1).max(300),
});
export type AssessPlanRequest = z.infer<typeof AssessPlanRequest>;

export const AssessPlanResponse = z.object({
  recommend: z.boolean(),
  /** One short line shown in the prompt-toast. */
  reason: z.string().default(""),
  aiAvailable: z.boolean(),
});
export type AssessPlanResponse = z.infer<typeof AssessPlanResponse>;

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

/** Response of POST /amenities/enrich — capability tags for a free-text entry. */
export const EnrichAmenityResponse = z.object({
  category: AmenityCategory,
  tags: z.array(z.string()),
});
export type EnrichAmenityResponse = z.infer<typeof EnrichAmenityResponse>;

// ── Media search (IGDB / AniList / TMDB / Open Library …) ────────────────────

/** One normalized media search hit, regardless of provider. */
/** Providers sometimes answer with explicit nulls — treat them as absent. */
const nullish = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === null ? undefined : v), schema.optional());

export const MediaSearchResult = z.object({
  provider: z.string(),
  externalId: z.string(),
  kind: MediaKind,
  title: z.string(),
  imageUrl: nullish(z.string()),
  year: nullish(z.number().int()),
  url: nullish(z.string()),
  /** Secondary line — genres, author, studio… */
  subtitle: nullish(z.string()),
  meta: z
    .object({
      hltbMainHours: nullish(z.number()),
      episodes: nullish(z.number().int()),
      runtimeMin: nullish(z.number().int()),
    })
    .optional(),
});
export type MediaSearchResult = z.infer<typeof MediaSearchResult>;

export const MediaSearchResponse = z.object({
  results: z.array(MediaSearchResult).default([]),
  /** Which providers actually answered (missing keys → provider absent). */
  providers: z.array(z.string()).default([]),
});
export type MediaSearchResponse = z.infer<typeof MediaSearchResponse>;

/** A media item the user tracks for releases (episodes/chapters/patches). */
export const TrackedMedia = z.object({
  id: z.string(),
  kind: MediaKind,
  provider: z.string(),
  externalId: z.string(),
  title: z.string(),
  imageUrl: z.string().optional(),
  url: z.string().optional(),
  /** Provider metadata captured at track time (episode counts, runtime…). */
  meta: z
    .object({
      hltbMainHours: nullish(z.number()),
      episodes: nullish(z.number().int()),
      runtimeMin: nullish(z.number().int()),
    })
    .optional(),
  /** Episode/chapter numbers the user has marked watched/read. */
  watchedEpisodes: z.array(z.number().int()).default([]),
  /** Set when everything's watched (auto) or the user marks it done. */
  completedAt: z.iso.datetime().optional(),
  addedAt: z.iso.datetime(),
});
export type TrackedMedia = z.infer<typeof TrackedMedia>;

/** Patch a tracked item's progress. Omitted fields are untouched. */
export const UpdateTrackedRequest = z.object({
  watchedEpisodes: z.array(z.number().int().min(1)).optional(),
  completed: z.boolean().optional(),
});
export type UpdateTrackedRequest = z.infer<typeof UpdateTrackedRequest>;

/** Rich per-title detail for the watchlist dialog (provider-backed). */
export const MediaDetail = z.object({
  provider: z.string(),
  externalId: z.string(),
  kind: MediaKind,
  title: z.string(),
  description: nullish(z.string()),
  imageUrl: nullish(z.string()),
  bannerUrl: nullish(z.string()),
  url: nullish(z.string()),
  year: nullish(z.number().int()),
  status: nullish(z.string()),
  genres: z.array(z.string()).default([]),
  episodes: nullish(z.number().int()),
  runtimeMin: nullish(z.number().int()),
});
export type MediaDetail = z.infer<typeof MediaDetail>;

/** Input to start tracking (usually a picked MediaSearchResult). */
export const TrackMediaRequest = z.object({
  kind: MediaKind,
  provider: z.string(),
  externalId: z.string(),
  title: z.string().min(1),
  imageUrl: z.string().optional(),
  url: z.string().optional(),
  meta: z
    .object({
      hltbMainHours: nullish(z.number()),
      episodes: nullish(z.number().int()),
      runtimeMin: nullish(z.number().int()),
    })
    .optional(),
});
export type TrackMediaRequest = z.infer<typeof TrackMediaRequest>;

// ── Feeds & in-app reader ────────────────────────────────────────────────────

export const Feed = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string().default(""),
  siteUrl: z.string().optional(),
  imageUrl: z.string().optional(),
  lastPolledAt: z.iso.datetime().optional(),
  lastError: z.string().optional(),
});
export type Feed = z.infer<typeof Feed>;

export const FeedSubscription = z.object({
  feed: Feed,
  addedAt: z.iso.datetime(),
  folderId: z.string().optional(),
  order: z.number().int().optional(),
});
export type FeedSubscription = z.infer<typeof FeedSubscription>;

/** A curated/recommended feed (from @pendi/presets or AI). */
export const FeedRecommendation = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  blurb: z.string().default(""),
  tags: z.array(z.string()).default([]),
});
export type FeedRecommendation = z.infer<typeof FeedRecommendation>;

// ── Chat with Pendi (schedule-adjusting assistant) ───────────────────────────

export const ChatToolUse = z.object({
  name: z.string(),
  /** One human line for the activity chip ("Moved Reading to 21:00"). */
  summary: z.string(),
});
export type ChatToolUse = z.infer<typeof ChatToolUse>;

export const ChatMessage = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  text: z.string(),
  tools: z.array(ChatToolUse).default([]),
  /**
   * The raw provider message sequence this turn appended (assistant blocks
   * incl. tool_use, tool_result user messages). Replayed verbatim for recent
   * turns so the model's in-context history SHOWS real tool calling instead
   * of prose claims. Server-internal — stripped from /chat/history responses.
   */
  raw: z.array(z.unknown()).optional(),
  createdAt: z.iso.datetime(),
});
export type ChatMessage = z.infer<typeof ChatMessage>;

/** SSE events streamed by POST /chat. */
export const ChatStreamEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), delta: z.string() }),
  z.object({ type: z.literal("tool_start"), name: z.string() }),
  z.object({
    type: z.literal("tool_result"),
    name: z.string(),
    summary: z.string(),
  }),
  z.object({
    type: z.literal("plan_updated"),
    dates: z.array(z.iso.date()),
  }),
  z.object({ type: z.literal("error"), message: z.string() }),
  z.object({ type: z.literal("done") }),
]);
export type ChatStreamEvent = z.infer<typeof ChatStreamEvent>;

export const ChatCapabilities = z.object({
  available: z.boolean(),
  model: z.string().optional(),
});
export type ChatCapabilities = z.infer<typeof ChatCapabilities>;

// ── Social: friends, availability, meetups ───────────────────────────────────

export const PublicUser = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
});
export type PublicUser = z.infer<typeof PublicUser>;

/** A friendship from MY perspective (other person + direction + sharing). */
export const FriendEdge = z.object({
  user: PublicUser,
  status: z.enum(["pending-in", "pending-out", "accepted"]),
  /** I share my free/busy with them. */
  iShare: z.boolean(),
  /** They share their free/busy with me. */
  theyShare: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type FriendEdge = z.infer<typeof FriendEdge>;

/** A window where both of us are free (free/busy only — never block titles). */
export const MutualFreeWindow = z.object({
  date: z.iso.date(),
  start: ClockTime,
  end: ClockTime,
});
export type MutualFreeWindow = z.infer<typeof MutualFreeWindow>;

export const Meetup = z.object({
  id: z.string(),
  with: PublicUser,
  direction: z.enum(["in", "out"]),
  date: z.iso.date(),
  startLocal: ClockTime,
  durationMin: z.number().int().min(15).max(720),
  title: z.string().min(1),
  status: z.enum(["pending", "accepted", "declined"]),
  createdAt: z.iso.datetime(),
});
export type Meetup = z.infer<typeof Meetup>;

export const ProposeMeetupRequest = z.object({
  friendUserId: z.string(),
  date: z.iso.date(),
  start: ClockTime,
  durationMin: z.number().int().min(15).max(720).default(90),
  title: z.string().min(1).max(120),
});
export type ProposeMeetupRequest = z.infer<typeof ProposeMeetupRequest>;

// ── Todos, reminders, focus sessions, exam plans ─────────────────────────────

export const Todo = z.object({
  id: z.string(),
  title: z.string().min(1),
  notes: z.string().optional(),
  /** Hard deadline (date) — sorts and badges the list. */
  deadline: z.iso.date().optional(),
  /** When to nudge (datetime) — creates/feeds a reminder. */
  remindAt: z.iso.datetime().optional(),
  status: z.enum(["open", "done"]).default("open"),
  /** Link back to a goal this advances, if any. */
  goalLabel: z.string().optional(),
  estimatedMin: z.number().int().min(5).max(480).optional(),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().optional(),
});
export type Todo = z.infer<typeof Todo>;

export const CreateTodoRequest = z.object({
  title: z.string().min(1),
  notes: z.string().optional(),
  deadline: z.iso.date().optional(),
  remindAt: z.iso.datetime().optional(),
  goalLabel: z.string().optional(),
  estimatedMin: z.number().int().min(5).max(480).optional(),
  /** Also email the reminder (when `remindAt` set). */
  emailReminder: z.boolean().default(false),
});
export type CreateTodoRequest = z.infer<typeof CreateTodoRequest>;

export const UpdateTodoRequest = CreateTodoRequest.partial().extend({
  status: z.enum(["open", "done"]).optional(),
});
export type UpdateTodoRequest = z.infer<typeof UpdateTodoRequest>;

export const ReminderEntityRef = z.object({
  kind: z.enum(["todo", "exam", "meetup", "media", "other"]),
  id: z.string(),
});
export type ReminderEntityRef = z.infer<typeof ReminderEntityRef>;

export const Reminder = z.object({
  id: z.string(),
  message: z.string().min(1),
  dueAt: z.iso.datetime(),
  email: z.boolean().default(false),
  status: z.enum(["pending", "sent", "dismissed"]).default("pending"),
  entityRef: ReminderEntityRef.optional(),
  createdAt: z.iso.datetime(),
});
export type Reminder = z.infer<typeof Reminder>;

export const CreateReminderRequest = z.object({
  message: z.string().min(1),
  dueAt: z.iso.datetime(),
  email: z.boolean().default(false),
  entityRef: ReminderEntityRef.optional(),
});
export type CreateReminderRequest = z.infer<typeof CreateReminderRequest>;

/** A completed Pomodoro run (recorded client-side, stored for the day stat). */
export const FocusSession = z.object({
  id: z.string(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().optional(),
  workMin: z.number().int().min(5).max(120),
  breakMin: z.number().int().min(0).max(60),
  completedIntervals: z.number().int().min(0).default(0),
  todoId: z.string().optional(),
  blockUid: z.string().optional(),
});
export type FocusSession = z.infer<typeof FocusSession>;

export const RecordFocusRequest = FocusSession.omit({ id: true });
export type RecordFocusRequest = z.infer<typeof RecordFocusRequest>;

/** An exam the user is preparing for (drives slot-pinned practice + reminders). */
export const ExamPlan = z.object({
  id: z.string(),
  /** Preset id from @pendi/presets (e.g. "exam-cat"). */
  examId: z.string(),
  label: z.string(),
  status: z.enum(["tentative", "confirmed"]).default("tentative"),
  /** The confirmed sitting slot, once known. */
  slot: z
    .object({ label: z.string(), start: ClockTime, end: ClockTime })
    .optional(),
  examDate: z.iso.date().optional(),
  createdAt: z.iso.datetime(),
});
export type ExamPlan = z.infer<typeof ExamPlan>;

export const CreateExamPlanRequest = z.object({
  examId: z.string(),
  /** Known exam date (else reminders key off the typical window). */
  examDate: z.iso.date().optional(),
});
export type CreateExamPlanRequest = z.infer<typeof CreateExamPlanRequest>;

export const ConfirmExamPlanRequest = z.object({
  examDate: z.iso.date(),
  slotLabel: z.string(),
});
export type ConfirmExamPlanRequest = z.infer<typeof ConfirmExamPlanRequest>;

/** One reader item; `summary`/`content` are sanitized server-side at ingest. */
export const FeedItem = z.object({
  feedId: z.string(),
  feedTitle: z.string().default(""),
  guid: z.string(),
  title: z.string().default("(untitled)"),
  link: z.string().optional(),
  summary: z.string().default(""),
  content: z.string().optional(),
  imageUrl: z.string().optional(),
  /** Direct media enclosure (podcast audio / video file), when present. */
  videoUrl: z.string().optional(),
  videoType: z.string().optional(),
  publishedAt: z.iso.datetime().optional(),
  read: z.boolean().default(false),
});
export type FeedItem = z.infer<typeof FeedItem>;

/** One proxied feed fetch: meta + sanitized items. State lives client-side. */
export const FetchedFeed = z.object({
  feed: z.object({
    url: z.string(),
    title: z.string(),
    siteUrl: z.string().optional(),
    imageUrl: z.string().optional(),
  }),
  items: z.array(FeedItem).default([]),
});
export type FetchedFeed = z.infer<typeof FetchedFeed>;

/** A reader folder (user-scoped, ordered). */
export const ReaderFolder = z.object({
  id: z.string(),
  name: z.string(),
  order: z.number().int().default(0),
});
export type ReaderFolder = z.infer<typeof ReaderFolder>;

/** The user's whole reader organization — one GET on open. */
export const ReaderState = z.object({
  folders: z.array(ReaderFolder).default([]),
  subs: z.array(FeedSubscription).default([]),
});
export type ReaderState = z.infer<typeof ReaderState>;
