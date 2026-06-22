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
const NatureTags = z
  .union([NatureTag, z.array(NatureTag)])
  .transform((v): NatureTag[] => {
    const arr = Array.isArray(v) ? [...new Set(v)] : [v];
    return arr.length ? arr : ["personal"];
  });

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

/**
 * Which social sign-in providers the server has configured (both client id +
 * secret present). Drives button visibility — the UI only offers a provider the
 * backend can actually complete, so no one sees a button that just errors.
 * Email/password is always available and isn't listed here.
 */
export const AuthProviders = z.object({
  discord: z.boolean(),
  google: z.boolean(),
});
export type AuthProviders = z.infer<typeof AuthProviders>;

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

// ── Location picker (geocoding) ────────────────────────────────────────────

export const PlaceProvider = z.enum(["google", "open-meteo"]);
export type PlaceProvider = z.infer<typeof PlaceProvider>;

/** One pickable geocoding suggestion. `lat`/`lon`/`timezone` are present when the
 *  provider returns them inline (Open-Meteo); providers that resolve coordinates
 *  on selection (Google Places) leave them unset until a details lookup. */
export const PlaceCandidate = z.object({
  /** Stable provider id — a Google placeId, or the GeoNames id as a string. */
  id: z.string(),
  /** Primary one-line label, e.g. "Mohali, Punjab, India". */
  label: z.string(),
  /** Optional secondary context line, e.g. "Punjab, India". */
  secondary: z.string().optional(),
  lat: z.number().optional(),
  lon: z.number().optional(),
  timezone: z.string().optional(),
});
export type PlaceCandidate = z.infer<typeof PlaceCandidate>;

export const PlacesAutocompleteResponse = z.object({
  candidates: z.array(PlaceCandidate),
  provider: PlaceProvider,
});
export type PlacesAutocompleteResponse = z.infer<
  typeof PlacesAutocompleteResponse
>;

/** Resolved coordinates for a picked candidate (Google details lookup, or the
 *  inline coords echoed back). */
export const PlaceDetails = z.object({
  lat: z.number(),
  lon: z.number(),
  timezone: z.string().optional(),
  label: z.string().optional(),
});
export type PlaceDetails = z.infer<typeof PlaceDetails>;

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
  /** Nature tags — the user's reading of this practice (never assumed:
   *  leetcode is work for most, leisure for some madlads). Unset → a
   *  mechanical default from the category, shown in the form. */
  natures: z.array(NatureTag).optional(),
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
 * What a leisure session through this amenity/pursuit gives back — the four
 * validated recovery experiences (Sonnentag & Fritz 2007; docs/GOALS.md).
 * Activity doesn't recover you, the experience does: detachment from work,
 * relaxation, mastery (effortful but off-domain), and control (your choice).
 */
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
 * engine and AI use for substitutions — e.g. a rainy day swaps an outdoor run
 * for an amenity tagged `indoor`+`cardio`. `imageUrl` is cover/box art for
 * media-enriched entries (games via IGDB).
 */
