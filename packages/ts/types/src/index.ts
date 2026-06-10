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

/** An interest/hobby and how often the user wants it in their days. */
export const Interest = z.object({
  label: z.string().min(1),
  cadencePerWeek: z.number().int().min(0).max(21).default(2),
});
export type Interest = z.infer<typeof Interest>;

/** Everything captured at onboarding. Lives server-side (web) or locally (native). */
export const OnboardingProfile = z.object({
  name: z.string().min(1),
  age: z.number().int().min(13).max(120),
  sex: Sex,
  wake: ClockTime,
  sleep: ClockTime,
  amenities: z.array(z.string().min(1)).default([]),
  interests: z.array(Interest).default([]),
  location: GeoLocation,
  cycle: CycleInfo.optional(),
});
export type OnboardingProfile = z.infer<typeof OnboardingProfile>;

// ── Plans, blocks, energy ────────────────────────────────────────────────────

/** A single planned block within a day. */
export const PlanBlock = z.object({
  id: z.string(),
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
export const WeatherSummary = z.object({
  tempC: z.number(),
  code: z.number().int(),
  label: z.string(),
  isDaylight: z.boolean().optional(),
  /** Local "HH:MM" sunrise/sunset for the day, when known. */
  sunrise: z.string().optional(),
  sunset: z.string().optional(),
});
export type WeatherSummary = z.infer<typeof WeatherSummary>;

/** A generated day: greeting, weather, the predicted energy curve, and blocks. */
export const GeneratedDayPlan = z.object({
  date: z.iso.date(),
  intro: z.string(),
  weather: WeatherSummary.optional(),
  /** Ideal number of distinct activity events for this day (docs/ENERGY_MODEL.md §5). */
  targetEvents: z.number().int().min(1).default(7),
  energyCurve: z.array(EnergyPoint).default([]),
  blocks: z.array(PlanBlock).default([]),
});
export type GeneratedDayPlan = z.infer<typeof GeneratedDayPlan>;

/** One past recommendation, fed back so the cadence model can vary interests. */
export const PlanHistoryEntry = z.object({
  date: z.iso.date(),
  interest: z.string().optional(),
  activityType: ActivityType.optional(),
});
export type PlanHistoryEntry = z.infer<typeof PlanHistoryEntry>;

/** Request body for POST /plans/generate. */
export const GenerateDayPlanRequest = z.object({
  profile: OnboardingProfile,
  date: z.iso.date(),
  history: z.array(PlanHistoryEntry).default([]),
});
export type GenerateDayPlanRequest = z.infer<typeof GenerateDayPlanRequest>;

/** A persisted day's plan, tuned to the user. */
export const DayPlan = z.object({
  id: z.string(),
  userId: z.string(),
  date: z.iso.date(),
  blocks: z.array(PlanBlock).default([]),
});
export type DayPlan = z.infer<typeof DayPlan>;