export const Amenity = z.object({
  label: z.string().min(1),
  category: AmenityCategory.default("other"),
  tags: z.array(z.string()).default([]),
  imageUrl: z.string().optional(),
  /** Recovery experiences a session here affords (docs/GOALS.md). */
  affordances: z.array(RecoveryAffordance).optional(),
  /** Game amenities classified open-ended (sim rig + Gran Turismo): a
   *  repeatable need-satisfaction setup — never gets completion semantics. */
  openEnded: z.boolean().optional(),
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

/**
 * Time quotas the user tends from the Goals tab — all **per wake→sleep cycle**
 * (the engine's native unit; calendar dates are viewports), so they stay
 * meaningful on night-shift rhythms. Every amount is optional: blanks fall
 * back to research defaults (sleep: age-banded need, Hirshkowitz 2015;
 * you-time: the 2–5 h band's 3.5 h midpoint, Sharif 2021 — docs/GOALS.md).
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

/** Everything captured at onboarding. Lives server-side (web) or locally (native). */
/** Where the social battery drains: people time (introvert) or alone time
 *  (extrovert). A modifier, never a box — it only decides which hours Pendi
 *  invites the user to log, and how reflections weigh them. */
export const Personality = z.enum(["introvert", "extrovert"]);
export type Personality = z.infer<typeof Personality>;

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

/** Record of the user's signup-time consent — proof of acceptance for GDPR. */
export const Consent = z.object({
  acceptedAt: z.iso.datetime(),
  privacyVersion: z.string(),
  termsVersion: z.string(),
});
export type Consent = z.infer<typeof Consent>;

export const OnboardingProfile = z.object({
  name: z.string().min(1),
  // 13+ floor: COPPA's "child" line. Pendi targets a teen+ (student) audience
  // and does not knowingly serve under-13s, so it avoids COPPA verifiable
  // parental consent. Enforced server-side via this schema.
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
  /** Signup-time acceptance of Privacy Policy + Terms (16+ self-attestation).
   *  Optional so pre-existing profiles validate; new signups always set it. */
  consent: Consent.optional(),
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
  /** Nature tags carried from the seeding entity — the balance lens reads
   *  these; `kind` stays the budget the minutes land in. */
  natures: z.array(NatureTag).optional(),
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
  youTime: z.object({
    plannedMin: z.number().int().min(0),
    targetMin: z.number().int().min(0),
    state: z.enum(["under", "ok", "high"]),
  }),
  /** Connection time — its own category, never folded into you-time. */
  social: z.object({
    plannedMin: z.number().int().min(0),
    targetMin: z.number().int().min(0),
    state: z.enum(["under", "ok", "high"]),
  }),
  /** The user's ceiling when set, the suggested one otherwise. `loaded`
   *  is false on the user's own free days (no obligations scheduled) —
   *  free days are defined by THEIR schedule, never by the calendar. */
  /** The leisure LENS — character minutes across all budgets against a soft
   *  research band. A lens, not a quota: no user target, never an alarm. */
  leisure: z
    .object({
      plannedMin: z.number().int().min(0),
      floorMin: z.number().int().min(0),
      ceilMin: z.number().int().min(0),
      state: z.enum(["none", "thin", "ok", "high"]),
    })
    .optional(),
  /** Body-movement lens (WHO 2020: 150–300 moderate min/week ≈ 21–43/day). */
  movement: z
    .object({
      plannedMin: z.number().int().min(0),
      floorMin: z.number().int().min(0),
      ceilMin: z.number().int().min(0),
      state: z.enum(["none", "thin", "ok", "high"]),
    })
    .optional(),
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

// ── Device health (compact derived snapshot — never raw samples) ─────────────
//
// The native client reads HealthKit / Health Connect locally and reduces it
// to this summary (docs/ENERGY_MODEL.md "Sleep, recovery & device signals").
// In hosted/self-hosted mode the snapshot rides the plan request — it is
// request-scoped and never persisted server-side. Every inner field is
// optional so partial permission grants degrade per-metric.

/** Last night's sleep, reduced to what the energy model needs. */
export const HealthLastNight = z.object({
  /** Session bounds, epoch ms. */
  start: z.number(),
  end: z.number(),
  /** Minutes actually asleep (stage-summed; falls back to end−start). */
  asleepMin: z.number().min(0),
  inBedMin: z.number().min(0),
  /** asleep / inBed ∈ [0,1]. */
  efficiency: z.number().min(0).max(1),
  /** Device-local wake clock "HH:MM" — anchors today's grogginess dip. */
  wakeClock: ClockTime,
});
export type HealthLastNight = z.infer<typeof HealthLastNight>;

/** One night's total sleep, for the debt window. */
export const HealthNight = z.object({
  /** The day the sleep *ended* on. */
  date: z.iso.date(),
  asleepMin: z.number().min(0),
  /** Stage breakdown, when the device recorded stages (Apple Watch & co):
   *  deep + rem + light sum to ~asleepMin; awake is the in-night wake time
   *  on top. Absent for phone-only "asleep" sessions. */
  deepMin: z.number().min(0).optional(),
  remMin: z.number().min(0).optional(),
  lightMin: z.number().min(0).optional(),
  awakeMin: z.number().min(0).optional(),
});
export type HealthNight = z.infer<typeof HealthNight>;

/** Recency-weighted shortfall vs age-based need over ≤14 nights. */
export const SleepDebt = z.object({
  /** Weighted debt in hours (display-capped by the UI, not here). */
  hours: z.number().min(0),
  /** Normalized severity ∈ [0,1] — 1 at ≈10h weighted debt. */
  index: z.number().min(0).max(1),
  avgNightlyMin: z.number().min(0),
  lastNightMin: z.number().min(0).optional(),
  /** Recent 7 nights vs the prior 7 (±15 min threshold). */
  trend: z.enum(["improving", "steady", "worsening"]),
});
export type SleepDebt = z.infer<typeof SleepDebt>;

/** An actual logged workout (yesterday/today) — drives observed boost kernels. */
export const HealthWorkoutSummary = z.object({
  start: z.number(),
  end: z.number(),
  activityType: z.string(),
  durationSec: z.number().min(0),
  kcal: z.number().min(0).optional(),
});
export type HealthWorkoutSummary = z.infer<typeof HealthWorkoutSummary>;

/** One day's workout aggregate — the cadence-history row (Goals tab chart). */
export const HealthWorkoutDay = z.object({
  date: z.iso.date(),
  sessions: z.number().int().min(0),
  minutes: z.number().min(0),
});
export type HealthWorkoutDay = z.infer<typeof HealthWorkoutDay>;

/** A daytime nap (a sleep session after the main night) — boosts the curve
 *  and pays a little debt back. */
export const HealthNap = z.object({
  start: z.number(),
  end: z.number(),
  asleepMin: z.number().min(0),
});
export type HealthNap = z.infer<typeof HealthNap>;

/**
 * The user's *observed* sleep rhythm — circular medians of actual onset/wake
 * clocks over ≤14 nights. When `stable`, the physiology (grogginess anchor,
 * melatonin window, bedtime guidance, nap windows) follows THIS instead of
 * the profile clock — which is what makes night-shift schedules work.
 */
export const SleepPattern = z.object({
  /** Median sleep-onset clock, minutes of day (mod 1440). */
  onsetMin: z.number().min(0).max(1439),
  /** Median wake clock, minutes of day (mod 1440). */
  wakeMin: z.number().min(0).max(1439),
  /** Nights the medians are built from. */
  nights: z.number().int().min(0),
  /** ≥5 nights with ≤90 min spread — trustworthy enough to re-anchor. */
  stable: z.boolean(),
  /** Median absolute deviation of the onsets (min) — feeds entrainment. */
  spreadMin: z.number().min(0).optional(),
  /** Onsets split into two far-apart clusters (shift nights vs days off) —
   *  the schedule flips, so circadian entrainment stays low. */
  flipping: z.boolean().optional(),
});
export type SleepPattern = z.infer<typeof SleepPattern>;

/**
 * Tonight's sleep recommendation — computed live (now-dependent) by the
 * client and the chat, never baked into cached plans.
 */
export const SleepGuidance = z.object({
  /** Recommended lights-out, clock minutes (mod 1440). */
  bedtimeMin: z.number().min(0).max(1439),
  /** Implied wake = bedtime + need, clock minutes (mod 1440). */
  wakeMin: z.number().min(0).max(1439),
  /** True when the implied wake lands past midnight (the next day). */
  wakeNextDay: z.boolean(),
  /** Melatonin window, clock minutes; may wrap midnight. */
  melatonin: z.object({
    startMin: z.number().min(0).max(1439),
    endMin: z.number().min(0).max(1439),
  }),
  basis: z.enum(["observed", "profile"]),
  /** upcoming → normal; sliding → past the window, recommendation keeps
   *  moving ahead of "now" (the implied wake moves with it); next-cycle →
   *  the night is gone (all-nighter/shift) — the pair ROLLS FORWARD to the
   *  coming cycle's bedtime + wake instead of disappearing. */
  state: z.enum(["upcoming", "sliding", "next-cycle"]),
  /** Rough minutes of debt a full night at this bedtime pays back. */
  paysBackMin: z.number().min(0).optional(),
});
export type SleepGuidance = z.infer<typeof SleepGuidance>;

/**
 * Morning readiness vs the user's own rolling baseline. HRV is platform-
 * method-specific (SDNN on iOS, RMSSD on Android) — only the deviation from
 * the same device's baseline is meaningful, never the absolute value.
 */
export const HealthReadiness = z.object({
  restingHr: z.number().optional(),
  restingHrBaseline: z.number().optional(),
  hrvMs: z.number().optional(),
  hrvBaselineMs: z.number().optional(),
});
export type HealthReadiness = z.infer<typeof HealthReadiness>;

/** The compact health summary a client derives on-device. */
export const HealthSnapshot = z.object({
  /** When the snapshot was built, epoch ms. */
  capturedAt: z.number(),
  /** Device UTC offset (minutes) at capture — interprets the epoch fields. */
  tzOffsetMin: z.number().int(),
  lastNight: HealthLastNight.optional(),
  nights: z.array(HealthNight).default([]),
  sleepDebt: SleepDebt.optional(),
  workouts: z.array(HealthWorkoutSummary).default([]),
  naps: z.array(HealthNap).default([]),
  pattern: SleepPattern.optional(),
  readiness: HealthReadiness.optional(),
  /** Per-day workout aggregates (≤14 days) — the workout-cadence chart. */
  workoutHistory: z.array(HealthWorkoutDay).optional(),
});
export type HealthSnapshot = z.infer<typeof HealthSnapshot>;

/** A short, warm, deterministic recommendation for the avatar menu. */
export const HealthInsight = z.object({
  id: z.string(),
  kind: z.enum([
    "sleep-debt",
    "slow-start",
    "wind-down",
    "bedtime",
    "rhythm",
    "anchor-sleep",
    "workout-boost",
    "readiness",
    "nap",
  ]),
  icon: z.enum(["moon", "sunrise", "activity", "heart", "sparkles", "alarm"]),
  title: z.string(),
  body: z.string(),
});
export type HealthInsight = z.infer<typeof HealthInsight>;

// Structural mirrors of the plugin's outputs — inputs to the snapshot
// builder in @pendi/engine, so neither types nor engine import plugin code.

/** A sleep-stage span as the device reports it. */
export interface SleepStageSampleLike {
  stage: string;
  start: number;
  end: number;
}
/** A sleep session as the device reports it. */
export interface SleepSessionLike {
  start: number;
  end: number;
  /** Recording app/device — dedups phone-vs-watch double records. */
  source?: string;
  stages?: SleepStageSampleLike[];
}
/** A workout as the device reports it. */
export interface WorkoutLike {
  start: number;
  end: number;
  activityType?: string;
  durationSec?: number;
  calories?: number;
}
/** One day-bucketed scalar (resting HR bpm / HRV ms), bucket start epoch ms. */
export interface DailyValueLike {
  start: number;
  value: number;
}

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
  /** The day against the user's per-cycle quotas (docs/GOALS.md). */
  quota: QuotaReport.optional(),
  /** Human-readable notes from per-day conflict resolution ("wind-down moved…"). */
  conflictNotes: z.array(z.string()).default([]),
  /** A one-off wake time the user set for THIS date ("marathon at 5am") —
   *  the curve and markers anchor to it instead of the profile wake. */
  wakeOverride: ClockTime.optional(),
  /** Tomorrow's wake override, when one exists — tonight's bedtime
   *  recommendation back-plans from it (wake − sleep need). */
  nextWakeOverride: ClockTime.optional(),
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
  /** Nature tags carried from whatever seeded this block (commitment, goal,
   *  pursuit) — the balance lens reads these, the kind stays the budget. */
  natures: z.array(NatureTag).optional(),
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
    /** `null` is a transient CLEAR marker in requests ("unmark it") — the
     *  server merges, strips nulls, and never persists one. */
    outcome: z.enum(["success", "fail"]).nullable(),
    /** Nature tags for one-off adds / relabels — the balance lenses read
     *  these (a funeral add is social+obligation; a watch party adds
     *  leisure). */
    natures: z.array(NatureTag),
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
  /** Compact device-health summary (native mobile) — shapes the energy
   *  curve for this request only; never persisted server-side. */
  health: HealthSnapshot.optional(),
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
      hltbMainExtraHours: nullish(z.number()),
      hltbCompletionistHours: nullish(z.number()),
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
      hltbMainExtraHours: nullish(z.number()),
      hltbCompletionistHours: nullish(z.number()),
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
      hltbMainExtraHours: nullish(z.number()),
      hltbCompletionistHours: nullish(z.number()),
      episodes: nullish(z.number().int()),
      runtimeMin: nullish(z.number().int()),
    })
    .optional(),
});
export type TrackMediaRequest = z.infer<typeof TrackMediaRequest>;

// ── Pursuits (finite, project-based leisure — the Goals tab) ─────────────────
//
// A Pursuit is a thing with a finish line: finish a game/show/book, hit a
// milestone, do a one-off. Distinct from recurring profile Goals (practices —
// settings "Hobbies") and from Amenities (open-ended setups). docs/GOALS.md.

export const PursuitKind = z.enum([
  "finish-game", // a narrative game with a terminal state (never an open-ended title)
  "finish-show", // anime / tv / movie completion
  "finish-book", // book / manga / webtoon / fiction
  "milestone", // quantified non-media target (run a 10k, 20 studio sessions)
  "one-off", // single completable act, no progress scale
  "eternal", // a lifelong practice ("perfect the piano") — no finish line, ever
]);
export type PursuitKind = z.infer<typeof PursuitKind>;

export const PursuitUnit = z.enum([
  "hours",
  "percent",
  "episodes",
  "chapters",
  "pages",
  "sessions",
]);
export type PursuitUnit = z.infer<typeof PursuitUnit>;

/**
 * Progress toward the finish line. `total` defaults from media metadata at
 * promote time (HLTB main-story hours, episode count) and stays editable.
 * Goal distance is proportional — `d_t = (total − current) / total` — the
 * term the gradient features key off (Kivetz 2006).
 */
export const PursuitProgress = z.object({
  unit: PursuitUnit,
  current: z.number().min(0).default(0),
  total: z.number().positive().optional(),
  /** Minutes one unit costs (60 for hours, runtimeMin for episodes…) —
   *  sizes suggested sessions and the finish-push math. */
  minPerUnit: z.number().positive().optional(),
});
export type PursuitProgress = z.infer<typeof PursuitProgress>;

/** One explicit progress recording (Harkin 2016: recording beats passive). */
export const PursuitLogEntry = z.object({
  at: z.iso.datetime(),
  /** Signed delta in `progress.unit` — corrections are just negative logs. */
  delta: z.number(),
  note: z.string().max(200).optional(),
  /** `media-sync` = credited from the watchlist after the user confirmed. */
  source: z.enum(["user", "llm", "media-sync"]).default("user"),
});
export type PursuitLogEntry = z.infer<typeof PursuitLogEntry>;

export const PursuitStatus = z.enum(["active", "done", "shelved"]);
export type PursuitStatus = z.infer<typeof PursuitStatus>;

/** A named clock window — an exam sitting time, a candidate slot. */
export const ExamSlot = z.object({
  label: z.string(),
  start: ClockTime,
  end: ClockTime,
});
export type ExamSlot = z.infer<typeof ExamSlot>;

/**
 * Exam scheduling carried ON the obligation pursuit, so the deterministic
 * engine can place practice from the pursuit list alone — exam plans are
 * server-only, but pursuits reach the engine on every path (server AND
 * on-device). The ExamPlan stays the editable source of truth; the exam flow
 * mirrors the placement-relevant bits here.
 *
 * The rotation principle (docs/research): while the slot is UNCONFIRMED you
 * cannot match practice to an unknown test time, so practice rotates across
 * every candidate window — encoding variability + variability-of-practice
 * (Battig 1966; Shea & Morgan 1979) train transfer to whichever turns out
 * real. Once CONFIRMED it collapses to that one window (synchrony effect /
 * time-of-day-specific consolidation — perform at the hour you trained).
 */
export const PursuitExam = z.object({
  /** Candidate sitting windows; practice rotates across these while tentative. */
  windows: z.array(ExamSlot).min(1),
  /** Practice sessions per week — the rotation's cadence (the auto-spread). */
  cadencePerWeek: z.number().int().min(1).max(7),
  /** Explicit training weekdays; when set they gate practice instead of the
   *  cadence spread (the user picks the days — Pendi never decides them). */
  days: z.array(Weekday).min(1).max(7).optional(),
  /** Length of each self-study practice session, minutes. */
  durationMin: z.number().int().min(15).max(480),
  /** The confirmed sitting window once known — practice locks here (no rotation). */
  confirmed: ExamSlot.optional(),
});
export type PursuitExam = z.infer<typeof PursuitExam>;

export const Pursuit = z.object({
  id: z.string(),
  title: z.string().min(1).max(120),
  kind: PursuitKind,
  /** TrackedMedia.id, when promoted from the watch/read/game lists. */
  mediaId: z.string().optional(),
  imageUrl: z.string().optional(),
  progress: PursuitProgress,
  targetDate: z.iso.date().optional(),
  /** Set when this pursuit is an exam: its sitting windows + cadence drive
   *  engine-placed rotating practice. Absent on ordinary pursuits. */
  exam: PursuitExam.optional(),
  /** Recurring profile Goal (label) this pursuit advances, if any. */
  linkedGoalLabel: z.string().optional(),
  /** Recovery experiences a session affords (docs/GOALS.md). */
  affordances: z.array(RecoveryAffordance).optional(),
  /** Combinable nature tags (see NatureTag) — whose time, what character. */
  nature: NatureTags.default(["personal"]),
  /** Manual shelf position (drag to reorder) — lower first, unset sinks. */
  sortOrder: z.number().int().min(0).optional(),
  status: PursuitStatus.default("active"),
  /** Explicit recordings, oldest→newest; server caps the tail at 100. */
  log: z.array(PursuitLogEntry).default([]),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().optional(),
});
export type Pursuit = z.infer<typeof Pursuit>;

export const CreatePursuitRequest = z.object({
  title: z.string().min(1).max(120),
  kind: PursuitKind,
  /** Endowed progress: pass `current > 0` whenever a start is creditable —
   *  a started thing never renders at 0% (Kivetz 2006; Nunes & Drèze 2006). */
  progress: PursuitProgress,
  mediaId: z.string().optional(),
  imageUrl: z.string().optional(),
  targetDate: z.iso.date().optional(),
  /** Exam scheduling (set by the exam flow, not the manual pursuit form). */
  exam: PursuitExam.optional(),
  linkedGoalLabel: z.string().optional(),
  affordances: z.array(RecoveryAffordance).optional(),
  nature: z.array(NatureTag).optional(),
});
export type CreatePursuitRequest = z.infer<typeof CreatePursuitRequest>;

export const UpdatePursuitRequest = CreatePursuitRequest.partial().extend({
  status: PursuitStatus.optional(),
});
export type UpdatePursuitRequest = z.infer<typeof UpdatePursuitRequest>;

/** Drag-to-reorder: the shelf's ids in their new order — each pursuit's
 *  `sortOrder` becomes its index. Ids you don't own are ignored. */
export const ReorderPursuitsRequest = z.object({
  ids: z.array(z.string()).min(1).max(200),
});
export type ReorderPursuitsRequest = z.infer<typeof ReorderPursuitsRequest>;

/** Record progress: a signed `delta` or an absolute `current`, in `unit`s.
 *  `total` optionally re-aims the finish line in the same breath ("going
 *  for 100% — that's 120h"). */
export const LogPursuitProgressRequest = z
  .object({
    delta: z.number().optional(),
    current: z.number().min(0).optional(),
    total: z.number().positive().optional(),
    note: z.string().max(200).optional(),
  })
  .refine((v) => v.delta != null || v.current != null, {
    message: "delta or current required",
  });
export type LogPursuitProgressRequest = z.infer<
  typeof LogPursuitProgressRequest
>;

/** Promote a tracked media item to a pursuit (kind/unit/total derived). */
export const PromotePursuitRequest = z.object({
  mediaId: z.string(),
  targetDate: z.iso.date().optional(),
  linkedGoalLabel: z.string().optional(),
});
export type PromotePursuitRequest = z.infer<typeof PromotePursuitRequest>;

/**
 * Book a finish push: a temporary higher-priority schedule version that
 * reserves entertainment time for a near-complete pursuit over [from, to],
 * pausing discretionary blocks if needed. Everything returns after `to`.
 */
export const FinishPushRequest = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  /** Per-day minutes override; engine clamps to its harmonious bounds. */
  dailyMin: z.number().int().min(30).max(240).optional(),
});
export type FinishPushRequest = z.infer<typeof FinishPushRequest>;

export const FinishPushResponse = z.object({
  versionId: z.string(),
  perDayMin: z.number().int(),
  days: z.array(Weekday).default([]),
  /** Discretionary recurring blocks paused for the range (auto-return). */
  pausedUids: z.array(z.string()).default([]),
  note: z.string().default(""),
});
export type FinishPushResponse = z.infer<typeof FinishPushResponse>;

/** A suggested pursuit (promote candidates, amenity-adjacent games…). */
export const PursuitSuggestion = z.object({
  title: z.string(),
  kind: PursuitKind,
  mediaId: z.string().optional(),
  imageUrl: z.string().optional(),
  progress: PursuitProgress,
  blurb: z.string().default(""),
});
export type PursuitSuggestion = z.infer<typeof PursuitSuggestion>;

export const PursuitSuggestionsResponse = z.object({
  aiAvailable: z.boolean(),
  suggestions: z.array(PursuitSuggestion).default([]),
});
export type PursuitSuggestionsResponse = z.infer<
  typeof PursuitSuggestionsResponse
>;

/* ── Rhythms — the "pick it back up" tracker (docs/GOALS.md) ────────────────
 * A first-class, user-form *and* AI-editable record of "last did X on date Y"
 * for things you like to keep coming back to — a chore, a console, a hobby.
 * Pursuits track a finish line; Goals track a weekly cadence; Rhythms track
 * *recency*, so Pendi can gently surface what's gone quiet. Deterministic floor:
 * the staleness ranking (@pendi/engine `rankRhythms`) needs no AI key. */
export const RhythmCategory = z.enum([
  "chore",
  "hobby",
  "play",
  "movement",
  "social",
  "selfcare",
  "outdoor",
  "other",
]);
export type RhythmCategory = z.infer<typeof RhythmCategory>;

export const Rhythm = z.object({
  id: z.string(),
  /** What it is — "Clean my desk", "Nintendo Switch", "Beat Saber". */
  label: z.string().min(1).max(120),
  category: RhythmCategory.default("other"),
  /** Last time you did it (YYYY-MM-DD). Absent = never logged yet. */
  lastDoneAt: z.iso.date().optional(),
  /** Ideal gap between doings, days — staleness = daysSince − cadenceDays.
   *  Absent → a gentle per-category default is used. */
  cadenceDays: z.number().int().min(1).max(365).optional(),
  /** Capability markers ("indoor","outdoor","vr","cardio"…) — the engine's
   *  weather substitution vocabulary, shared with amenities. */
  tags: z.array(z.string()).default([]),
  /** Links to a profile Amenity by label, so seeding dedups against it. */
  amenityLabel: z.string().optional(),
  notes: z.string().max(500).optional(),
  /** Soft-hidden without deleting — keeps the history, drops the nudge. */
  archived: z.boolean().default(false),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime().optional(),
});
export type Rhythm = z.infer<typeof Rhythm>;

/** Create/track form (client → API) and the `track_rhythm` tool input —
 *  identical fields so the manual and AI doors can never drift. */
export const CreateRhythmRequest = Rhythm.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type CreateRhythmRequest = z.infer<typeof CreateRhythmRequest>;

export const UpdateRhythmRequest = CreateRhythmRequest.partial();
export type UpdateRhythmRequest = z.infer<typeof UpdateRhythmRequest>;

/** One "pick it up?" suggestion. Mirrors PursuitSuggestion. `rhythmId` is
 *  absent when the item is *seeded* from an amenity/practice you have but
 *  haven't tracked yet — opting in creates the Rhythm first. */
export const RhythmSuggestion = z.object({
  rhythmId: z.string().optional(),
  label: z.string(),
  category: RhythmCategory,
  lastDoneAt: z.iso.date().optional(),
  daysSince: z.number().int().optional(),
  amenityLabel: z.string().optional(),
  /** Warm one-liner the UI shows ("Last played 19 days ago — a session today?"). */
  reason: z.string().default(""),
});
export type RhythmSuggestion = z.infer<typeof RhythmSuggestion>;

export const RhythmSuggestionsResponse = z.object({
  aiAvailable: z.boolean(),
  suggestions: z.array(RhythmSuggestion).default([]),
});
export type RhythmSuggestionsResponse = z.infer<
  typeof RhythmSuggestionsResponse
>;

/**
 * Is a game an open-ended setup (amenity) or a finishable story (pursuit)?
 * The serious-leisure criterion: amenity = repeatable need-satisfaction
 * engine without a terminal state (docs/GOALS.md). LLM-backed with a
 * deterministic heuristic floor — works without an API key.
 */
export const GameDisposition = z.enum(["amenity", "pursuit", "either"]);
export type GameDisposition = z.infer<typeof GameDisposition>;

export const ClassifyGameRequest = z.object({
  title: z.string().min(1).max(200),
});
export type ClassifyGameRequest = z.infer<typeof ClassifyGameRequest>;

export const ClassifyGameResponse = z.object({
  disposition: GameDisposition,
  reason: z.string().default(""),
  aiAvailable: z.boolean(),
  /** Amenity-leaning capability tags ("vr", "cardio", "sim"…). */
  tags: z.array(z.string()).default([]),
  /** Pursuit-leaning default total, when known. */
  hltbMainHours: z.number().optional(),
});
export type ClassifyGameResponse = z.infer<typeof ClassifyGameResponse>;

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

/**
 * Aggregate live-updates event (SSE). A single per-user stream carries every
 * event whose audience includes that user — circle/social changes made by
 * anyone they share state with. Events are intentionally coarse: the client
 * refetches the relevant slice on receipt rather than patching state in place.
 */
export const RealtimeEvent = z.discriminatedUnion("type", [
  /** Sent once when the stream opens (handshake). */
  z.object({ type: z.literal("ready") }),
  /** A circle's members / invites / hangouts / sharing changed — refetch it. */
  z.object({ type: z.literal("circle.changed"), circleId: z.string() }),
  /** A circle you were in was deleted, or you left / were removed — drop it. */
  z.object({ type: z.literal("circle.removed"), circleId: z.string() }),
  /** Your incoming invites changed — refetch them. */
  z.object({ type: z.literal("invites.changed") }),
  /** Your friends / connections changed — refetch them. */
  z.object({ type: z.literal("friends.changed") }),
  /** Your 1:1 meetups changed — refetch them. */
  z.object({ type: z.literal("meetups.changed") }),
  /**
   * A new message landed in a conversation whose audience includes you. Coarse
   * like the rest: it carries a sender + short preview so the conversation list
   * patches in place (bump activity, set preview, bump unread) without a
   * refetch; an OPEN thread refetches its tail for authoritative ordering. The
   * sender receives their own echo too (multi-device) — clients dedup by
   * `clientMsgId`.
   */
  z.object({
    type: z.literal("message.created"),
    conversationId: z.string(),
    senderId: z.string(),
    clientMsgId: z.string().optional(),
    preview: z.string(),
    createdAt: z.iso.datetime(),
  }),
  /** A connection whose story you're allowed to see posted one — refetch the
   *  rings. Coarse like the rest; the client refetches the feed on receipt. */
  z.object({ type: z.literal("story.created"), authorId: z.string() }),
]);
export type RealtimeEvent = z.infer<typeof RealtimeEvent>;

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
  /** Whether this user has an avatar image to fetch (gates Avatar.Image). */
  hasAvatar: z.boolean().optional(),
  /**
   * A hard-deleted account whose content (e.g. circle messages) is retained.
   * Rendered as a generic "Deleted user" tombstone rather than a live profile.
   */
  deleted: z.boolean().optional(),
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

// ── Messaging: conversations & messages (friend DMs + circle threads) ────────

/**
 * A conversation id is DERIVED, never stored: `dm:<lowUserId>:<highUserId>`
 * for a 1:1 (the sorted pair, so both sides compute the same id) or
 * `circle:<circleId>` for a group thread. The AI assistant is the pseudo-id
 * `ai:pendi`, which is NOT a real message thread — it keeps the dedicated
 * `/chat` endpoints and the `chat_message` table. This mirrors the existing
 * composite-natural-id style (friendship / circle_member) so unfriending or
 * leaving a circle needs no conversation cleanup.
 */
export const AI_CONVERSATION_ID = "ai:pendi";
export const dmConversationId = (a: string, b: string): string =>
  `dm:${[a, b].sort().join(":")}`;
export const circleConversationId = (circleId: string): string =>
  `circle:${circleId}`;

export type ConversationRef =
  | { kind: "dm"; otherUserId: string }
  | { kind: "circle"; circleId: string }
  | { kind: "ai" };

/**
 * Parse a conversation id back to its referent. Pass `selfId` to resolve the
 * "other" side of a DM; the caller MUST still verify participation (e.g. by
 * recomputing `dmConversationId(selfId, otherUserId)` and comparing) — a bad
 * `selfId` that isn't in the pair falls back to the second member.
 */
export function parseConversationId(
  id: string,
  selfId?: string,
): ConversationRef {
  if (id === AI_CONVERSATION_ID) return { kind: "ai" };
  if (id.startsWith("circle:"))
    return { kind: "circle", circleId: id.slice(7) };
  if (id.startsWith("dm:")) {
    const [a, b] = id.slice(3).split(":");
    const otherUserId = selfId && b === selfId ? a : b;
    return { kind: "dm", otherUserId };
  }
  throw new Error(`Unrecognized conversation id: ${id}`);
}

/**
 * A denormalized snapshot of the message being replied to — frozen at send time
 * (like WhatsApp), so the quote renders with no extra fetch and survives the
 * parent later being edited or deleted.
 */
export const MessageReply = z.object({
  id: z.string(),
  senderName: z.string(),
  text: z.string(),
});
export type MessageReply = z.infer<typeof MessageReply>;

/** A single human/circle message. `clientMsgId` is the client's idempotency key. */
export const Message = z.object({
  id: z.string(),
  conversationId: z.string(),
  scope: z.enum(["dm", "circle"]),
  sender: PublicUser,
  text: z.string().min(1).max(4000),
  /** Set when this message is a reply — a snapshot of its parent. */
  replyTo: MessageReply.optional(),
  clientMsgId: z.string().optional(),
  createdAt: z.iso.datetime(),
});
export type Message = z.infer<typeof Message>;

/** A page of thread history, oldest→newest, with a cursor flag. */
export const MessagePage = z.object({
  messages: z.array(Message),
  hasMore: z.boolean(),
});
export type MessagePage = z.infer<typeof MessagePage>;

/** One row in the unified chat list — the AI, a friend DM, or a circle. */
export const ConversationSummary = z.object({
  conversationId: z.string(),
  kind: z.enum(["dm", "circle", "ai"]),
  title: z.string(),
  /** Circle emoji / color, when kind === "circle". */
  emoji: z.string().optional(),
  color: z.string().optional(),
  /** The other person, when kind === "dm". */
  peer: PublicUser.optional(),
  /** The circle id, when kind === "circle" (for routing to its thread/info). */
  circleId: z.string().optional(),
  lastPreview: z.string().default(""),
  lastSenderId: z.string().optional(),
  lastActivityAt: z.iso.datetime().optional(),
  unread: z.number().int().min(0).default(0),
});
export type ConversationSummary = z.infer<typeof ConversationSummary>;

export const SendMessageRequest = z.object({
  // Trim first so whitespace-only messages ("   ") are rejected, and stored
  // text has no leading/trailing padding.
  text: z.string().trim().min(1).max(4000),
  /** Record id of the message being replied to (same conversation). */
  replyToId: z.string().max(256).optional(),
  /** Optional idempotency key echoed back so the optimistic bubble reconciles. */
  clientMsgId: z.string().max(64).optional(),
});
export type SendMessageRequest = z.infer<typeof SendMessageRequest>;

// ── Circles: groups, invites, open-hours sharing, hangouts ───────────────────

/**
 * A window when I'm open to hang out. `kind:"weekly"` repeats on `days` and is
 * my standing open hours; `kind:"once"` is a one-off offer on `date` (additive
 * on top of the weekly baseline). Set `circleId` to COMMIT (reserve) the window
 * to one circle — open to that circle, and blocked for every other circle and
 * 1:1 friend. Mutual-free matching intersects these with my real calendar gaps.
 * No overnight windows (end must be after start).
 */
const availabilityWindowShape = {
  kind: z.enum(["weekly", "once"]).default("weekly"),
  /** Weekdays this repeats on (weekly only). */
  days: z.array(Weekday).default([]),
  /** The single calendar date (once only). */
  date: z.iso.date().optional(),
  start: ClockTime,
  end: ClockTime,
  /** Reserve this window to one circle; unset = open to all circles. */
  circleId: z.string().optional(),
  label: z.string().max(40).optional(),
};
export const AvailabilityWindowInput = z
  .object(availabilityWindowShape)
  .refine((w) => w.end > w.start, {
    message: "End must be after start",
    path: ["end"],
  })
  .refine((w) => (w.kind === "once" ? !!w.date : w.days.length >= 1), {
    message: "Pick at least one day, or a date for a one-time window",
    path: ["days"],
  });
export type AvailabilityWindowInput = z.infer<typeof AvailabilityWindowInput>;

export const AvailabilityWindow = z.object({
  id: z.string(),
  ...availabilityWindowShape,
});
export type AvailabilityWindow = z.infer<typeof AvailabilityWindow>;

/** Replace-all the caller's open-hours windows (superform-friendly). */
export const SetAvailabilityWindowsRequest = z.object({
  windows: z.array(AvailabilityWindowInput).max(40),
});
export type SetAvailabilityWindowsRequest = z.infer<
  typeof SetAvailabilityWindowsRequest
>;

/** Append a single window — the Days-tab "offer free time" flow. */
export const AddAvailabilityWindowRequest = AvailabilityWindowInput;
export type AddAvailabilityWindowRequest = z.infer<
  typeof AddAvailabilityWindowRequest
>;

/** A free gap in my own day — seeds one-time availability slots. */
export const FreeGap = z.object({ start: ClockTime, end: ClockTime });
export type FreeGap = z.infer<typeof FreeGap>;

/**
 * Availability visibility is grant-based: my free/busy is visible to someone
 * only if I've granted it — to EVERYONE I'm connected to, to a specific CIRCLE
 * (its members), or to a specific PERSON. Each grant is forever or expires.
 */
export const AvailabilityScope = z.enum(["everyone", "circle", "person"]);
export type AvailabilityScope = z.infer<typeof AvailabilityScope>;

export const AvailabilityGrant = z.object({
  id: z.string(),
  scope: AvailabilityScope,
  /** Present for scope "circle". */
  circle: z
    .object({ id: z.string(), name: z.string(), emoji: z.string().optional() })
    .optional(),
  /** Present for scope "person". */
  person: PublicUser.optional(),
  /** When access ends; unset = forever. */
  expiresAt: z.iso.datetime().optional(),
  createdAt: z.iso.datetime(),
});
export type AvailabilityGrant = z.infer<typeof AvailabilityGrant>;

export const AddAvailabilityGrantRequest = z.object({
  scope: AvailabilityScope,
  /** The circle id (scope "circle") or user id (scope "person"). */
  targetId: z.string().optional(),
  /** ISO datetime; unset = forever. */
  expiresAt: z.iso.datetime().optional(),
});
export type AddAvailabilityGrantRequest = z.infer<
  typeof AddAvailabilityGrantRequest
>;

export const CircleRole = z.enum(["owner", "member"]);
export type CircleRole = z.infer<typeof CircleRole>;

export const CircleMember = z.object({
  user: PublicUser,
  role: CircleRole,
});
export type CircleMember = z.infer<typeof CircleMember>;

/** An emailed invite that hasn't been accepted yet (shown greyed in a circle). */
export const PendingInvite = z.object({
  id: z.string(),
  email: z.string(),
  createdAt: z.iso.datetime(),
});
export type PendingInvite = z.infer<typeof PendingInvite>;

/** A circle (shared group) from MY perspective. Members can see each other. */
export const Circle = z.object({
  id: z.string(),
  name: z.string().min(1),
  emoji: z.string().optional(),
  color: z.string().optional(),
  /** My role in this circle. */
  role: CircleRole,
  /** Whether I share my open-hours availability with this circle. */
  shareAvailability: z.boolean(),
  members: z.array(CircleMember),
  pendingInvites: z.array(PendingInvite),
  createdAt: z.iso.datetime(),
});
export type Circle = z.infer<typeof Circle>;

export const CreateCircleRequest = z.object({
  name: z.string().min(1).max(60),
  emoji: z.string().max(8).optional(),
  color: z.string().max(24).optional(),
  inviteEmails: z.array(z.email()).max(50).optional(),
});
export type CreateCircleRequest = z.infer<typeof CreateCircleRequest>;

/** Invite many people at once — fixes "can only invite a single person". */
export const InviteToCircleRequest = z.object({
  emails: z.array(z.email()).min(1).max(50),
});
export type InviteToCircleRequest = z.infer<typeof InviteToCircleRequest>;

export const InviteResultStatus = z.enum([
  "invited", // new/updated invite — emailed (someone not on Pendi yet)
  "requested", // friend-only: a registered user got an in-app friend request
  "already-member", // already in this circle
  "already-pending", // already had a pending invite / friend request here
  "throttled", // invite recorded, email suppressed by the 24h cooldown
  "self", // can't invite yourself
  "already-friend", // friend-only invite to someone you're already friends with
]);
export type InviteResultStatus = z.infer<typeof InviteResultStatus>;

/** Per-email outcome so the UI can report exactly what happened to each address. */
export const InviteResult = z.object({
  email: z.string(),
  status: InviteResultStatus,
});
export type InviteResult = z.infer<typeof InviteResult>;

export const InviteResults = z.object({
  results: z.array(InviteResult),
});
export type InviteResults = z.infer<typeof InviteResults>;

/** An invite waiting on ME — accept or decline whenever. */
export const IncomingInvite = z.object({
  id: z.string(),
  kind: z.enum(["friend", "circle"]),
  from: PublicUser,
  circle: z
    .object({
      id: z.string(),
      name: z.string(),
      emoji: z.string().optional(),
    })
    .optional(),
  createdAt: z.iso.datetime(),
});
export type IncomingInvite = z.infer<typeof IncomingInvite>;

export const RsvpStatus = z.enum(["pending", "going", "declined"]);
export type RsvpStatus = z.infer<typeof RsvpStatus>;

/** One-time on a date, or weekly on a set of weekdays (RRULE-friendly). */
export const HangoutRecurrence = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("once"), date: z.iso.date() }),
  z.object({
    kind: z.literal("weekly"),
    days: z.array(Weekday).min(1),
    anchorDate: z.iso.date(),
  }),
]);
export type HangoutRecurrence = z.infer<typeof HangoutRecurrence>;

export const HangoutRsvp = z.object({
  user: PublicUser,
  status: RsvpStatus,
});
export type HangoutRsvp = z.infer<typeof HangoutRsvp>;

/** A circle hangout — one-time or recurring — with per-member RSVP. */
export const Hangout = z.object({
  id: z.string(),
  circleId: z.string(),
  title: z.string().min(1),
  organizer: PublicUser,
  startLocal: ClockTime,
  durationMin: z.number().int().min(15).max(720),
  recurrence: HangoutRecurrence,
  /** My RSVP. "going" lands it on my calendar as connection time. */
  myRsvp: RsvpStatus,
  rsvps: z.array(HangoutRsvp),
  createdAt: z.iso.datetime(),
});
export type Hangout = z.infer<typeof Hangout>;

export const CreateHangoutRequest = z.object({
  title: z.string().min(1).max(120),
  startLocal: ClockTime,
  durationMin: z.number().int().min(15).max(720).default(90),
  recurrence: HangoutRecurrence,
});
export type CreateHangoutRequest = z.infer<typeof CreateHangoutRequest>;

export const RsvpRequest = z.object({
  status: z.enum(["going", "declined"]),
});
export type RsvpRequest = z.infer<typeof RsvpRequest>;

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

/** Fixed coaching/tuition classes for an exam — real obligation blocks on the
 *  timeline (days + class window). Self-study (the standing practice block)
 *  fills around them; the form shows the resulting weekly split so the user
 *  can balance the two. Coaching has set hours, so it's commitment-shaped. */
export const ExamCoaching = z.object({
  days: z.array(Weekday).min(1).max(7),
  start: ClockTime,
  end: ClockTime,
});
export type ExamCoaching = z.infer<typeof ExamCoaching>;

/** An exam the user is preparing for (drives slot-pinned practice + reminders). */
export const ExamPlan = z.object({
  id: z.string(),
  /** Preset id from @pendi/presets (e.g. "exam-cat"). */
  examId: z.string(),
  label: z.string(),
  status: z.enum(["tentative", "confirmed"]).default("tentative"),
  /** The confirmed sitting slot, once known. */
  slot: ExamSlot.optional(),
  examDate: z.iso.date().optional(),
  /** The obligation pursuit this plan tracks (exams are pursuits, not hobbies). */
  pursuitId: z.string().optional(),
  /** The plan's own practice config — preset values only SEED this; the
   *  user's edits live here and win (catalog data goes stale). */
  config: z
    .object({
      /** Candidate sitting windows — practice rotates across these while the
       *  exam is tentative, then locks to the confirmed one. */
      slots: z.array(ExamSlot),
      durationMin: z.number().int().min(15).max(480),
      cadencePerWeek: z.number().int().min(1).max(7),
      /** Explicit training weekdays; when set they gate practice instead of the
       *  cadence spread (the user picks the days). */
      days: z.array(Weekday).min(1).max(7).optional(),
      /** Fixed coaching/tuition classes, when the user takes them — the
       *  self-study practice block is sized/placed around these. */
      coaching: ExamCoaching.optional(),
    })
    .optional(),
  createdAt: z.iso.datetime(),
});
export type ExamPlan = z.infer<typeof ExamPlan>;

/** Create an exam/deadline plan. Two doors, one shape: pass `examId` to
 *  seed from a preset (still overridable field-by-field), or skip it and
 *  describe the exam yourself — the manual form and the LLM tool both
 *  speak exactly this. */
export const CreateExamPlanRequest = z
  .object({
    /** Preset to seed from (optional — custom exams skip it). */
    examId: z.string().optional(),
    /** Exam name ("CAT", "AWS SAA") — required without a preset. */
    label: z.string().min(1).max(80).optional(),
    /** Known exam date (else reminders key off the typical window). */
    examDate: z.iso.date().optional(),
    /** Candidate sitting windows — practice rotates across them until the slot
     *  is confirmed. Takes precedence over slotStart/slotEnd when given. */
    windows: z.array(ExamSlot).min(1).optional(),
    /** Single sitting window (legacy / one-window path) — practice pins here. */
    slotStart: ClockTime.optional(),
    slotEnd: ClockTime.optional(),
    /** Practice session length + cadence; preset/defaults fill the gaps. */
    durationMin: z.number().int().min(15).max(480).optional(),
    cadencePerWeek: z.number().int().min(1).max(7).optional(),
    /** Explicit training weekdays — when set they gate practice instead of the
     *  cadence spread. Omit to let Pendi spread by cadencePerWeek. */
    days: z.array(Weekday).min(1).max(7).optional(),
    /** Fixed coaching/tuition classes, if any — omit when self-study only. */
    coaching: ExamCoaching.optional(),
  })
  .refine((v) => v.examId != null || v.label != null, {
    message: "pass examId or describe the exam (label)",
  });
export type CreateExamPlanRequest = z.infer<typeof CreateExamPlanRequest>;

/** Patch an existing plan — everything stays editable after creation.
 *  `coaching: null` explicitly drops coaching; omitting it leaves it as-is. */
export const UpdateExamPlanRequest = z.object({
  label: z.string().min(1).max(80).optional(),
  examDate: z.iso.date().optional(),
  windows: z.array(ExamSlot).min(1).optional(),
  slotStart: ClockTime.optional(),
  slotEnd: ClockTime.optional(),
  durationMin: z.number().int().min(15).max(480).optional(),
  cadencePerWeek: z.number().int().min(1).max(7).optional(),
  /** Explicit training weekdays (override the cadence spread); `null` clears
   *  them back to the auto-spread, omitting leaves them as-is. */
  days: z.array(Weekday).min(1).max(7).nullable().optional(),
  coaching: ExamCoaching.nullable().optional(),
});
export type UpdateExamPlanRequest = z.infer<typeof UpdateExamPlanRequest>;

export const ConfirmExamPlanRequest = z.object({
  examDate: z.iso.date(),
  slotLabel: z.string(),
});
export type ConfirmExamPlanRequest = z.infer<typeof ConfirmExamPlanRequest>;

/** AI prefill for the exam form (the "✨ Autofill" button). Every field is a
 *  starting point the user reviews and edits — catalog/AI knowledge goes
 *  stale, so the user's word always wins. `aiAvailable: false` means no key is
 *  configured; the manual form and presets carry on unaffected. Coaching is
 *  never guessed — it's the user's own circumstance. */
export const ExamSuggestion = z.object({
  aiAvailable: z.boolean(),
  examDate: z.iso.date().optional(),
  /** Candidate sitting windows the AI looked up — many exams run multiple
   *  shifts; the form fills them all and practice rotates across them. Label
   *  is cosmetic (the form derives its own from the time). */
  windows: z
    .array(
      z.object({
        label: z.string().default(""),
        start: ClockTime,
        end: ClockTime,
      }),
    )
    .optional(),
  /** Single-window fallback (used only when `windows` is absent). */
  slotStart: ClockTime.optional(),
  slotEnd: ClockTime.optional(),
  durationMin: z.number().int().min(15).max(480).optional(),
  cadencePerWeek: z.number().int().min(1).max(7).optional(),
  note: z.string().max(280).optional(),
});
export type ExamSuggestion = z.infer<typeof ExamSuggestion>;

/** Request for AI exam prefill — just the exam name/description. */
export const SuggestExamRequest = z.object({
  label: z.string().min(1).max(80),
});
export type SuggestExamRequest = z.infer<typeof SuggestExamRequest>;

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

// ── Moderation: blocking & reporting ─────────────────────────────────────────
// Pendi serves a teen audience; per the Play content-rating declarations users
// can block others and report users/content, and staff moderate via the admin
// console.

/** What a report is about. */
export const ReportTargetKind = z.enum(["message", "user", "circle"]);
export type ReportTargetKind = z.infer<typeof ReportTargetKind>;

/** Why something is being reported (maps to a fixed, auditable taxonomy). */
export const ReportReason = z.enum([
  "spam",
  "harassment",
  "hate",
  "sexual",
  "violence",
  "self_harm",
  "personal_info",
  "other",
]);
export type ReportReason = z.infer<typeof ReportReason>;

export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  spam: "Spam or scam",
  harassment: "Harassment or bullying",
  hate: "Hate speech",
  sexual: "Sexual or explicit content",
  violence: "Violence or threats",
  self_harm: "Self-harm",
  personal_info: "Sharing personal information",
  other: "Something else",
};

/** Create a report (user-facing). `conversation` carries context for messages. */
export const CreateReportRequest = z.object({
  kind: ReportTargetKind,
  targetId: z.string().min(1),
  conversation: z.string().optional(),
  reason: ReportReason,
  note: z.string().max(1000).optional(),
});
export type CreateReportRequest = z.infer<typeof CreateReportRequest>;

/** Moderation lifecycle of a report (admin-driven). */
export const ReportStatus = z.enum([
  "open",
  "reviewing",
  "resolved",
  "dismissed",
]);
export type ReportStatus = z.infer<typeof ReportStatus>;

/** The list of accounts the current user has blocked. */
export const BlockedUser = z.object({
  user: PublicUser,
  createdAt: z.string(),
});
export type BlockedUser = z.infer<typeof BlockedUser>;

// ── Media uploads (S3, presigned) ────────────────────────────────────────────
// All user media (avatars, story photos/videos) lives in PRIVATE S3 storage.
// Clients upload directly to S3 with a presigned PUT, then call finalize;
// downloads are short-lived presigned GET URLs the API mints only after an
// access check. The limits below are the single source of truth shared by the
// API (validation) and the client (pre-flight + pickers).

/** Avatars: small, common web image types only. */
export const AVATAR_MIME = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024; // 2 MB

/** Ask the API for a presigned upload. `size` is the exact byte length; `sha256`
 *  (lowercase hex) is optional — when present it's bound into the signature and
 *  re-checked on finalize. */
export const PresignUploadRequest = z.object({
  contentType: z.string().min(1),
  size: z.number().int().positive(),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});
export type PresignUploadRequest = z.infer<typeof PresignUploadRequest>;

/** Where + how to PUT the bytes. `requiredHeaders` MUST be sent verbatim on the
 *  PUT or the signature won't validate. */
export const PresignedUpload = z.object({
  key: z.string(),
  uploadUrl: z.url(),
  requiredHeaders: z.record(z.string(), z.string()),
  expiresAt: z.iso.datetime(),
});
export type PresignedUpload = z.infer<typeof PresignedUpload>;

/** Confirm an upload landed — the server HEADs the object, checks size, and
 *  promotes the staged record to live. */
export const FinalizeUploadRequest = z.object({ key: z.string().min(1) });
export type FinalizeUploadRequest = z.infer<typeof FinalizeUploadRequest>;

/** A resolved avatar: either a presigned S3 GET URL (`kind: "s3"`, has
 *  `expiresAt`) or a provider CDN URL synced from a linked OAuth account
 *  (`kind: "url"`). Both are usable directly in `<img src>`. */
export const AvatarUrlResponse = z.object({
  kind: z.enum(["s3", "url"]),
  url: z.string(),
  expiresAt: z.iso.datetime().optional(),
});
export type AvatarUrlResponse = z.infer<typeof AvatarUrlResponse>;

// ── Stories (ephemeral 24h photo/video, per-story audience ACL) ──────────────
// A story is a photo or short video that's visible for 24h to an audience the
// creator picks per post: all friends, specific circles, and/or specific
// friends. Media is private S3 (presigned upload + presigned GET). Viewing is
// authorized by resolving the audience against the viewer.

/** Allowed story media. Images render as <img>, video/mp4 as <video>. */
export const STORY_IMAGE_MIME = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export const STORY_VIDEO_MIME = ["video/mp4"] as const;
export const STORY_MIME = [...STORY_IMAGE_MIME, ...STORY_VIDEO_MIME] as const;
export const STORY_MAX_BYTES = 50 * 1024 * 1024; // 50 MB
export const STORY_MAX_VIDEO_SECONDS = 60;
export const STORY_CAPTION_MAX = 280;
/** Stories are visible for 24h after publishing. */
export const STORY_WINDOW_MS = 24 * 60 * 60 * 1000;

export const StoryMime = z.enum([
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
]);
export type StoryMime = z.infer<typeof StoryMime>;

export const StoryKind = z.enum(["image", "video"]);
export type StoryKind = z.infer<typeof StoryKind>;

/** Per-story audience. At least one selector must be set; `circleIds`/`userIds`
 *  are validated server-side against the creator's real circles/friends. */
export const StoryAudience = z
  .object({
    allFriends: z.boolean().default(false),
    circleIds: z.array(z.string()).default([]),
    userIds: z.array(z.string()).default([]),
  })
  .refine(
    (a) => a.allFriends || a.circleIds.length > 0 || a.userIds.length > 0,
    { message: "Choose who can see this story" },
  );
export type StoryAudience = z.infer<typeof StoryAudience>;

/** Request a presigned upload for a story's media. */
export const CreateStoryPresignRequest = z.object({
  contentType: StoryMime,
  size: z.number().int().positive().max(STORY_MAX_BYTES),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});
export type CreateStoryPresignRequest = z.infer<
  typeof CreateStoryPresignRequest
>;

/** Presign response — the upload target plus the draft story id to finalize. */
export const StoryPresignResponse = PresignedUpload.extend({
  storyId: z.string(),
});
export type StoryPresignResponse = z.infer<typeof StoryPresignResponse>;

/** Publish a story after its media uploaded: metadata + caption + audience. */
export const FinalizeStoryRequest = z.object({
  storyId: z.string(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  durationSeconds: z
    .number()
    .positive()
    .max(STORY_MAX_VIDEO_SECONDS)
    .optional(),
  caption: z.string().trim().max(STORY_CAPTION_MAX).optional(),
  audience: StoryAudience,
});
export type FinalizeStoryRequest = z.infer<typeof FinalizeStoryRequest>;

/** One viewable slide — the server mints `mediaUrl` (presigned GET) post-ACL. */
export const StorySlide = z.object({
  id: z.string(),
  kind: StoryKind,
  mediaUrl: z.url(),
  mimeType: StoryMime,
  width: z.number().optional(),
  height: z.number().optional(),
  durationSeconds: z.number().optional(),
  caption: z.string().optional(),
  publishedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  seen: z.boolean(),
});
export type StorySlide = z.infer<typeof StorySlide>;

/** The feed, grouped by author (slides oldest→newest within a group). */
export const StoryGroup = z.object({
  author: PublicUser,
  slides: z.array(StorySlide),
  hasUnseen: z.boolean(),
  latestAt: z.iso.datetime(),
});
export type StoryGroup = z.infer<typeof StoryGroup>;

export const StoryFeed = z.array(StoryGroup);
export type StoryFeed = z.infer<typeof StoryFeed>;

/** Your own active story slides, each with a viewer count. */
export const MyStorySlide = StorySlide.extend({
  viewerCount: z.number().int().nonnegative(),
});
export type MyStorySlide = z.infer<typeof MyStorySlide>;

export const MyStory = z.object({ slides: z.array(MyStorySlide) });
export type MyStory = z.infer<typeof MyStory>;

// ── Push notifications (multi-device: FCM / APNs / Web Push) ──────────────────
// One user can register many devices; a notification broadcasts to all of them.
// fcm = Android, apns = iOS, webpush = browser (VAPID + service worker). Each
// transport is independent and optional (gated by server env). Stale tokens are
// pruned automatically on a permanent send failure.

export const PushTransport = z.enum(["fcm", "apns", "webpush"]);
export type PushTransport = z.infer<typeof PushTransport>;

export const DevicePlatform = z.enum(["android", "ios", "web", "desktop"]);
export type DevicePlatform = z.infer<typeof DevicePlatform>;

/** A Web Push subscription (endpoint + the two keys the browser exposes). */
export const WebPushSubscription = z.object({
  endpoint: z.url(),
  p256dh: z.string(),
  auth: z.string(),
});
export type WebPushSubscription = z.infer<typeof WebPushSubscription>;

/** Register/refresh a device for push. fcm/apns carry `token`; webpush carries
 *  `subscription`. Idempotent server-side (keyed by token/endpoint). */
export const RegisterDeviceRequest = z
  .object({
    transport: PushTransport,
    platform: DevicePlatform,
    deviceId: z.string().optional(),
    token: z.string().optional(),
    subscription: WebPushSubscription.optional(),
  })
  .refine((v) => (v.transport === "webpush" ? !!v.subscription : !!v.token), {
    message: "token required for fcm/apns; subscription required for webpush",
  });
export type RegisterDeviceRequest = z.infer<typeof RegisterDeviceRequest>;

/** Drop a device (logout / unsubscribe). fcm/apns pass `token`, webpush `endpoint`. */
export const UnregisterDeviceRequest = z
  .object({
    token: z.string().optional(),
    endpoint: z.string().optional(),
  })
  .refine((v) => !!v.token || !!v.endpoint, {
    message: "token or endpoint required",
  });
export type UnregisterDeviceRequest = z.infer<typeof UnregisterDeviceRequest>;

/** What a user can be notified about (per-category opt-out, default on). */
export const NotificationCategory = z.enum([
  "messages",
  "friendRequests",
  "circleInvites",
  "stories",
]);
export type NotificationCategory = z.infer<typeof NotificationCategory>;

export const NotificationPrefs = z.object({
  messages: z.boolean().default(true),
  friendRequests: z.boolean().default(true),
  circleInvites: z.boolean().default(true),
  stories: z.boolean().default(true),
});
export type NotificationPrefs = z.infer<typeof NotificationPrefs>;

/** The web-subscribe flow needs the server's VAPID public key (null = web push
 *  disabled on this server). */
export const VapidKeyResponse = z.object({ publicKey: z.string().nullable() });
export type VapidKeyResponse = z.infer<typeof VapidKeyResponse>;

/** Public support/community config (admin-managed). A field is absent when it's
 *  unset or disabled — the app then shows nothing for it. */
export const SupportConfig = z.object({
  /** A Discord invite URL to surface on the About / support page. */
  discordUrl: z.string().optional(),
});
export type SupportConfig = z.infer<typeof SupportConfig>;

/** Deep-link payload carried with a push (all values are strings — FCM/APNs/Web
 *  Push only allow string data). Drives tap routing on every client. */
export const PushNotificationData = z.object({
  kind: z.enum([
    "message",
    "friendRequest",
    "friendAccepted",
    "circleInvite",
    "story",
  ]),
  conversationId: z.string().optional(),
  circleId: z.string().optional(),
  actorId: z.string().optional(),
  storyId: z.string().optional(),
  collapseKey: z.string().optional(),
});
export type PushNotificationData = z.infer<typeof PushNotificationData>;

/** A lightweight in-app notification record (audit + future inbox UI). */
export const InAppNotification = z.object({
  id: z.string(),
  type: z.string(),
  title: z.string(),
  body: z.string(),
  data: z.record(z.string(), z.string()).optional(),
  createdAt: z.iso.datetime(),
  readAt: z.iso.datetime().optional(),
});
export type InAppNotification = z.infer<typeof InAppNotification>;
