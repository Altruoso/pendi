import {
  type CalendarDate,
  getLocalTimeZone,
  parseDate,
  today,
} from "@internationalized/date";
import { z } from "zod";

// Framework-agnostic clock/duration/date formatters, reachable by @pendi/ui
// (which can't depend on app-core). See ./format.ts.
export * from "./format.js";

// Median/MAD statistics — the one answer to "what is typical here, and who is
// far from it", shared by whoever computes a comparison and whoever draws it.
// See ./robust-stats.ts.
export * from "./robust-stats.js";

// One sentence per bound, said in Pendi's voice instead of zod's, living beside
// the rules it voices so both client packages can read it and neither has to
// hand-write a message onto every `.max()`. Installed by the client shells at
// boot (`installFormVoice`); the API leaves it off and keeps zod's precision in
// its logs. See ./form-voice.ts.
export * from "./form-voice.js";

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
const NatureTags = z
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
  /** "Keep me signed in": true → a long (30-day) session, false → a short
   *  (7-day) one. Defaults on — gentler for a daily-use companion. */
  rememberMe: z.boolean().default(true),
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
  github: z.boolean(),
  apple: z.boolean(),
  /** Whether this server requires a verified email before it grants a session
   *  (production, or REQUIRE_EMAIL_VERIFICATION=true). Lets the app show a
   *  "verify your email" nudge only where verification actually applies, so dev
   *  builds (verification off) never nag. */
  emailVerificationRequired: z.boolean(),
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
  /** How this commitment sits with them — see {@link TaskAppeal}. A dreaded
   *  coaching class is still mandatory, but it's hard to enter (extra lead-in,
   *  a scaffold) and fast to leave (no reset period after). */
  appeal: TaskAppeal.optional(),
  /**
   * How many of this commitment's minutes are actually penetrable — the part
   * that is not meetings, teaching, or being on a shop floor. The ceiling for
   * everything placed INSIDE it: paired `during` project work, time slices,
   * focused work of any kind.
   *
   * This is a property of the container that its slices cannot express. Without
   * it the only available clamp is the commitment's whole span, which says an
   * eight-hour job can absorb eight hours of side-project work and that every
   * meeting in it vanishes.
   *
   * Unset means unknown, not zero — the engine falls back to the span it always
   * used, so no existing commitment changes behaviour by gaining this field.
   *
   * **Zero is legal and means something: nothing may be placed inside.** A
   * shift with no penetrable minutes is a real answer, not a missing one. The
   * engine must SHORT-CIRCUIT on it rather than clamp to it — feeding 0 into
   * the budget makes `capacityFill`'s remaining total stop decreasing (it
   * spins to the 10,000-day guard), and `remaining / budget` becomes `0/0`,
   * which sorts as NaN. Treat `headspaceMin === 0` as "this container hosts no
   * work", place nothing `during` it, and never divide by it.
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
 * A slice is NET-ZERO on the calendar by construction. It subdivides time the
 * person already gave; it never invents evening hours for work they are
 * already sitting in a building for.
 *
 * **What this is NOT.** It does not replace `Project.commitment`. That pairing
 * carries a distinction a slice cannot express — `around` means "same calendar
 * and context, but the work happens in ordinary free time", and the
 * container/target relation here always means INSIDE (docs/PROJECTS.md
 * §"Commitment projects": the distinction is physical, not stylistic). The two
 * coexist, and where both describe the same project on the same container the
 * slice is the finer statement and wins on minutes; `Commitment.headspaceMin`
 * remains the ceiling both are clamped to.
 */
export const TimeSlice = z.object({
  id: z.string(),
  /** Persisted rows must ALSO carry a top-level `containerId` mirroring
   *  `container.id`, and a `user`.
   *
   *  Two separate requirements, both learned the hard way. The flat column
   *  follows `project_step`, which stores a top-level `projectId` beside its
   *  object. And the composite index MUST be named `<table>_user_<col>`:
   *  SurrealDB's planner picks between candidate indexes by NAME ORDER, so a
   *  composite sorting before the single-column `<table>_user` is silently
   *  never chosen and every read becomes a scan of the user's whole table.
   *  `pursuit_user_media` has always worked for precisely that reason. */
  container: TimeSliceContainer,
  target: TimeSliceTarget,
  /** Renames the target in the timeline. Applies to REFERENCE targets only;
   *  an `open` slice carries its name on the target and this field is ignored
   *  for it rather than competing with it. */
  label: z.string().max(80).optional(),
  /** Minutes of the container's time this slice takes, per day it runs.
   *
   *  Where the target is a project, this and `Project.dailyBudgetMin` describe
   *  the SAME number from two directions. The slice is the more specific
   *  statement and wins for the days it covers; the project's own budget
   *  governs every other day. They are alternatives, never summed — and both
   *  are clamped by `Commitment.headspaceMin`. Surface one control, not two. */
  minutesPerDay: z.number().int().min(5).max(1440),
  /** Narrows the container's own days — never widens them. Unset = every day
   *  the container runs; an empty array would say the same thing far less
   *  clearly, so it is rejected. */
  days: z.array(Weekday).min(1).optional(),
  /** Whose time this is, and what character it has. Defaults from the
   *  container and stays user-overridable.
   *
   *  Load-bearing, not decorative: an `open` slice has no target entity to
   *  inherit a register from, so without this the engine's only options are to
   *  guess from the container or read the label text — and inferring the
   *  work/leisure register from the activity is the one move the evidence
   *  directly forbids (docs/WELLBEING_EVIDENCE.md §3). */
  natures: z.array(NatureTag).optional(),
  /** Manual ordering within the container (drag). */
  sortOrder: z.number().int().min(0).optional(),
  archived: z.boolean().default(false),
  createdAt: z.iso.datetime(),
});
export type TimeSlice = z.infer<typeof TimeSlice>;

/**
 * The create/update contract for a slice — and, because `AI.md` requires every
 * LLM tool to accept input that maps 1:1 to the manual form's fields, the
 * shared shape the form and the tool both speak. Deriving them here rather
 * than letting each surface invent its own is what stops the two paths
 * drifting apart.
 */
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
  /** Nullable for the same reason as {@link UpdateProjectCadenceRequest}'s
   *  window: unset means "every day the container runs", and a merge cannot
   *  reach that state from a narrowed one without an explicit erase. */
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
  /** Nature tags — the user's reading of this practice (never assumed:
   *  leetcode is work for most, leisure for some madlads). Unset → a
   *  mechanical default from the category, shown in the form. */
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
 * What a break IS — the only thing that changes how the engine treats it.
 *  - `meal` carries the circadian food rules (eat near waking, finish well
 *    before bed, the midday one anchors the afternoon);
 *  - `drink` can carry caffeine, which the energy curve reads;
 *  - `pause` is every other reason to step away — a smoke, fresh air, a
 *    stretch. Deliberately unnamed as to substance: the label is the user's.
 * Anything not a meal is placed and protected exactly the same way; none of
 * them is treated as less legitimate than the others.
 */
export const BreakKind = z.enum(["meal", "drink", "pause"]);
export type BreakKind = z.infer<typeof BreakKind>;

/** Where in the day an un-timed break belongs; the engine places it there. */
export const BreakAnchor = z.enum(["morning", "midday", "evening"]);
export type BreakAnchor = z.infer<typeof BreakAnchor>;

/**
 * One recurring break in the day. Breakfast, lunch and dinner are just the
 * three the engine seeds — they hold no privileged position in the shape, so
 * an 11am coffee or a 4pm tea is the same kind of thing, saved the same way,
 * and adding one costs no schema change.
 */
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
  // These are the three meal anchors as they were stored before breaks
  // existed. Zod strips unknown keys, so dropping them from the schema would
  // destroy a stored profile the first time it was parsed — before anything
  // had a chance to migrate it. `essentialsToBreaks` folds them in on read;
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
 * agrees. Already migrated → returned as-is. Otherwise the legacy meal
 * anchors are folded in (times and skips preserved), and a profile that never
 * set anything gets the seeded three. Pure and idempotent: safe to call on
 * every read, which is exactly how it's used.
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
 * A generically framed peak-focus window ("my mornings", "after coffee") —
 * NOT medical, never assumes a substance. Feeds a bounded boost-then-taper
 * kernel on the energy curve (docs/ATTENTION_STYLE.md) so demanding work is
 * routed into the window and the post-window taper is protected.
 */
export const FocusWindow = z.object({
  start: ClockTime,
  durationMin: z.number().int().min(30).max(600),
});
export type FocusWindow = z.infer<typeof FocusWindow>;

/**
 * Attention style — how someone tends to work (docs/ATTENTION_STYLE.md).
 * A set of functional, self-described dials that act as engine *modifiers*,
 * mirroring the `personality` precedent: opt-in, never a diagnosis, never
 * named back to the user. Every field optional; **absent = exactly today's
 * behavior**, so existing profiles are untouched. Dials may change placement
 * and what-counts-as-restorative, but never add pressure (no new targets to
 * miss, no streaks, no red states).
 */
export const FocusStyle = z.object({
  /** Task initiation cost. `hard` turns on activation scaffolding: tiny first
   *  steps + if-then plans (Gollwitzer & Sheeran 2006; Gawrilow & Gollwitzer
   *  2008 in ADHD) and anchoring hard-to-start work after engaging blocks
   *  (temptation bundling, Milkman 2014). */
  activation: z.enum(["easy", "hard"]).optional(),
  /** Disengagement. `sticky` adds transition buffers after high-interest
   *  blocks and protects downstream meals/movement/wind-down from overrun
   *  (hyperfocus; Ashinoff & Abu-Akel 2021). Cues stay soft, never alarms. */
  disengagement: z.enum(["easy", "sticky"]).optional(),
  /** What restores. `engaged` lets mastery/control-flavored activity count as
   *  restorative you-time, not only quiet minutes (Sonnentag & Fritz 2007's
   *  mastery/control recovery experiences; optimal stimulation, Zentall). */
  recharge: z.enum(["quiet", "engaged"]).optional(),
  /** Day shape: `shorter-varied` = more, shorter, interleaved events;
   *  `fewer-longer` = fewer consolidated immersive blocks. Drives the event
   *  budget (docs/ENERGY_MODEL.md §5). */
  loadShape: z.enum(["fewer-longer", "shorter-varied"]).optional(),
  /** Time sense. `optimistic` pads estimates and transitions (planning
   *  fallacy, Buehler 1994; time reproduction deficits in ADHD). */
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
  // 13+ floor: COPPA's "child" line. Pendi targets a teen+ (student) audience
  // and does not knowingly serve under-13s, so it avoids COPPA verifiable
  // parental consent. Enforced server-side via this schema. A DERIVED MIRROR of
  // `dob` when that's set (kept fresh at the data boundary); the raw stored value
  // is the fallback for pre-DOB profiles.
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
  /** Pendi's OWN evolving read of the user (narrative + notes it authors from
   *  conversation) — NOT the user's `bio`. AI-written, user-editable, never a
   *  diagnosis. Surfaced to the model each turn so it doesn't re-ask what it
   *  already knows. See {@link Understanding}. */
  understanding: Understanding.optional(),
  /** Did the user FINISH the onboarding wizard? The row can exist before the
   *  wizard is done — the chat-fill accelerator saves it early so the AI has a
   *  profile to write to — so mere existence must NOT count as onboarded. The
   *  final "Finish" step sets this true; an early save sets it false; the app
   *  gate treats `false` (and only false) as "still onboarding". Legacy
   *  profiles have it undefined and are grandfathered as complete. */
  onboardingComplete: z.boolean().optional(),
});
export type OnboardingProfile = z.infer<typeof OnboardingProfile>;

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
/**
 * The things it's worth having stopped by a certain hour, derived from when
 * this person actually sleeps. A KEYED LIST rather than a field per habit:
 * adding "screens" or "alcohol" later should be a new value, not a new column.
 */
export const DayCutoffKind = z.enum(["caffeine", "heavy-meal"]);
export type DayCutoffKind = z.infer<typeof DayCutoffKind>;

/**
 * A soft line on the day: after `at`, this is worth avoiding to sleep well.
 * A marker and nothing more — Pendi never blocks, moves or scolds; the user
 * crosses it whenever they like, and the point is only that they can see it.
 */
export const DayCutoff = z.object({
  kind: DayCutoffKind,
  /** Local "HH:MM" this becomes worth avoiding. */
  at: ClockTime,
  /** Short label for the timeline marker ("Last coffee"). */
  label: z.string(),
  /** One line of why, in the user's own terms — the marker is only useful if
   *  it can be argued with, and that needs the reason attached. */
  note: z.string(),
});
export type DayCutoff = z.infer<typeof DayCutoff>;

/**
 * What kind of clash this is. An ENUM so a new kind is a value, not a schema
 * change — the resolution surface switches on it and nothing else needs to move.
 */
export const PlanConflictKind = z.enum([
  /** Two things Pendi cannot move sit on the same minutes. The user has to
   *  decide, because Pendi shuffling either one would be rewriting a
   *  commitment it does not own. */
  "double_booked",
  /** Two IMPORTED events that look like the same real meeting arriving from
   *  two connected calendars, but whose foreign UIDs differ so they could not
   *  be merged automatically. Pendi asks; it never merges on a guess. */
  "suspected_duplicate",
]);
export type PlanConflictKind = z.infer<typeof PlanConflictKind>;

/**
 * A clash the day cannot resolve on its own.
 *
 * Deliberately NOT a repair instruction: Pendi surfaces the collision and the
 * user decides. Overlapping blocks are a supported rendering (the timeline packs
 * them side by side), so this type is about SEMANTICS — "these two genuinely
 * fight" — not about layout.
 */
/**
 * Separator between the uids in a {@link PlanConflict.id}.
 *
 * Exported and pinned because that id becomes the PERSISTED
 * `plan_conflict_decision.key`: changing it after release orphans every decision
 * a user has ever made, and they start being asked about clashes they already
 * settled.
 *
 * Engine-generated uids cannot contain it — they are slugs (`goal-<label>`,
 * `commit-<label>-<i>`, `extcal-<hash>`) run through charset filters. But
 * `RecurringBlock.uid` and `DayOverride.uid` are bare strings a CLIENT supplies,
 * so a uid holding a literal `|` would make `["a|b", "c"]` and `["a", "b|c"]`
 * produce the same id — one stored decision silently answering two different
 * clashes. Always build ids with {@link planConflictId}, which escapes it.
 */
export const PLAN_CONFLICT_UID_SEPARATOR = "|";

/**
 * The canonical {@link PlanConflict.id} for a kind and a set of block uids.
 *
 * One implementation, because this value is persisted: two tracks deriving it
 * independently is how the same clash ends up with two keys. Sorts (identity
 * must not depend on the order the placer emitted blocks in) and percent-escapes
 * the separator so the join is unambiguous for any uid a client can send.
 */
export function planConflictId(
  kind: PlanConflictKind,
  blockUids: readonly string[],
): string {
  // Sort RAW, escape after — deliberately in that order. Sorting the escaped
  // forms orders `["a|", "ab"]` differently from the same array sorted raw, so
  // `PlanConflict.blockUids` (which callers sort raw) would disagree with the
  // order encoded in the id, and every caller would have to re-derive the
  // canonical order differently. Escaping is injective per element and the
  // separator cannot survive it, so the join is unambiguous either way; only the
  // ordering differs, and matching the caller's is the useful choice.
  const parts = [...blockUids].sort().map((u) =>
    // `%` BEFORE `|`, or a uid holding a literal `%7C` would decode into a
    // separator and reopen the collision one level down.
    u.replaceAll("%", "%25").replaceAll(PLAN_CONFLICT_UID_SEPARATOR, "%7C"),
  );
  return `${kind}:${parts.join(PLAN_CONFLICT_UID_SEPARATOR)}`;
}

export const PlanConflict = z.object({
  /** Built by {@link planConflictId}. Stable across regenerations of the same
   *  day AND across days for a recurring clash, so a decision taken once keeps
   *  matching instead of re-asking every morning. */
  id: z.string(),
  kind: PlanConflictKind,
  /** The clashing blocks' uids, SORTED — identity must not depend on the order
   *  the placer happened to emit them in. */
  blockUids: z.array(z.string()).min(2),
  /**
   * The overlapping span in WAKE-UNFOLDED minutes from midnight of the plan's
   * date: a day that runs past midnight keeps counting rather than wrapping, so
   * a night owl's 00:30 reads as 1470, not 30. `overlapEndMin` may therefore
   * exceed 1440, and an end of exactly 1440 means midnight (ends are exclusive).
   *
   * This frame and not clock-minutes, because it is the only one that can
   * express the answer. Every engine consumer of `PlanBlock.end` already
   * un-folds it on the way in (`unfold(minutesOfISO(b.end))` in `resolve-day`,
   * `schedule`, `projects`), and the repo's one overlap helper (`time.ts`
   * `overlaps`) is defined on unfolded minutes — so a detector is necessarily
   * written here. Folding back to 0–1439 before emitting is LOSSY: a 23:00→00:30
   * against 23:45→01:00 overlaps on [1425, 1470], which folds to a start of 1425
   * and an end of 30 — an inverted range that no bound on the individual fields
   * can catch. The renderer folds for display; the data stays lossless.
   *
   * Bounded at 2879 (two days of minutes less one), which no single day's
   * placement can exceed. Use {@link isValidConflictSpan} for the ordering
   * invariant — it is a free predicate rather than a `.refine()` because a
   * refinement on an entity schema makes `.omit()`/`.partial()` throw at module
   * evaluation.
   */
  overlapStartMin: z.number().int().min(0).max(2879),
  overlapEndMin: z.number().int().min(0).max(2879),
});
export type PlanConflict = z.infer<typeof PlanConflict>;

/**
 * Is this conflict's span coherent — a real, non-empty stretch of time?
 *
 * A free predicate, NOT a `.refine()` on {@link PlanConflict}: a refinement on
 * an entity schema makes `.omit()` and `.partial()` throw at module evaluation,
 * which takes the API down at import and is invisible to `tsc`.
 *
 * The failure this catches is an end that was folded back into clock-minutes
 * while its start was not, which reads as an overlap that ends before it begins.
 */
export const isValidConflictSpan = (c: {
  overlapStartMin: number;
  overlapEndMin: number;
}): boolean => c.overlapEndMin > c.overlapStartMin;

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
  /**
   * Clashes the day could not resolve on its own, awaiting the user's call.
   *
   * Distinct from `conflictNotes` above, which is prose ABOUT repairs the engine
   * already made. This is structured, points at specific blocks, and is
   * deliberately un-repaired.
   *
   * ABSENT MEANS "the conflict pass did not run", NOT "no conflicts". An empty
   * array means it ran and found none. The two are genuinely different — a plan
   * from a path that predates the pass (a cached day, an offline generation
   * before the engine track lands) must not claim a clean bill of health — which
   * is why this is `.optional()` rather than mirroring the `.default([])` on
   * `conflictNotes` directly above. A default would erase that distinction, and
   * would also make the field REQUIRED on the inferred output type, breaking
   * every construction site (CLAUDE.md, foundation wave).
   *
   * So: render nothing when absent, render nothing when empty, and never infer
   * "this day is fine" from either.
   */
  conflicts: z.array(PlanConflict).optional(),
  /** Soft "prefer not to, after this" lines, derived from tonight's sleep. */
  cutoffs: z.array(DayCutoff).default([]),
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
  /** Caffeine this block delivers, mg — carried through to the day's blocks,
   *  where the energy curve reads it (§3b). */
  caffeineMg: z.number().int().min(0).max(600).optional(),
  /** Nature tags carried from whatever seeded this block (commitment, goal,
   *  pursuit) — the balance lens reads these, the kind stays the budget. */
  natures: z.array(NatureTag).optional(),
  /** How this task sits with the person — see {@link TaskAppeal}. */
  appeal: TaskAppeal.optional(),
  /** Ask for a nudge shortly before this block starts. Per-block opt-IN on top
   *  of the `planBlocks` category, which is itself off by default: a blanket
   *  "tell me about every block" is a taskmaster, so the user marks the few
   *  things they actually want a hand remembering. Absent/false = silent. */
  notifyAtStart: z.boolean().optional(),
  /** Minutes of head start for that nudge. Absent = {@link DEFAULT_NOTIFY_LEAD_MIN}. */
  notifyLeadMin: z.number().int().min(0).max(120).optional(),
  /**
   * Which connected calendar(s) seeded this block. Present only on the
   * IN-MEMORY masters synthesized from imported events while a day resolves; a
   * stored recurring master is always Pendi's own, and `ScheduleRepository`
   * strips this on write to keep that true even when a client sends one.
   *
   * It exists on this hop because the engine rebuilds a `RecurringBlock` from an
   * override patch before turning it into a `PlanBlock`, so provenance would
   * otherwise be dropped in the middle of the chain.
   *
   * `toPlanBlock` reads it and both of its callers set it — the `add` path from
   * the patch, the recurring path from the merged master. Neither spreads, so a
   * new field-by-field construction has to name `origin` or it will drop it in
   * silence; the field is optional at every hop, so `tsc` will not object.
   */
  origin: BlockOrigin.optional(),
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
    /** How the task sits with them (`null` clears back to neutral). */
    appeal: TaskAppeal.nullable(),
    /** Per-block nudge opt-in for THIS day (see `RecurringBlock.notifyAtStart`).
     *  Setting it on a `modify` marks just today's instance, leaving the
     *  recurring master silent — "remind me about today's dentist" without
     *  signing up for every Tuesday. */
    notifyAtStart: z.boolean(),
    /** Minutes of head start for that nudge. */
    notifyLeadMin: z.number().int().min(0).max(120),
    /**
     * Which connected calendar(s) an imported event came from. Set only on the
     * IN-MEMORY `add` overrides the importer synthesizes; `OverrideRepository`
     * strips it on write, because a row the user saved is theirs by definition
     * and a stored calendar name would outlive the source being renamed or
     * deleted.
     *
     * This is the choke point — every external event becomes a block through an
     * `OverridePatch` — so without it here provenance cannot reach the timeline
     * at all. `externalEventAnchors` mints it (one entry per calendar that
     * delivered the meeting) and the engine's `add` path carries it onto the
     * block. See `RecurringBlock.origin` for the hop in between.
     */
    origin: BlockOrigin,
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

/**
 * What the user decided about a clash. All three are PERMANENT — they are
 * statements about the pair, not about one date, so a recurring clash stops
 * asking after the first answer.
 *
 * "Hide this one just for today" is deliberately NOT here: that is an ordinary
 * `exclude` override and already exists. Keeping it out means this table never
 * becomes a second, parallel way to change a day.
 */
export const PlanConflictResolution = z.enum([
  /** Keep both, stop flagging it. The user looked and decided the overlap is
   *  fine — two things they intend to do at once, or one they will sort out
   *  in the moment. */
  "accepted",
  /** These two imported events ARE the same real meeting. Future generations
   *  fold them into one block carrying both sources. */
  "merged",
  /** They look alike but are genuinely different meetings. Never ask again. */
  "distinct",
]);
export type PlanConflictResolution = z.infer<typeof PlanConflictResolution>;

/**
 * A user's standing answer to one clash.
 *
 * `key` IS the identity — it is the {@link PlanConflict.id} being answered, and
 * the record is stored under `[user, key]`. There is deliberately no separate
 * `id`: a second field carrying the same value is one more thing every writer
 * has to remember to keep in sync, and nothing here needs a surrogate.
 */
export const PlanConflictDecision = z.object({
  /** The {@link PlanConflict.id} this answers — unique per user. */
  key: z.string().min(1),
  resolution: PlanConflictResolution,
  createdAt: z.iso.datetime(),
});
export type PlanConflictDecision = z.infer<typeof PlanConflictDecision>;

/**
 * Input to record a decision (server assigns id + createdAt).
 *
 * The shared contract between the resolution sheet and its LLM tool: both send
 * exactly this, so the manual path and the assisted path cannot drift ("AI is a
 * feature, never a gate" — every tool maps 1:1 to a form the user can drive
 * themselves).
 */
export const SavePlanConflictDecisionRequest = z.object({
  key: z.string().min(1),
  resolution: PlanConflictResolution,
});
export type SavePlanConflictDecisionRequest = z.infer<
  typeof SavePlanConflictDecisionRequest
>;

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
  /** Minutes since the user's local midnight, sent ONLY when `date` is their
   *  current day — floors engine-suggested placements so a regeneration never
   *  plants a suggestion before now (engine `ExpandOptions.nowMin`). */
  nowMin: z.number().int().min(0).max(1439).optional(),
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

// ── Media search (IGDB / AniList / TMDB / Open Library …) ────────────────────

/** One normalized media search hit, regardless of provider. */
/** Providers sometimes answer with explicit nulls — treat them as absent. */
const nullish = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === null ? undefined : v), schema.optional());

/** Normalized run state of a serialized title — is more of it still coming?
 *  Provider dialects (a "returning series", RELEASING, HIATUS…) map into this
 *  at the adapter edge, so a new provider is a new mapping, never a schema
 *  change. `ongoing` covers pauses too: a run on hold is still an open run. */
export const MediaReleaseStatus = z.enum([
  "ongoing",
  "finished",
  "upcoming",
  "cancelled",
]);
export type MediaReleaseStatus = z.infer<typeof MediaReleaseStatus>;

/** Provider metadata for a media item (playtime estimates, counts). Shared by
 *  the search hit, the tracked item, and the track request so they can't drift. */
const MediaMeta = z.object({
  hltbMainHours: nullish(z.number()),
  hltbMainExtraHours: nullish(z.number()),
  hltbCompletionistHours: nullish(z.number()),
  episodes: nullish(z.number().int()),
  runtimeMin: nullish(z.number().int()),
  /** Whether the series' run is still open — gates "all watched" completing
   *  the title (a caught-up airing show is not finished). Absent on legacy
   *  rows and kinds with no airing dimension. */
  releaseStatus: nullish(MediaReleaseStatus),
  /** When the run status was last probed from the provider — throttles the
   *  open-run re-check (a probe that changes nothing still records here). */
  statusCheckedAt: nullish(z.iso.datetime()),
});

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
  meta: MediaMeta.optional(),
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
  /** The user's custom cover: the id of an image `media` library item they
   *  own, linked here (their asset — unlinking never deletes it). Overrides
   *  `imageUrl` at display without destroying it: the wire layer resolves the
   *  item's cacheable url INTO `imageUrl` at read (hosted presigned GET,
   *  on-device inline data url), falling back to provider art if the item is
   *  gone. Set only via the dedicated cover endpoints, never through
   *  track/update requests. */
  coverItemId: z.string().optional(),
  url: z.string().optional(),
  /** Provider metadata captured at track time (episode counts, runtime…). */
  meta: MediaMeta.optional(),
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
  /** Adopt provider art onto a row that has none (the manual "Fetch cover"
   *  door; the automatic heal rides the detail probe). https-only at the
   *  write choke; never touches a custom cover (`coverItemId`). An explicit
   *  alternative-art pick goes through the cover endpoint instead. */
  imageUrl: z.string().optional(),
  /** The client's LOCAL day for the "episodes watched/day" ambient capture (the
   *  counter buckets locally). Supplied by the client layer; see {@link localDayISO}. */
  captureDay: z.iso.date().optional(),
});
export type UpdateTrackedRequest = z.infer<typeof UpdateTrackedRequest>;

/** Point an item's cover somewhere (tracked media + pursuits share this).
 *  `provider` adopts one of the source's alternative images (https-only)
 *  into the provider-art slot — an explicit pick REPLACES the default art.
 *  `library` links an image `media` library item the user owns into the
 *  custom-cover slot (`coverItemId`); DELETE on the same route unlinks it
 *  (the library item itself is never touched). */
export const SetCoverRequest = z.discriminatedUnion("source", [
  z.object({ source: z.literal("provider"), url: z.string().min(1) }),
  z.object({ source: z.literal("library"), itemId: z.string().min(1) }),
]);
export type SetCoverRequest = z.infer<typeof SetCoverRequest>;

/** Alternative cover images the item's source can offer (poster variants,
 *  banners, artworks…). Empty when the provider has nothing to offer. */
export const CoverOptionsResponse = z.object({
  options: z.array(z.string()).default([]),
});
export type CoverOptionsResponse = z.infer<typeof CoverOptionsResponse>;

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
  /** The provider's own status wording, for display ("releasing", "ended"…). */
  status: nullish(z.string()),
  /** The same state normalized — what the completion rules read. */
  releaseStatus: nullish(MediaReleaseStatus),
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
  meta: MediaMeta.optional(),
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
 * Where a total came from — which is what decides whether estimate
 * uncertainty needs modelling at all, and therefore which pacing math applies.
 *
 * - `catalog`  a known fact (24 episodes, HLTB's main-story figure). Variance
 *              is ~0, so PERT/buffer machinery would be noise.
 * - `elicited` the person guessed it, so it carries planning-fallacy error and
 *              wants a three-point range (docs/PROJECTS.md § Effort).
 * - `none`     there is no scale — a single completable act, or a practice
 *              with no finish line.
 */
export const TotalSource = z.enum(["catalog", "elicited", "none"]);
export type TotalSource = z.infer<typeof TotalSource>;

/** What the pursuit is made of. The axis that actually separates
 *  `finish-game` / `finish-show` / `finish-book`, which are identical on every
 *  other axis but drive different units, categories and placement.
 *
 *  May SEED a default the person sees and can flip — a game arriving tagged
 *  leisure is the safe direction. It must never decide the register at a
 *  placement or presentation decision, and never override `Pursuit.nature`:
 *  reading work-vs-leisure off the activity is the one move the evidence
 *  directly forbids (docs/WELLBEING_EVIDENCE.md §3). */
export const PursuitMedium = z.enum(["game", "screen", "text", "none"]);
export type PursuitMedium = z.infer<typeof PursuitMedium>;

/**
 * The orthogonal axes {@link PursuitKind} conflates, so a lifelong practice can
 * hold a dated deliverable and a show can legitimately be someone's job.
 *
 * `kind` stays the wire contract and the default source. These axes describe
 * what a pursuit IS; read {@link pursuitShapeOf}'s docstring before branching
 * on them, because the live engine and API sites still key off `kind` and
 * moving one without the others is how a book ends up scheduled as play.
 *
 * Deliberately NOT an axis here: whether the thing is work or leisure. That is
 * the person's call, it lives in `Pursuit.nature`, and inferring it from the
 * activity is the one move the evidence directly forbids
 * (docs/WELLBEING_EVIDENCE.md §3).
 */
export const PursuitShape = z.object({
  /** Is there a finish line at all? `eternal` is the only kind where there
   *  isn't — and even then its dated sub-goals are terminal (§2). */
  terminal: z.boolean(),
  totalSource: TotalSource,
  medium: PursuitMedium,
});
export type PursuitShape = z.infer<typeof PursuitShape>;

/** The lossless mapping from the legacy enum. Every existing row derives its
 *  axes mechanically, so nothing needs migrating before this is useful.
 *
 *  These three axes are chosen to reproduce every live `kind` branch: the
 *  category map and unit map key off `medium`, comfort-game detection is
 *  `medium === "game"`, and the leisure nature default is
 *  `medium !== "none" || !terminal`. If you add an axis, add it because a real
 *  branch needs it. */
const SHAPE_BY_KIND: Record<PursuitKind, PursuitShape> = {
  "finish-game": { terminal: true, totalSource: "catalog", medium: "game" },
  "finish-show": { terminal: true, totalSource: "catalog", medium: "screen" },
  "finish-book": { terminal: true, totalSource: "catalog", medium: "text" },
  milestone: { terminal: true, totalSource: "elicited", medium: "none" },
  "one-off": { terminal: true, totalSource: "none", medium: "none" },
  eternal: { terminal: false, totalSource: "none", medium: "none" },
};

/**
 * A pursuit's axes: its own `shape` when set, else derived from `kind`.
 *
 * **Scope, stated precisely so nobody over-reads it.** These axes describe
 * what the thing IS — whether it can finish, where its total came from, what
 * it's made of. They do NOT yet drive behaviour: every engine and API site
 * still branches on `kind`, and until the engine track honours `shape`, an
 * override here is inert (notably, the API strips `total` and `targetDate` on
 * write for `kind: "eternal"`). Read this in NEW code; do not go replacing
 * `kind` branches with it until those sites move together, or a book will
 * schedule as play.
 *
 * Falls back rather than throwing on an unrecognised kind: this runs against
 * on-device rows written by older builds, and a day plan must degrade, never
 * die mid-render.
 */
export function pursuitShapeOf(p: {
  kind: PursuitKind;
  shape?: PursuitShape;
}): PursuitShape {
  return (
    p.shape ??
    SHAPE_BY_KIND[p.kind] ?? {
      terminal: true,
      totalSource: "none",
      medium: "none",
    }
  );
}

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

// ── One ledger for "a piece of pending work moved" ───────────────────────────

/** What a progress delta is counted in. The pursuit units plus `minutes`,
 *  which is how project work has always been logged. */
export const ProgressUnit = z.enum([...PursuitUnit.options, "minutes"]);
export type ProgressUnit = z.infer<typeof ProgressUnit>;

/** What the progress landed on. Keyed by an enum so a new kind of trackable
 *  thing is a value, never a schema change.
 *
 *  Deliberately no `practice`: what this codebase calls a practice is a
 *  profile {@link Goal}, which is keyed by LABEL and has no stable id, so a
 *  ledger pointed at one would orphan itself the first time the person renamed
 *  it — and renaming a lifelong practice is the ordinary case, not the edge.
 *  A practice with a lifetime ledger is modelled as an `eternal` pursuit
 *  (docs/GOALS.md), which is already covered here. */
export const ProgressSubjectKind = z.enum([
  "pursuit",
  "project",
  "project-step",
  "todo",
]);
export type ProgressSubjectKind = z.infer<typeof ProgressSubjectKind>;

export const ProgressSubject = z.object({
  kind: ProgressSubjectKind,
  id: z.string(),
});
export type ProgressSubject = z.infer<typeof ProgressSubject>;

/**
 * One explicit recording that a piece of pending work moved — the single shape
 * behind {@link PursuitLogEntry} and `ProjectLogEntry`, which were already
 * identical apart from their unit and one enum member.
 *
 * Recording is deliberate and one-tap: explicit recording beats passive
 * tracking (Harkin 2016, d 0.43 vs 0.29), and progress monitoring is the one
 * mechanism in this whole domain with clean experimental backing for causing
 * attainment (d⁺ = 0.40 across 138 randomised experiments) — larger when the
 * information is physically recorded. Corrections are just negative deltas.
 */
export const ProgressEvent = z.object({
  /** Addressable, unlike the embedded log rows this generalises — a standalone
   *  ledger has to be correctable and de-duplicable row by row. */
  id: z.string(),
  at: z.iso.datetime(),
  /** Persisted rows mirror this to a top-level `subjectId` (plus `user`), and
   *  the index is named `progress_event_user_subject` — see {@link TimeSlice}
   *  for why the name matters as much as the columns. This is the table most
   *  exposed to unbounded growth — it generalises `Pursuit.log`, which was
   *  capped at 100 entries, and inherits no cap — so its per-subject read MUST
   *  hit an index rather than scanning a user's whole history. */
  subject: ProgressSubject,
  /** Signed delta in `unit`. */
  delta: z.number(),
  /**
   * The unit this delta is counted in, which is the subject's own unit — a
   * pursuit's `progress.unit`, or `minutes` for project work and todos.
   *
   * NEVER sum `delta` across events without converting: `hours` and `minutes`
   * both live in this ledger and differ by 60. Use {@link progressMinutes},
   * which is the only sanctioned way to add two of these together.
   */
  unit: ProgressUnit,
  note: z.string().max(200).optional(),
  /** `media-sync` = credited from the watchlist after the user confirmed. */
  source: z.enum(["user", "llm", "media-sync"]).default("user"),
});
export type ProgressEvent = z.infer<typeof ProgressEvent>;

/** Recording contract. `at` is optional so a plain "I did this" records now;
 *  `id` is the server's. Corrections are negative deltas, never edits, so
 *  there is no update shape by design — the ledger is append-only.
 *
 *  `source` is omitted rather than accepted: provenance is stamped from the
 *  authenticated channel, never taken from the caller. This one matters more — `GOALS.md` promises that
 *  auto-detected progress is OFFERED and only logged once the user confirms,
 *  and `source` is the field that makes that promise auditable. A caller able
 *  to post `source: "user"` turns the audit into a fiction. */
export const RecordProgressRequest = ProgressEvent.omit({
  id: true,
  source: true,
}).extend({ at: z.iso.datetime().optional() });
export type RecordProgressRequest = z.infer<typeof RecordProgressRequest>;

/**
 * Minutes a progress delta represents, or `null` when it genuinely cannot be
 * known.
 *
 * Most pursuits log in episodes, chapters or pages, so pass the subject's
 * `progress.minPerUnit` and those convert too — without it this would return
 * null for nearly every real pursuit event and callers would rebuild the
 * conversion by hand, which is what it exists to prevent.
 *
 * Null rather than 0 is deliberate: a silent zero under-counts a ledger. Do
 * NOT write `sum += progressMinutes(ev) ?? 0` — use {@link sumProgressMinutes},
 * which refuses to answer at all rather than answer wrongly.
 */
export function progressMinutes(
  ev: { delta: number; unit: ProgressUnit },
  minPerUnit?: number,
): number | null {
  if (ev.unit === "minutes") return ev.delta;
  if (ev.unit === "hours") return ev.delta * 60;
  if (minPerUnit != null && minPerUnit > 0) return ev.delta * minPerUnit;
  return null;
}

/** Total minutes across a run of events, or `null` if ANY of them cannot be
 *  converted. All-or-nothing on purpose: a partial sum is indistinguishable
 *  from a small one, and it is the shape a reader will trust. */
export function sumProgressMinutes(
  events: { delta: number; unit: ProgressUnit }[],
  minPerUnit?: number,
): number | null {
  let total = 0;
  for (const ev of events) {
    const mins = progressMinutes(ev, minPerUnit);
    if (mins == null) return null;
    total += mins;
  }
  return total;
}

/**
 * A ledger row with its subject's declared register projected onto it.
 *
 * The register decides whether a surface may show a number at all — no counter
 * on a leisure-register item by default (docs/WELLBEING_EVIDENCE.md §4.1) — and
 * a bare `ProgressEvent` carries only a subject id. Without
 * this, the first surface to render a ledger has to re-fetch every subject just
 * to learn what it is allowed to display, which makes the cheap path (render
 * everything) the non-compliant one. That is the wrong way round: the correct
 * behaviour should be the one that costs nothing.
 *
 * Projected at read from whatever owns the subject; never stored, because the
 * register lives on the subject and a copy would go stale the moment someone
 * re-tags it.
 */
export const WithRegister = <T extends z.ZodTypeAny>(row: T) =>
  z.object({
    row,
    /** The subject's `nature`. Absent when the subject is gone — a surface
     *  should then show no number rather than guess. */
    natures: z.array(NatureTag).optional(),
  });

export const ProgressEventView = WithRegister(ProgressEvent);
export type ProgressEventView = z.infer<typeof ProgressEventView>;

/** A named clock window — an exam sitting time, a candidate slot. */
export const ExamSlot = z.object({
  label: z.string(),
  start: ClockTime,
  end: ClockTime,
});
export type ExamSlot = z.infer<typeof ExamSlot>;

/**
 * A sitting window as a WRITE accepts it — the same slot, with a label that has
 * to say something.
 *
 * The name is not decoration: {@link ConfirmExamPlanRequest.slotLabel} picks the
 * real sitting BY it, so an unnamed window is one nobody can confirm, and it
 * renders as a blank chip in the dialog.
 *
 * **Three doors write a window, and all three go through this schema now.** The
 * two request DTOs below, and — because the chat path reaches `ExamsService`
 * with no runtime parse between it and storage — the `plan_exam_prep` and
 * `update_exam_plan` tools, which each restated the slot and are now built from
 * this. `plan_exam_prep` was the worst of them: its copy carried
 * `label: z.string().default("")`, so it did not merely admit an empty name, it
 * MANUFACTURED one for any window the model left unnamed.
 *
 * A fourth door is compile-time-typed only — the standalone runtime's
 * `local-exams.ts` hands `CreateExamPlanRequest` straight to the planner — and
 * it is safe today because the exam dialog's `windowsPayload` derives a label
 * from each window's start hour. That is an app-core helper holding a schema's
 * line: if the auto-label ever goes, this bound is not what was keeping that
 * door shut.
 *
 * **The bound lives here and NOT on {@link ExamSlot} itself, deliberately.**
 * `ExamSlot` is what every stored `ExamPlan.config.slots` and `PursuitExam`
 * parses through, and a `""` was reachable for as long as those tools restated
 * the shape. Tightening the entity would stop those rows parsing — and
 * `ExamPlanRepository.listByUser` drops what will not parse
 * (`safeParse(...).flatMap(p => p.success ? [p.data] : [])`), so the fix for a
 * vanishing exam would itself vanish exams. Additive at the door, unchanged for
 * anything already written.
 */
export const ExamSlotInput = ExamSlot.extend({
  label: ExamSlot.shape.label.min(1),
});
export type ExamSlotInput = z.infer<typeof ExamSlotInput>;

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
  /** The orthogonal axes, when they diverge from what `kind` implies — a
   *  self-set total on a tracked show, a practice that has grown a finish
   *  line. Absent means "exactly what the kind says"; read it through
   *  {@link pursuitShapeOf} — and read that helper's docstring before you act
   *  on it, because it does not yet drive behaviour and the live branches
   *  still key off `kind`. */
  shape: PursuitShape.optional(),
  /**
   * The long-lived pursuit this one is a deliverable OF — "the third movement
   * by Friday" pointing at "perfect the piano".
   *
   * A sub-goal is a pursuit in its own right, with its own `progress`, and
   * that separation is the whole point: a practice's `progress.current` IS its
   * lifetime ledger, so computing goal distance over it would compute against
   * the ledger and make a lifelong practice read "almost done" — exactly what
   * docs/GOALS.md promises never to say. The child carries the finish line;
   * the parent carries the accumulation, and never gains goal distance.
   *
   * Keyed by id, not by label, so renaming a practice — the ordinary case over
   * a lifetime — cannot orphan its deliverables.
   *
   * Surfaces must show the parent ALONGSIDE the child: a sub-goal severed from
   * the purpose it serves is the one that gets delayed forever
   * (docs/WELLBEING_EVIDENCE.md §1, Höchli et al.).
   *
   * **Exactly one level.** A pursuit that has a parent must not itself be a
   * parent, and must not name itself. The model has no meaning beyond one hop
   * — the parent accumulates, the child finishes — and "show the parent
   * alongside the child" stops being answerable the moment the chain is
   * longer. Both rules are the repository's to enforce, not this schema's: a
   * create request has no id yet so self-reference is impossible there, an
   * update knows the id from its route, and a refinement on this entity would
   * break the `.omit()`/`.partial()` derivation its own request DTOs rely on.
   */
  parentPursuitId: z.string().optional(),
  /** TrackedMedia.id, when promoted from the watch/read/game lists. */
  mediaId: z.string().optional(),
  imageUrl: z.string().optional(),
  /** The user's custom cover: the id of an image `media` library item they
   *  own, linked here (their asset — unlinking never deletes it). Overrides
   *  `imageUrl` at display without destroying it; the wire layer resolves
   *  the item's cacheable url into `imageUrl` at read, falling back to any
   *  provider art if the item is gone. Set only via the dedicated cover
   *  endpoints — create/update requests never carry it. */
  coverItemId: z.string().optional(),
  progress: PursuitProgress,
  targetDate: z.iso.date().optional(),
  /** Set when this pursuit is an exam: its sitting windows + cadence drive
   *  engine-placed rotating practice. Absent on ordinary pursuits. */
  exam: PursuitExam.optional(),
  /** Recurring profile Goal (label) this pursuit advances, if any. */
  linkedGoalLabel: z.string().optional(),
  /** Recovery experiences a session affords (docs/GOALS.md). */
  affordances: z.array(RecoveryAffordance).optional(),
  /** How this pursuit sits with them — see {@link TaskAppeal}. */
  appeal: TaskAppeal.optional(),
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
  /** Makes this a deliverable OF a longer-lived pursuit — see
   *  {@link Pursuit.parentPursuitId}. Exposed here so the field is reachable
   *  through the ordinary form and its LLM twin, rather than being a shape
   *  nothing can set. */
  parentPursuitId: z.string().optional(),
  affordances: z.array(RecoveryAffordance).optional(),
  appeal: TaskAppeal.optional(),
  nature: z.array(NatureTag).optional(),
});
export type CreatePursuitRequest = z.infer<typeof CreatePursuitRequest>;

/**
 * Patch a pursuit. A merge, so an absent key leaves the stored value — and the
 * three fields the editor lets somebody EMPTY are nullable for that reason
 * (see {@link UpdateTodoRequest} for the family rule).
 *
 * `mediaId` and `imageUrl` are pointedly NOT here: a cover is changed and
 * removed through the cover endpoints, which own the link to the library item,
 * and the wire `imageUrl` on an edit is a derived presigned url that must never
 * be written back over the stored art.
 */
export const UpdatePursuitRequest = CreatePursuitRequest.partial().extend({
  status: PursuitStatus.optional(),
  /** A finish line someone set and then decided not to keep. Also how an exam
   *  plan re-aims its pursuit when its own date is cleared. */
  targetDate: CreatePursuitRequest.shape.targetDate.nullable(),
  /** `null` unlinks — the pursuit stops preferring the goal's block, exactly as
   *  {@link UpdateProjectRequest.linkedGoalLabel} does for a project. The
   *  editor's picker already offers "None"; before this it did nothing. */
  linkedGoalLabel: CreatePursuitRequest.shape.linkedGoalLabel.nullable(),
  appeal: CreatePursuitRequest.shape.appeal.nullable(),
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

/**
 * Patch a rhythm. A merge, so an absent key leaves the stored value — and the
 * three fields the editor lets somebody EMPTY are nullable for that reason
 * (see {@link UpdateTodoRequest} for the family rule).
 *
 * `cadenceDays` matters most: absent is not "no cadence", it is "use the gentle
 * per-category default", so removing a number you regret is how you get the
 * default back. `tags` stays merely optional because an empty list already says
 * "none", and `amenityLabel` because nothing sets it by hand — it is the seed's
 * own dedup key.
 */
export const UpdateRhythmRequest = CreateRhythmRequest.partial().extend({
  /** `null` un-logs it back to "never done yet" — the correction for a tick
   *  that was somebody else's day, or a date typed wrong. */
  lastDoneAt: CreateRhythmRequest.shape.lastDoneAt.nullable(),
  /** `null` drops the explicit ideal gap and restores the category default. */
  cadenceDays: CreateRhythmRequest.shape.cadenceDays.nullable(),
  notes: CreateRhythmRequest.shape.notes.nullable(),
  // ── Defaults stripped, deliberately ──────────────────────────────────────
  // `.partial()` makes a key optional; it does NOT stop the `.default()`
  // underneath from firing, so `UpdateRhythmRequest.parse({ notes: 'x' })`
  // used to come back carrying `category: 'other'`, `tags: []` AND
  // `archived: false` — three decisions nobody made, spread straight into a
  // MERGE by `RhythmsService.update`. Renaming a rhythm would drop its
  // category and its tags and un-archive it.
  //
  // The chat tool has always been right about this ("never clobber an existing
  // category/cadence with a default" — `track-rhythm.llm.tool.ts` builds its
  // patch key-by-key), which left the HTTP door the weaker of the two. Absent
  // means unchanged on both now.
  category: RhythmCategory.optional(),
  tags: Rhythm.shape.tags.unwrap().optional(),
  archived: z.boolean().optional(),
});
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

/* ── Projects — multi-step, deadline-driven tracking (docs/PROJECTS.md) ──────
 * The structured sibling of pursuits: a goal decomposed into ordered steps
 * (a work-breakdown structure) with dependencies, three-point effort, and a
 * deadline the deterministic engine schedules toward (CPM float, Kelley &
 * Walker 1959; PERT effort, Malcolm 1959; an aggregated CCPM-style buffer as
 * the health signal, Goldratt 1997). Fully useful with zero AI keys; AI only
 * prefills the same editable forms (decomposition, estimates). Group projects
 * (members, assignment) are a hosted-only layer on the same entities. */

/** Lifecycle of a project (mirrors PursuitStatus). */
export const ProjectStatus = z.enum(["active", "done", "shelved"]);
export type ProjectStatus = z.infer<typeof ProjectStatus>;

/** Lifecycle of one step. "Blocked" is DERIVED from `dependsOn`, never stored. */
export const ProjectStepStatus = z.enum(["todo", "in-progress", "done"]);
export type ProjectStepStatus = z.infer<typeof ProjectStepStatus>;

/** One logged-effort event. Corrections are just negative deltas. */
export const ProjectLogEntry = z.object({
  at: z.iso.datetime(),
  /** Which step the minutes landed on (absent for project-level notes). */
  stepId: z.string().optional(),
  /** Signed logged minutes. */
  deltaMin: z.number(),
  note: z.string().max(200).optional(),
  source: z.enum(["user", "llm"]).default("user"),
});
export type ProjectLogEntry = z.infer<typeof ProjectLogEntry>;

/**
 * One step of a project — its own row (individually reorderable, dependency-
 * linked, and assignable in group projects). Effort is a PERT three-point:
 * `estimateMin` (most likely) anchors; optimistic/pessimistic refine the
 * expected effort te = (O + 4M + P) / 6 and its spread σ = (P − O) / 6
 * (Malcolm 1959; MacCrimmon & Ryavec 1962 on its limits). The 80-hour cap is
 * the WBS "8/80" work-package ceiling: bigger than that, break it down.
 */
/** PERT three-point effort in minutes (most-likely / optimistic / pessimistic).
 *  Absent → engine default (PROJECT_TUNING). Shared by the step entity and its
 *  create variants; the update variant nulls a field to clear it. */
const pertEffortOptional = {
  estimateMin: z.number().int().min(5).max(4800).optional(),
  optimisticMin: z.number().int().min(5).max(4800).optional(),
  pessimisticMin: z.number().int().min(5).max(9600).optional(),
};
const pertEffortNullable = {
  estimateMin: z.number().int().min(5).max(4800).nullable(),
  optimisticMin: z.number().int().min(5).max(4800).nullable(),
  pessimisticMin: z.number().int().min(5).max(9600).nullable(),
};

/**
 * Work that repeats for as long as the project runs — sending the beta invites
 * every Monday, the weekly changelog, the standing review.
 *
 * Deliberately NOT a {@link ProjectStep}. A step is a finite effort bucket, and
 * the whole scheduling apparatus assumes that: `capacityFill` terminates on
 * remaining effort reaching zero, `chainCompletePct` divides by a total, the
 * CCPM buffer sums per-step safety, and CPM float is meaningless for a step
 * with no finish. An unbounded step poisons all four.
 *
 * So a cadence is a STANDING CHARGE ON CAPACITY instead: it consumes the day's
 * project minutes before the fill walks the chain. Recurring work therefore
 * pushes the projected finish out — which is not a side effect, it is the
 * truth. Every existing formula keeps working, untouched.
 */
/**
 * How a cadence comes round. Three forms, ordered deliberately: a volume
 * across a period with the days left open outperformed a weekday-pinned
 * schedule in the largest field test in the canon — 8 hours every two weeks
 * beat 4 hours every week (Rai et al. 2022, N = 9,108;
 * docs/WELLBEING_EVIDENCE.md §8.3, which states it as a preference rather than
 * a measured margin; the study's own headline effect is d = 0.03–0.05).
 *
 * Ordering is guidance, NOT a schema default — a discriminated union has no
 * first-arm default, so `kind` is always required from the caller. The form
 * that builds a cadence must preselect `volume`. Left to a component's own
 * judgment, the one defaulting decision the evidence actually asked us to
 * spend gets made by omission.
 */
export const ProjectCadenceRecurrence = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("volume"),
      /** Minutes to spend across each period, days unassigned. */
      minutesPerPeriod: z.number().int().min(5).max(175_200),
      /** Length of the period in days (14 = "every fortnight"). */
      periodDays: z.number().int().min(1).max(365),
    })
    /**
     * The volume must fit the period. Without this a one-day period can carry
     * a week of minutes, the cadence charge exceeds the day's whole project
     * budget, and `capacityFill` spins to its 10,000-day guard because its
     * remaining total never decreases — the exact failure a cadence exists to
     * avoid, relocated from the step to the charge.
     *
     * The bound is per-day realism, not the daily budget: someone may
     * legitimately front-load a fortnight. `.refine()` sits on the ARM, which
     * keeps the outer `ProjectCadence` a plain object that `.omit()` and
     * `.partial()` can still slice.
     */
    .refine((r) => r.minutesPerPeriod <= r.periodDays * 1440, {
      message: "That is more time than the period holds.",
      path: ["minutesPerPeriod"],
    }),
  z.object({
    kind: z.literal("weekdays"),
    days: z.array(Weekday).min(1),
    minutesPerOccurrence: z.number().int().min(5).max(1440),
  }),
  z.object({
    kind: z.literal("interval"),
    everyNDays: z.number().int().min(1).max(365),
    minutesPerOccurrence: z.number().int().min(5).max(1440),
  }),
]);
export type ProjectCadenceRecurrence = z.infer<typeof ProjectCadenceRecurrence>;

export const ProjectCadence = z.object({
  id: z.string(),
  /**
   * Persisted rows MUST also carry `user`, and the purge deletes by it.
   *
   * `user` is not auto-stamped — `BaseRepository.create` writes exactly the
   * object it is handed, and each repository passes `user` by hand. A cadence
   * repository written from this schema alone would omit it, and then
   * `DELETE project_cadence WHERE user = $uid` matches NOTHING: every cadence
   * survives account deletion, carrying whatever free text the person wrote in
   * `title`.
   *
   * The narrower version of that bug — a cadence orphaned by its parent
   * project's deletion — was proven against the dev database and was
   * unrecoverable afterwards by any repair path, including the admin one.
   * `project_step` carries both columns for exactly this reason.
   */
  projectId: z.string(),
  title: z.string().min(1).max(160),
  /** How often it comes round. A discriminated union rather than a pair of
   *  optional fields, so "both at once" and "neither" are unrepresentable
   *  instead of merely discouraged — and so this schema stays a plain object
   *  that `.partial()` / `.omit()` can derive request DTOs from. */
  recurrence: ProjectCadenceRecurrence,
  /** Defaults to the project's own life. An explicit window ends the cadence
   *  without ending the project ("invites go out until launch"). */
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  /** Soft off-switch; keeps the history, stops the charge.
   *
   *  The charge also follows the project: a cadence contributes nothing on a
   *  project that is not `active`. A standing Monday block on something the
   *  person has quietly stopped is a re-engagement artefact, and those are
   *  the one nudge the evidence asks us not to build
   *  (docs/WELLBEING_EVIDENCE.md §4.5). */
  archived: z.boolean().default(false),
  createdAt: z.iso.datetime(),
});
export type ProjectCadence = z.infer<typeof ProjectCadence>;

/** Create/update contract for a cadence. `projectId` stays required on create
 *  (a cadence has no meaning without its project) and is absent from the
 *  update shape — moving recurring work between projects is a new cadence, not
 *  an edit. Callers must additionally check {@link cadenceWindowOk}, which
 *  cannot live on the schema without breaking this derivation. */
export const CreateProjectCadenceRequest = ProjectCadence.omit({
  id: true,
  createdAt: true,
  archived: true,
});
export type CreateProjectCadenceRequest = z.infer<
  typeof CreateProjectCadenceRequest
>;

export const UpdateProjectCadenceRequest = CreateProjectCadenceRequest.omit({
  projectId: true,
})
  .partial()
  .extend({
    archived: z.boolean().optional(),
    /**
     * Nullable, not merely optional, because the repository MERGEs: an omitted
     * key keeps the stored value, so `optional` alone gives a form no way to
     * say "clear this" and a cleared window silently comes back. `null` is the
     * one representable erase — the repository writes it and `plain()` strips
     * SurrealDB NULLs on read, so it parses as absent again.
     *
     * A manual path that can set a field and never unset it is incomplete, and
     * `AI.md` requires the manual path to be whole.
     */
    from: z.iso.date().nullable().optional(),
    to: z.iso.date().nullable().optional(),
  });
export type UpdateProjectCadenceRequest = z.infer<
  typeof UpdateProjectCadenceRequest
>;

/**
 * True when a cadence's optional window is coherent.
 *
 * Deliberately a predicate rather than a `.refine()`/`.check()` on the schema
 * above: both make `.omit()` and `.partial()` THROW at module evaluation, and
 * this file derives request DTOs with exactly that pattern at top level. A
 * refinement here would take the API down at import time, invisibly to `tsc`.
 * Request schemas apply this; the entity stays plain so it can be sliced.
 */
export function cadenceWindowOk(c: {
  from?: string | null;
  to?: string | null;
}): boolean {
  // Null is a cleared edge, and a window with an open end cannot be inverted,
  // so the falsy test covers "never set" and "just erased" without telling them
  // apart. Callers pass the MERGED result: a patch touching one edge can still
  // invert the other, which is stored.
  return !(c.from && c.to && c.to < c.from);
}

export const ProjectStep = z
  .object({
    id: z.string(),
    projectId: z.string(),
    title: z.string().min(1).max(160),
    note: z.string().max(500).optional(),
    /** Manual ordering (drag). Topology still wins: a step never schedules
     *  before everything in `dependsOn` is done. */
    order: z.number().int().min(0).default(0),
    /** Step ids that must finish first — a DAG; cycles are rejected at the door. */
    dependsOn: z.array(z.string()).default([]),
    /** The user's desired finish for this step — scheduling honesty, not a whip. */
    targetDate: z.iso.date().optional(),
    /** Start no earlier than this date (the classic SNET constraint) — what
     *  dragging a bar on the timeline writes. The fill and the group
     *  allocation both wait for it; dependencies still apply on top. */
    notBefore: z.iso.date().optional(),
    /** Per-day minute pins — "on THIS date, exactly N minutes on this step"
     *  (0 = a rest day for it). Tapping a day cell on the timeline writes
     *  these; the fill and the group walk honor them, auto-filling the rest
     *  of the effort around them. */
    dayBudgets: z
      .record(z.iso.date(), z.number().int().min(0).max(1440))
      .optional(),
    /** Declared BREAK periods (inclusive date ranges): stepping away from
     *  this step for a stretch and coming back. Absolute — the fill and the
     *  group walk assign literally ZERO minutes inside a break (a pin on a
     *  break day neither lands nor reserves effort); everything reflows
     *  around it on the next read. Written from the timeline's bar menu. */
    breaks: z
      .array(z.object({ from: z.iso.date(), to: z.iso.date() }))
      .max(50)
      .optional(),
    /** How this step sits with them — see {@link TaskAppeal}. `dread` widens
     *  the synthesized risk leg (pooling into the buffer, never the dates);
     *  `love` marks it hyperfocus-prone for the sticky dial. */
    appeal: TaskAppeal.optional(),
    /** Consent on delegation: an assignment someone ELSE made starts
     *  `proposed` and counts as nobody's work until the delegate accepts
     *  (absent = accepted, covering self-pickup and legacy rows). */
    assigneeStatus: z.enum(["proposed", "accepted"]).optional(),
    status: ProjectStepStatus.default("todo"),
    /** Minutes actually logged against this step. */
    loggedMin: z.number().min(0).default(0),
    /** (Hosted group projects) the member this step is assigned to. */
    assignee: z.string().optional(),
    /** Who proposed the hand-off. Assignment is collaborative (any member may
     *  hand a step to another), so the person waiting on the answer is not
     *  necessarily the owner. Absent on legacy rows and on self-pickup, where
     *  the project owner is the sensible fallback. */
    assignedBy: z.string().optional(),
    /** (Hosted group projects) skill tag this step wants ("design", "code"…). */
    requiredSkill: z.string().max(40).optional(),
    createdAt: z.iso.datetime(),
    completedAt: z.iso.datetime().optional(),
  })
  .extend(pertEffortOptional);
export type ProjectStep = z.infer<typeof ProjectStep>;

/** WHEN a paired project's sessions run relative to the commitment that holds
 *  them. `during` carves them out of the commitment's own span — the report
 *  written at work belongs to work's hours, not the evening. `around` keeps the
 *  pairing as context and calendar only, placing sessions in free time — the lab
 *  writeup for a 9am lecture is the class's work, but it cannot happen in class.
 *  Absent → derived from the commitment's type (see `defaultPairTiming`), never
 *  assumed here; the user's explicit pick always wins. */
export const ProjectPairTiming = z.enum(["during", "around"]);
export type ProjectPairTiming = z.infer<typeof ProjectPairTiming>;

/** A project's pairing to one of the user's commitments. Keyed by the
 *  commitment's own `id`, so renaming or reordering commitments never breaks
 *  the link, and a DELETED commitment simply degrades the project to unpaired
 *  (the engine resolves leniently) rather than erroring. */
export const ProjectCommitmentPairing = z.object({
  id: z.string(),
  timing: ProjectPairTiming.optional(),
});
export type ProjectCommitmentPairing = z.infer<typeof ProjectCommitmentPairing>;

export const Project = z.object({
  id: z.string(),
  title: z.string().min(1).max(120),
  /** What it is and why it matters — context the AI reads for decomposition. */
  description: z.string().max(1000).optional(),
  /** The deadline the schedule works back from. Absent → paced, not deadlined. */
  targetDate: z.iso.date().optional(),
  status: ProjectStatus.default("active"),
  /** The commitment this project belongs to (the work project that is part of
   *  the job, the coursework that is part of the class). Absent → a personal
   *  project, drawing on free time exactly as before. Drives BOTH the capacity
   *  calendar (the days the commitment actually runs) and, for `during`
   *  pairings, the window its sessions are placed into. */
  commitment: ProjectCommitmentPairing.optional(),
  /**
   * The recurring profile Goal (by label) this project is a kind of — "Digital
   * art" for a drawing project, "Piano" for a repertoire project.
   *
   * WHAT IT IS FOR. Placement is otherwise blind to what a block MEANS: every
   * existing block is an opaque busy interval, so a drawing session and the
   * user's own art hour are unrelated obstacles, and the session lands in the
   * first free gap of the day — which is how project work ends up wedged
   * against a coffee break while the block it belongs beside sits empty in the
   * evening. Naming the goal is what lets sessions prefer to sit INSIDE that
   * block rather than carve a second, unrelated slot for the same activity.
   *
   * Deliberately mirrors {@link Pursuit.linkedGoalLabel}, by label and not by
   * id, because `profile.goals` are labelled rows rather than entities with
   * stable ids. A label that no longer matches any goal degrades to "no link"
   * and the project places exactly as it does today — the same
   * hint-never-an-invariant stance as `parentUid` and the commitment pairing.
   *
   * ALWAYS the user's own statement, never inferred. Two different people can
   * mean quite different things by a "drawing" project, and guessing this
   * silently relocates their work.
   */
  linkedGoalLabel: z.string().max(80).optional(),
  /** WHOSE time sessions draw from. Default obligation — deadline-driven work
   *  under the obligated ceiling; a passion project can re-tag itself. */
  nature: NatureTags.default(["obligation"]),
  /** Per-cycle minutes the user gives this project (the "x hours a day").
   *  Absent → the engine derives a share of free capacity. */
  dailyBudgetMin: z.number().int().min(15).max(480).optional(),
  /** Which weekdays get sessions. Absent → every day has room. */
  workingDays: z.array(Weekday).optional(),
  sortOrder: z.number().int().min(0).optional(),
  log: z.array(ProjectLogEntry).default([]),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().optional(),
});
export type Project = z.infer<typeof Project>;

/** Inline step at project creation — deps reference positions in the same
 *  array (`dependsOnIndex`), mapped to real ids server-side. */
export const CreateProjectStepInline = z
  .object({
    title: z.string().min(1).max(160),
    note: z.string().max(500).optional(),
    targetDate: z.iso.date().optional(),
    appeal: TaskAppeal.optional(),
    requiredSkill: z.string().max(40).optional(),
    dependsOnIndex: z.array(z.number().int().min(0)).max(20).default([]),
  })
  .extend(pertEffortOptional);
export type CreateProjectStepInline = z.infer<typeof CreateProjectStepInline>;

export const CreateProjectRequest = z
  .object({
    title: z.string().min(1).max(120),
    description: z.string().max(1000).optional(),
    targetDate: z.iso.date().optional(),
    nature: NatureTags.optional(),
    dailyBudgetMin: z.number().int().min(15).max(480).optional(),
    workingDays: z.array(Weekday).optional(),
    /** Pair to a commitment. The id is validated against the user's own
     *  commitments server-side; an unknown id is rejected at the door. */
    commitment: ProjectCommitmentPairing.optional(),
    /** The recurring goal this project is a kind of — see
     *  {@link Project.linkedGoalLabel}. Same field on the manual form and on
     *  the LLM tool, 1:1, so the two paths cannot drift. */
    linkedGoalLabel: z.string().max(80).optional(),
    /** Steps created with the project (the decomposition form / WBS prefill). */
    steps: z.array(CreateProjectStepInline).max(50).default([]),
  })
  .refine(
    (r) => r.steps.every((s, i) => s.dependsOnIndex.every((d) => d < i)),
    { message: "A step can only depend on steps listed before it." },
  );
export type CreateProjectRequest = z.infer<typeof CreateProjectRequest>;

export const UpdateProjectRequest = z
  .object({
    title: z.string().min(1).max(120),
    description: z.string().max(1000).nullable(),
    targetDate: z.iso.date().nullable(),
    nature: NatureTags,
    dailyBudgetMin: z.number().int().min(15).max(480).nullable(),
    workingDays: z.array(Weekday).nullable(),
    /** `null` unpairs — the project goes back to drawing on free time. */
    commitment: ProjectCommitmentPairing.nullable(),
    /** `null` unlinks — sessions stop preferring the goal's block and place
     *  in free time exactly as an unlinked project does. Nullable for the
     *  reason every clearable field here is: the update is a merge, so an
     *  omitted key keeps the stored label and there would be no way back. */
    linkedGoalLabel: z.string().max(80).nullable(),
    status: ProjectStatus,
  })
  .partial();
export type UpdateProjectRequest = z.infer<typeof UpdateProjectRequest>;

export const CreateProjectStepRequest = z
  .object({
    title: z.string().min(1).max(160),
    note: z.string().max(500).optional(),
    /** Ids of EXISTING steps this one waits on. */
    dependsOn: z.array(z.string()).max(20).default([]),
    targetDate: z.iso.date().optional(),
    notBefore: z.iso.date().optional(),
    appeal: TaskAppeal.optional(),
    requiredSkill: z.string().max(40).optional(),
    order: z.number().int().min(0).optional(),
  })
  .extend(pertEffortOptional);
export type CreateProjectStepRequest = z.infer<typeof CreateProjectStepRequest>;

export const UpdateProjectStepRequest = z
  .object({
    title: z.string().min(1).max(160),
    note: z.string().max(500).nullable(),
    dependsOn: z.array(z.string()).max(20),
    targetDate: z.iso.date().nullable(),
    appeal: TaskAppeal.nullable(),
    notBefore: z.iso.date().nullable(),
    dayBudgets: z
      .record(z.iso.date(), z.number().int().min(0).max(1440))
      .nullable(),
    breaks: z
      .array(z.object({ from: z.iso.date(), to: z.iso.date() }))
      .max(50)
      .nullable(),
    requiredSkill: z.string().max(40).nullable(),
    status: ProjectStepStatus,
    order: z.number().int().min(0),
  })
  .extend(pertEffortNullable)
  .partial();
export type UpdateProjectStepRequest = z.infer<typeof UpdateProjectStepRequest>;

export const ReorderProjectsRequest = z.object({
  ids: z.array(z.string()).min(1).max(200),
});
export type ReorderProjectsRequest = z.infer<typeof ReorderProjectsRequest>;

export const ReorderProjectStepsRequest = z.object({
  ids: z.array(z.string()).min(1).max(200),
});
export type ReorderProjectStepsRequest = z.infer<
  typeof ReorderProjectStepsRequest
>;

/** Log effort on a step, and/or mark it done. */
export const LogProjectStepRequest = z
  .object({
    deltaMin: z.number().optional(),
    note: z.string().max(200).optional(),
    done: z.boolean().optional(),
  })
  .refine((r) => r.deltaMin != null || r.done != null, {
    message: "Log minutes, mark it done, or both.",
  });
export type LogProjectStepRequest = z.infer<typeof LogProjectStepRequest>;

/** Engine-computed per-step plan (never stored — recomputed like a day plan). */
export const ProjectStepPlan = z.object({
  stepId: z.string(),
  /** PERT expected effort te, minutes. */
  effortMin: z.number(),
  remainingMin: z.number(),
  /** CPM float in days; 0 or less ⇒ critical (GAO-16-89G convention). */
  slackDays: z.number().optional(),
  critical: z.boolean().default(false),
  /** Waiting on unfinished dependencies. */
  blocked: z.boolean().default(false),
  plannedStart: z.iso.date().optional(),
  plannedFinish: z.iso.date().optional(),
  sessions: z
    .array(z.object({ date: z.iso.date(), minutes: z.number().int() }))
    .default([]),
});
export type ProjectStepPlan = z.infer<typeof ProjectStepPlan>;

/** Buffer-burn health (CCPM fever chart). Comfort cues, never alarms. */
export const ProjectHealth = z.enum([
  "ahead",
  "on-track",
  "at-risk",
  "behind",
  "done",
]);
export type ProjectHealth = z.infer<typeof ProjectHealth>;

export const ProjectSchedule = z.object({
  projectId: z.string(),
  steps: z.array(ProjectStepPlan).default([]),
  projectedFinish: z.iso.date().optional(),
  /** Honest range, not false precision (merge bias: the deterministic date is
   *  an optimistic floor — GAO-16-89G; MacCrimmon & Ryavec 1962). */
  finishP50: z.iso.date().optional(),
  finishP85: z.iso.date().optional(),
  totalRemainingMin: z.number().default(0),
  /** Aggregated project buffer, days (CCPM; sized from PERT spread). */
  bufferDays: z.number().default(0),
  /** Buffer consumed vs chain complete — the fever-chart pair. */
  bufferConsumedPct: z.number().default(0),
  chainCompletePct: z.number().default(0),
  health: ProjectHealth.default("on-track"),
  notes: z.array(z.string()).default([]),
});
export type ProjectSchedule = z.infer<typeof ProjectSchedule>;

/** List row: the project plus computed vitals (server/local computed). */
export const ProjectListItem = z.object({
  project: Project,
  stepsTotal: z.number().int().default(0),
  stepsDone: z.number().int().default(0),
  remainingMin: z.number().default(0),
  health: ProjectHealth.default("on-track"),
  projectedFinish: z.iso.date().optional(),
  nextSession: z
    .object({ date: z.iso.date(), minutes: z.number().int() })
    .optional(),
});
export type ProjectListItem = z.infer<typeof ProjectListItem>;

/** Detail payload: entity + steps + the computed schedule. */
export const ProjectDetail = z.object({
  project: Project,
  steps: z.array(ProjectStep).default([]),
  schedule: ProjectSchedule,
});
export type ProjectDetail = z.infer<typeof ProjectDetail>;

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

/** The Life anchor a chat card (and its live-refresh signal) belongs to. */
export const ChatCardAnchor = z.enum([
  "commitment",
  "amenity",
  "practice",
  "rhythm",
  "media",
  "pursuit",
  "exam",
  "todo",
  "reminder",
  "quotas",
  // Day-plan timeline block, a project + its steps, and settings-type anchors
  // (focus style, one-off wake time) — added for the pre-commit preview card,
  // which spans every mutating tool, not just the profile-embedded anchors.
  "block",
  "project",
  "settings",
  // The user's own surface (Life → Me): About-you fields (wake/sleep/social
  // battery/bio), essentials, and Pendi's read-on-you (understanding).
  "profile",
]);
export type ChatCardAnchor = z.infer<typeof ChatCardAnchor>;

/** One labeled row of a "filled-out form" card — always preformatted strings. */
export const ChatCardField = z.object({
  label: z.string().max(40),
  value: z.string().max(200),
});
export type ChatCardField = z.infer<typeof ChatCardField>;

/**
 * A structured card attached to a tool result, rendered by the chat UI as a
 * rich confirmation (poster art, filled-out form rows). UI-only: the model
 * never sees cards — its view stays ToolOutcome.result.
 */
export const ChatCard = z.discriminatedUnion("kind", [
  // Poster card: a tracked library/media item.
  z.object({
    kind: z.literal("media"),
    title: z.string().max(200),
    mediaKind: MediaKind,
    /** Provider CDN art (https only); absent → the UI shows a kind icon. */
    imageUrl: z.url().optional(),
    subtitle: z.string().max(120).optional(),
    /** tracked_media id, for the "Edit" affordance. */
    entityId: z.string().optional(),
  }),
  // "Filled-out form" card: an anchor was created or updated.
  z.object({
    kind: z.literal("anchor"),
    anchor: ChatCardAnchor,
    verb: z.enum(["created", "updated"]),
    title: z.string().max(200),
    fields: z.array(ChatCardField).max(12).default([]),
    entityId: z.string().optional(),
  }),
  // Slim confirmation card for removals.
  z.object({
    kind: z.literal("removed"),
    anchor: ChatCardAnchor,
    title: z.string().max(200),
  }),
  // Pre-commit PREVIEW: the filled-out form the tool WILL write, shown pending
  // with Confirm / Edit / Cancel. Nothing is saved until the user confirms and
  // the tool is re-called with confirm:true. `action` drives the confirm
  // label + tone (remove = destructive).
  z.object({
    kind: z.literal("preview"),
    anchor: ChatCardAnchor,
    action: z.enum(["create", "update", "remove"]),
    title: z.string().max(200),
    fields: z.array(ChatCardField).max(12).default([]),
    /** Provider CDN art (https only) for media previews; absent → kind icon. */
    imageUrl: z.url().optional(),
    /** The exact tool call that commits THIS preview alone. Clicking Confirm
     *  re-issues it verbatim with confirm:true (`POST /chat/commit`), so a turn
     *  with several previews commits one form per click — never the whole batch.
     *  Absent on legacy cards, which fall back to the old "reply yes" path. */
    commit: z
      .object({ tool: z.string(), input: z.record(z.string(), z.unknown()) })
      .optional(),
    /** The user declined this preview. Persisted so a reopened/reloaded chat
     *  shows it settled ("Dismissed", read-only) instead of re-offering the
     *  Confirm/Cancel buttons — the mirror of a committed preview's swap. */
    dismissed: z.boolean().optional(),
  }),
  // Poster-strip PICKER: media search matches rendered as a tappable carousel.
  // Each tile carries the exact track_media call that adds THAT title, so a
  // tap commits one item through the same per-card commit endpoint previews
  // use — never the whole strip. Purely additive: the model keeps seeing the
  // search result JSON and can still preview via track_media for a spoken pick.
  z.object({
    kind: z.literal("media_picker"),
    items: z
      .array(
        z.object({
          title: z.string().max(200),
          /** "2021 · Anime · AniList" style caption under the poster. */
          subtitle: z.string().max(120).optional(),
          mediaKind: MediaKind,
          /** Provider CDN art (https only); absent → the UI shows a kind icon. */
          imageUrl: z.url().optional(),
          /** The exact tool call that adds THIS title (write flag forced on). */
          commit: z.object({
            tool: z.string(),
            input: z.record(z.string(), z.unknown()),
          }),
          /** Settled: this tile was committed. Persisted (like a preview's
           *  `dismissed`) so a reloaded chat shows an Added badge instead of
           *  re-offering the tile. */
          added: z.boolean().optional(),
        }),
      )
      .min(1)
      .max(8),
  }),
]);
export type ChatCard = z.infer<typeof ChatCard>;

/** Confirm one previewed change: re-run its exact tool with confirm forced on.
 *  Bound to the caller's own account server-side, so it can only touch their
 *  own data — the same reach the chat itself already has. */
export const ChatCommitRequest = z.object({
  tool: z.string().min(1).max(80),
  input: z.record(z.string(), z.unknown()),
});
export type ChatCommitRequest = z.infer<typeof ChatCommitRequest>;

/** The committed outcome: a one-line summary, the "it's done" card, and whether
 *  the day plan moved (so the UI can nudge Today). */
export const ChatCommitResult = z.object({
  summary: z.string(),
  card: ChatCard.optional(),
  planUpdated: z.boolean().default(false),
});
export type ChatCommitResult = z.infer<typeof ChatCommitResult>;

export const ChatToolUse = z.object({
  name: z.string(),
  /** One human line for the activity chip ("Moved Reading to 21:00"). */
  summary: z.string(),
  /** Rich card for the chat UI; absent → the plain chip renders. */
  card: ChatCard.optional(),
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
    card: ChatCard.optional(),
  }),
  z.object({
    type: z.literal("plan_updated"),
    dates: z.array(z.iso.date()),
  }),
  // Mid-turn client delegation: the server asks THIS browser to run a keyless
  // media lookup (AniList / TVmaze / Open Library — all CORS-open) on the
  // user's own IP and post the results back to `POST /chat/lookup`. Sent only
  // when the request announced `lookups: true`; the server falls back to a
  // server-side search if no answer arrives in time, so a closed tab or an
  // old client never stalls a turn.
  z.object({
    type: z.literal("lookup"),
    id: z.string(),
    query: z.string(),
    kind: MediaKind.optional(),
  }),
  z.object({ type: z.literal("error"), message: z.string() }),
  z.object({ type: z.literal("done") }),
]);
export type ChatStreamEvent = z.infer<typeof ChatStreamEvent>;

/**
 * One media hit as the lookup CALLBACK accepts it — the strict trust boundary
 * for browser-supplied data. Unlike `MediaSearchResult` (shaped for what real
 * providers return), every string here is bounded, art/links are https-only,
 * and numbers are finite and plausible: these rows flow into the model's
 * context, the picker card, and — via a tile tap — `track_media`, whose `url`
 * renders as a clickable link. The server REJECTS violations rather than
 * trimming them; an honest client shapes its rows with
 * {@link toChatLookupResults} first, so a rejection only ever means a
 * tampered payload (the turn then just falls back to a server-side search).
 */
export const ChatLookupMedia = z.object({
  provider: z.string().min(1).max(24),
  externalId: z.string().min(1).max(64),
  kind: MediaKind,
  title: z.string().min(1).max(200),
  imageUrl: z.string().startsWith("https://").max(500).optional(),
  year: z.number().int().min(1000).max(3000).optional(),
  url: z.string().startsWith("https://").max(500).optional(),
  subtitle: z.string().max(200).optional(),
  meta: z
    .object({
      hltbMainHours: z.number().finite().min(0).max(10_000).optional(),
      hltbMainExtraHours: z.number().finite().min(0).max(10_000).optional(),
      hltbCompletionistHours: z.number().finite().min(0).max(10_000).optional(),
      episodes: z.number().int().min(0).max(100_000).optional(),
      runtimeMin: z.number().int().min(0).max(100_000).optional(),
    })
    .optional(),
});
export type ChatLookupMedia = z.infer<typeof ChatLookupMedia>;

/** The client's answer to a `lookup` stream event: what the browser-side
 *  keyless `searchMedia` returned, in the bounded callback shape. Scoped to
 *  the caller's own in-flight turn (unguessable id, owner-checked, one-shot). */
export const ChatLookupResult = z.object({
  id: z.string().min(8).max(64),
  results: z.array(ChatLookupMedia).max(40),
  /** Which keyless providers answered — merged into the response's provider
   *  list so "no provider answered" stays truthful. */
  providers: z.array(z.string().min(1).max(20)).max(8).default([]),
});
export type ChatLookupResult = z.infer<typeof ChatLookupResult>;

/** Shape real provider hits into the bounded callback form: drop nulls,
 *  non-https art/links, off-range numbers, and oversize strings, so an honest
 *  client always passes the server's strict {@link ChatLookupResult} parse. */
export function toChatLookupResults(
  results: MediaSearchResult[],
): ChatLookupMedia[] {
  const https = (u?: string | null): string | undefined =>
    u && u.startsWith("https://") && u.length <= 500 ? u : undefined;
  const bounded = (
    n: number | null | undefined,
    max: number,
    integer: boolean,
  ): number | undefined =>
    typeof n === "number" &&
    Number.isFinite(n) &&
    n >= 0 &&
    n <= max &&
    (!integer || Number.isInteger(n))
      ? n
      : undefined;
  return results.slice(0, 40).flatMap((r) => {
    const title = r.title?.trim().slice(0, 200);
    if (!title || !r.provider || !r.externalId) return [];
    const meta = {
      hltbMainHours: bounded(r.meta?.hltbMainHours, 10_000, false),
      hltbMainExtraHours: bounded(r.meta?.hltbMainExtraHours, 10_000, false),
      hltbCompletionistHours: bounded(
        r.meta?.hltbCompletionistHours,
        10_000,
        false,
      ),
      episodes: bounded(r.meta?.episodes, 100_000, true),
      runtimeMin: bounded(r.meta?.runtimeMin, 100_000, true),
    };
    const metaEntries = Object.fromEntries(
      Object.entries(meta).filter(([, v]) => v !== undefined),
    );
    const imageUrl = https(r.imageUrl);
    const url = https(r.url);
    const year =
      r.year != null &&
      Number.isInteger(r.year) &&
      r.year >= 1000 &&
      r.year <= 3000
        ? r.year
        : undefined;
    const subtitle = r.subtitle?.trim().slice(0, 200);
    return [
      {
        provider: r.provider.slice(0, 24),
        externalId: r.externalId.slice(0, 64),
        kind: r.kind,
        title,
        ...(imageUrl ? { imageUrl } : {}),
        ...(year !== undefined ? { year } : {}),
        ...(url ? { url } : {}),
        ...(subtitle ? { subtitle } : {}),
        ...(Object.keys(metaEntries).length ? { meta: metaEntries } : {}),
      },
    ];
  });
}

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
  /**
   * An existing message changed — edited, soft-deleted, or had its link embeds
   * resolved. Coarse: carries only the id; the client refetches that one message
   * (which comes back masked if deleted) and patches the open thread by id +
   * refreshes the conversation list preview.
   */
  z.object({
    type: z.literal("message.updated"),
    conversationId: z.string(),
    messageId: z.string(),
  }),
  /**
   * A message's reactions changed (someone added/removed one). Coarse like the
   * rest: carries only the ids; the client refetches that one message (which
   * comes back with fresh `reactions[]`) and patches the open thread by id. The
   * actor patches its own optimistic toggle locally and ignores its own echo.
   */
  z.object({
    type: z.literal("message.reaction"),
    conversationId: z.string(),
    messageId: z.string(),
  }),
  /** A connection whose story you're allowed to see posted one — refetch the
   *  rings. Coarse like the rest; the client refetches the feed on receipt. */
  z.object({ type: z.literal("story.created"), authorId: z.string() }),
  /**
   * `userId` changed their availability *content* — open-hours windows or their
   * day schedule (the free/busy that feeds mutual free-time). Sent to everyone
   * who can see them (accepted friends + circle co-members). Carries the userId
   * so a viewer recomputes only when it's the friend they're looking at or a
   * member of the circle they're viewing — distinct from `friends.changed` /
   * `circle.changed`, which signal relationship / sharing changes.
   */
  z.object({ type: z.literal("availability.changed"), userId: z.string() }),
  /** A group project's members / settings / steps changed — refetch it. */
  z.object({ type: z.literal("project.changed"), projectId: z.string() }),
  /**
   * A group project's step changed hands or state (assigned, logged, done).
   * Coarse: carries ids only; the client refetches the project. `assigneeId`
   * lets the assignee's client surface a gentle "this one's yours now".
   */
  z.object({
    type: z.literal("project.step.changed"),
    projectId: z.string(),
    stepId: z.string(),
    assigneeId: z.string().optional(),
  }),
  /**
   * The signed-in user's subscription / entitlement changed (trial started,
   * charged, cancelled, refunded, grace, comp granted/revoked, …). Coarse and
   * payload-less on purpose: the client NEVER trusts a value in the event — it
   * always refetches `GET /subscription` for the authoritative entitlement.
   */
  z.object({ type: z.literal("subscription.changed") }),
  /**
   * A tracker comparison the user takes part in moved: its membership or
   * settings changed, or one of its members logged into the tracker they bound
   * to it. Coarse like the rest — one event for both, carrying only the id, and
   * the client refetches that comparison's series. Deliberately NOT two events:
   * the client's response to either is the same refetch, and splitting them
   * would leak WHICH member logged to everyone on the stream.
   */
  z.object({ type: z.literal("comparison.changed"), comparisonId: z.string() }),
]);
export type RealtimeEvent = z.infer<typeof RealtimeEvent>;

/**
 * Events the ADMIN dashboard listens for over its own SSE stream, fed by the
 * RabbitMQ event bus (`realtime.admin.*`). Like {@link RealtimeEvent} these are
 * coarse refresh cues, never trusted data: the admin UI refetches the affected
 * slice (subscribers / codes / users / moderation) when one arrives. Optional
 * ids are hints for future targeted patching, safe to ignore.
 */
export const AdminEvent = z.discriminatedUnion("type", [
  /** SSE handshake frame — sent once when the stream opens. */
  z.object({ type: z.literal("ready") }),
  /** A subscription / entitlement changed (charge, refund, comp, grace, …). */
  z.object({
    type: z.literal("billing.changed"),
    userId: z.string().optional(),
  }),
  /** An access code was redeemed (its redemption count moved). */
  z.object({
    type: z.literal("code.redeemed"),
    code: z.string().optional(),
    userId: z.string().optional(),
  }),
  /** A new user signed up. */
  z.object({ type: z.literal("user.created"), userId: z.string().optional() }),
  /** A moderation report was filed or its status changed. */
  z.object({ type: z.literal("moderation.changed") }),
  /**
   * An operator-attention billing signal — something no automated path can
   * fully resolve: a store subscription moved between accounts (store_transfer),
   * two billing methods active at once (duplicate_billing), a refund that
   * failed at the provider (refund_failed), an abuse block placed on a user
   * whose store sub keeps billing (store_sub_blocked), an admin web-cancel
   * that left a live store sub behind (store_sub_remains), or a live store
   * event dropped by sticky revocation — the store may still be charging a
   * revoked user (store_sub_kept_revoked). Like every AdminEvent it is a
   * refresh cue, not trusted data — the dashboard refetches its alerts.
   */
  z.object({
    type: z.literal("billing.alert"),
    kind: z.enum([
      "store_transfer",
      "duplicate_billing",
      "refund_failed",
      "store_sub_blocked",
      "store_sub_remains",
      "store_sub_kept_revoked",
      // A Dodo refund/dispute whose user could not be resolved: the money
      // moved but no entitlement was revoked (persisted as a billing_alert
      // row while Dodo retries the webhook).
      "orphaned_revocation",
      // A LIVE store subscription that grants NO entitlement: the store is
      // charging the user while reconcile derives `expired` — a dashboard
      // misconfig (product not attached to the entitlement / entitlement id
      // mismatch) no automated path can fix (store_unmapped_sub).
      "store_unmapped_sub",
    ]),
    userId: z.string().optional(),
    userIds: z.array(z.string()).optional(),
    message: z.string().optional(),
  }),
]);
export type AdminEvent = z.infer<typeof AdminEvent>;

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

// ── Clock windows: the one merge rule, shared by the server and the graph ────
//
// A stretch of one day, as two `ClockTime`s. `ClockTime` is zero-padded 24-hour
// "HH:MM", so LEXICOGRAPHIC order is chronological order and every comparison
// below is a plain string compare — no parsing, no Date, no timezone.

/** A stretch of one calendar day, wall-clock. Half-open: `start` is covered,
 *  `end` is not, so 09:00–12:00 and 12:00–14:00 touch without overlapping. */
export type ClockWindow = { start: string; end: string };

/** Does this window cover at least one minute? Windows are half-open, so an
 *  `end` equal to (or before) `start` covers nothing at all. Exported because
 *  the request schema and the merge below must agree on the answer. */
export function isOrderedClockWindow(w: ClockWindow): boolean {
  return w.start < w.end;
}

/**
 * The canonical shape of a day's free-time windows: sorted, and merged so that
 * no two windows overlap OR touch. 09:00–12:00 plus 11:00–14:00 is one
 * 09:00–14:00; so is 09:00–12:00 plus 12:00–14:00, because a seam between two
 * abutting windows is a line the user never drew.
 *
 * ONE implementation on purpose. The server runs this before every write (its
 * answer is the truth) and the graph runs it to paint the same result before
 * the round trip lands. Two copies would drift, and the drift would show as
 * the UI rendering a merge the server did not perform — invisible until a
 * refetch silently rearranged someone's day.
 *
 * Total: windows that cover nothing (`end <= start`) are dropped rather than
 * throwing, so a caller can never persist a backwards window. Inputs are
 * assumed to be well-formed `ClockTime` — the request schema and the database
 * are the two sources, and both are already constrained to it.
 */
export function mergeClockWindows(
  windows: readonly ClockWindow[],
): ClockWindow[] {
  const sorted = windows
    .filter(isOrderedClockWindow)
    .map((w) => ({ start: w.start, end: w.end }))
    .sort((a, b) =>
      a.start === b.start
        ? a.end < b.end
          ? -1
          : a.end > b.end
            ? 1
            : 0
        : a.start < b.start
          ? -1
          : 1,
    );
  const out: ClockWindow[] = [];
  for (const w of sorted) {
    const last = out[out.length - 1];
    // Sorted by start, so `w.start <= last.end` covers both cases at once:
    // overlapping (strictly less) and merely touching (equal).
    if (last && w.start <= last.end) {
      if (w.end > last.end) last.end = w.end;
    } else {
      out.push(w);
    }
  }
  return out;
}

/** A hand-marked "I'm free here" window — the availability graph's one shape.
 *  Purely manual (the whole point: no computed free/busy behind it), shown to
 *  the friends/circle-mates the surface already connects you to. `user` is the
 *  id; the surfaces showing marks already hold the PublicUsers (the friend
 *  edge, the circle's members).
 *
 *  A user may mark SEVERAL windows on one date. Every server write re-merges
 *  the date through `mergeClockWindows`, so what comes back is normally
 *  disjoint and non-touching per person. RENDER WHAT YOU ARE GIVEN rather than
 *  assuming it: there is no unique index behind that, and two writes racing on
 *  one date are not serialized (see `saveWindow` in the marks repository), so a
 *  read can catch one person's windows overlapping. It self-corrects on the
 *  next write to that date; a UI that divides by "windows can't overlap" would
 *  not.
 */
export const AvailabilityMark = z.object({
  /**
   * OPAQUE, server-assigned handle for one drawn window. Never parse it and
   * never assume it encodes anything: rows written before multi-window support
   * derive it from the old composite `[user, date]` record id and DO encode
   * both, rows written since derive it from a random record id and encode
   * neither. It identifies a window only in combination with its owner — the
   * server scopes every write by the caller's user id as well.
   *
   * ABSENT means "this is not a persisted mark". The computed free-time layer
   * (`getAvailabilityFree`) reuses this shape for schedule-derived segments,
   * which nobody drew and nothing can update or delete. Every row from the
   * marks endpoint carries one — see `SavedAvailabilityMark`.
   *
   * Absent is the ONLY way to say that: `.min(1)`, so `""` is not a third
   * state. Every id-bearing schema here agrees, because a UI asks "is this
   * addressable?" with whichever of `m.id !== undefined`, `m.id != null` and
   * `if (m.id)` came to hand, and `""` answers those three differently.
   */
  id: z.string().min(1).optional(),
  user: z.string(),
  date: z.iso.date(),
  start: ClockTime,
  end: ClockTime,
});
export type AvailabilityMark = z.infer<typeof AvailabilityMark>;

/** A mark as the marks endpoint returns it: persisted, and therefore always
 *  addressable. Use this wherever a row must be editable/deletable, so a
 *  computed segment (no id) can't be handed to a delete by mistake.
 *
 *  `.min(1)`, matching both DTOs on the other half of the contract. Required-
 *  but-possibly-empty would be a guard with a hole in exactly the shape it
 *  guards against: `""` would parse here, render a bar, and then be refused by
 *  `DeleteAvailabilityMarkRequest` — a mark the user can see and cannot
 *  delete, which is the failure this type exists to make impossible. Extended
 *  off the UNREFINED `AvailabilityMark`, so no `.omit()`/`.partial()` trap. */
export const SavedAvailabilityMark = AvailabilityMark.extend({
  id: z.string().min(1),
});
export type SavedAvailabilityMark = z.infer<typeof SavedAvailabilityMark>;

/** Draw one free-time window (a drag on the graph); end must be after start.
 *
 *  `id` absent = create a new window on that date. `id` present = re-draw THAT
 *  window (a move, a resize) — including onto a different `date`, which moves
 *  it rather than cloning it. Either way the server merges the result into the
 *  date's existing windows, so a drag across a neighbour yields one wider
 *  window rather than two overlapping bars, and its answer — not the client's
 *  optimistic mirror of it — is the truth. An `id` that names no window at all
 *  is treated as a create: the id says which window is being edited, it is not
 *  a lock, and a stale one must not throw away the user's drag.
 */
export const SaveAvailabilityMarkRequest = z
  .object({
    /** `.min(1)` deliberately, matching `DeleteAvailabilityMarkRequest`: an id
     *  is either absent or a non-empty opaque token, and the two halves of the
     *  same contract must not disagree about which. Without it `""` parses,
     *  and a server then has to decide for itself whether the empty string
     *  means "create" or "edit the window called ''" — two readings of one
     *  value, in code that has no reason to hold both. */
    id: z.string().min(1).optional(),
    date: z.iso.date(),
    start: ClockTime,
    end: ClockTime,
  })
  .refine((m) => isOrderedClockWindow(m), {
    message: "end must be after start",
  });
export type SaveAvailabilityMarkRequest = z.infer<
  typeof SaveAvailabilityMarkRequest
>;

/** Remove ONE drawn window, addressed by its opaque id. Idempotent: an id that
 *  names no window of the caller's is a no-op, not an error — the caller asked
 *  for it to be gone and it is. */
export const DeleteAvailabilityMarkRequest = z.object({
  id: z.string().min(1),
});
export type DeleteAvailabilityMarkRequest = z.infer<
  typeof DeleteAvailabilityMarkRequest
>;

/** Clear EVERY window I drew on one date (the day's ×). Kept alongside the
 *  per-window delete because that gesture exists and losing it would be a
 *  regression. */
export const ClearAvailabilityMarksRequest = z.object({
  date: z.iso.date(),
});
export type ClearAvailabilityMarksRequest = z.infer<
  typeof ClearAvailabilityMarksRequest
>;

/** A circle free window annotated with WHICH members are free in it — powers the
 *  group view's avatars and the "at least N free" subset slider. */
export const CircleFreeWindow = z.object({
  date: z.iso.date(),
  start: ClockTime,
  end: ClockTime,
  /** Member userIds free during this whole window. */
  userIds: z.array(z.string()),
});
export type CircleFreeWindow = z.infer<typeof CircleFreeWindow>;

/** Per-circle availability: each member's sharing status (so the UI can say who
 *  has/hasn't shared) plus the candidate free windows with member attribution. */
export const CircleAvailability = z.object({
  members: z.array(z.object({ userId: z.string(), shares: z.boolean() })),
  windows: z.array(CircleFreeWindow),
});
export type CircleAvailability = z.infer<typeof CircleAvailability>;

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

// ── Message media (provider-neutral attachment) ──────────────────────────────
// A message can carry one attachment alongside (or instead of) its text. The
// shape is deliberately provider-neutral: `source` says where it came from and
// `kind` what it is, so the gif/sticker/clip/meme picker (source "klipy"), and
// LATER user uploads (source "upload", kind image/video) and custom emoji, all
// ride the same field, the same wire, and the same bubble renderer. `sourceId`
// is the provider slug used for share/report tracking. Media renders directly
// from the provider/CDN url (see ClipItem for the Klipy picker contract).

export const MessageMediaKind = z.enum([
  "gif",
  "sticker",
  "clip",
  "meme",
  "image",
  "video",
  "file",
  "audio",
]);
export type MessageMediaKind = z.infer<typeof MessageMediaKind>;

/**
 * A voice note's precomputed amplitude bars (0–100), sampled at record time so
 * every viewer renders the same waveform without decoding the audio — Safari
 * can't decode a Chrome-recorded WebM/Opus blob, so peaks travel on the wire.
 */
export const VOICE_WAVEFORM_BARS = 48;

/** Where a media attachment originated. Extend as new sources are added. */
export const MessageMediaSource = z.enum(["klipy", "upload"]);
export type MessageMediaSource = z.infer<typeof MessageMediaSource>;

/**
 * An attachment carried by a message. `url` is the display rendition (animated
 * webp/gif, or mp4 for clips); `previewUrl` a lighter still/loop for lists.
 * `width`/`height` drive the bubble's aspect box so it never reflows on load.
 */
export const MessageMedia = z.object({
  kind: MessageMediaKind,
  source: MessageMediaSource,
  url: z.url(),
  previewUrl: z.url().optional(),
  mp4Url: z.url().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  /** base64 placeholder shown while the media loads (Klipy `blur_preview`). */
  blurPreview: z.string().optional(),
  title: z.string().max(200).optional(),
  mimeType: z.string().max(100).optional(),
  /** Provider slug for share/report tracking + de-dup (e.g. Klipy). */
  sourceId: z.string().max(256).optional(),
  /** Original filename + byte size, for uploaded image/video/file attachments. */
  filename: z.string().max(256).optional(),
  size: z.number().int().nonnegative().optional(),
  /** Voice note: clip length in ms, so the player shows the duration up front. */
  durationMs: z
    .number()
    .int()
    .nonnegative()
    .max(6 * 60 * 60 * 1000)
    .optional(),
  /** Voice note: VOICE_WAVEFORM_BARS amplitude samples (0–100) for the player. */
  waveform: z.array(z.number().min(0).max(100)).max(128).optional(),
});
export type MessageMedia = z.infer<typeof MessageMedia>;

/** Short label for a media message in previews / notifications / realtime. */
export function mediaPreviewLabel(kind: MessageMediaKind): string {
  switch (kind) {
    case "gif":
      return "GIF";
    case "sticker":
      return "Sticker";
    case "clip":
      return "Clip";
    case "meme":
      return "Meme";
    case "video":
      return "Video";
    case "image":
      return "Photo";
    case "file":
      return "File";
    case "audio":
      return "Voice note";
  }
}

/** Caps shared by client + server. */
export const MAX_REPLIES = 5;
export const MAX_ATTACHMENTS = 10;
/** Per-attachment upload cap used when MESSAGE_ATTACHMENT_MAX_BYTES is unset. */
export const DEFAULT_MESSAGE_ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;

/** Public media limits the client reads (GET /config/media) to gate uploads and
 *  size voice-note recordings before presigning, instead of hardcoding the cap. */
export const MediaConfig = z.object({
  maxUploadBytes: z.number().int().positive(),
});
export type MediaConfig = z.infer<typeof MediaConfig>;

// ── Send-time attachment input ───────────────────────────────────────────────
// What the client may send. Discriminated by `source`: a Klipy pick echoes its
// CDN urls back; an upload references the server-side S3 KEY (never a client url)
// which the server validates against the user's prefix + HEADs, then mints a
// presigned GET on read. This is why uploads can't smuggle an arbitrary url.

export const KlipyAttachmentInput = z.object({
  source: z.literal("klipy"),
  kind: z.enum(["gif", "sticker", "clip", "meme"]),
  url: z.url(),
  previewUrl: z.url().optional(),
  mp4Url: z.url().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  blurPreview: z.string().optional(),
  title: z.string().max(200).optional(),
  sourceId: z.string().max(256).optional(),
});

export const UploadAttachmentInput = z.object({
  source: z.literal("upload"),
  // `gif`/`sticker` cover a self-uploaded animated WebP from the media library;
  // the key then lives under `library/…` rather than `messages/…` (see the
  // server's normalizeAttachments prefix allowlist). `audio` is a recorded voice
  // note; the server re-derives the render kind from the mime regardless.
  kind: z.enum(["image", "video", "file", "gif", "sticker", "audio"]),
  /** S3 object key under the sender's `messages/{userId}/…` (or `library/…`) prefix. */
  key: z.string().min(1).max(512),
  mimeType: z.string().max(100),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  filename: z.string().max(256).optional(),
  size: z.number().int().nonnegative().optional(),
  /** Voice note metadata (carried through to MessageMedia for the player). */
  durationMs: z
    .number()
    .int()
    .nonnegative()
    .max(6 * 60 * 60 * 1000)
    .optional(),
  waveform: z.array(z.number().min(0).max(100)).max(128).optional(),
});

export const SendAttachment = z.discriminatedUnion("source", [
  KlipyAttachmentInput,
  UploadAttachmentInput,
]);
export type SendAttachment = z.infer<typeof SendAttachment>;

/**
 * A resolved link preview attached to a message. `embedUrl` is set only for
 * video platforms (YouTube/Vimeo/…) — it's an iframe src; otherwise the embed is
 * an OG card (title/description/thumbnail).
 */
export const MessageEmbed = z.object({
  url: z.url(),
  title: z.string().max(300).optional(),
  description: z.string().max(1000).optional(),
  thumbnailUrl: z.url().optional(),
  siteName: z.string().max(200).optional(),
  embedUrl: z.url().optional(),
});
export type MessageEmbed = z.infer<typeof MessageEmbed>;

/**
 * A known video/audio provider → an embeddable iframe `src`. Pure + dependency-
 * free, so ONE table drives both the server embed service (which unfurls DM /
 * circle links) AND the client chat renderers (which unfurl links the AI chat
 * would otherwise show as plain text). The captured id is validated by the regex,
 * so the resulting `src` is always an allowlist-computed URL — never raw text.
 * `host` is the page the iframe rides on (Twitch/Kick require it as `parent`).
 */
export const VIDEO_EMBED_RULES: {
  match: RegExp;
  embed: (m: RegExpExecArray, host: string) => string;
}[] = [
  {
    match:
      /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|live\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/,
    // Privacy-enhanced host: it sets fewer referrer/consent gates than
    // www.youtube.com, which is friendlier to embedded WebViews (Tauri) and to
    // per-video embed policies — the common cause of "the player just won't load".
    embed: (m) => `https://www.youtube-nocookie.com/embed/${m[1]}`,
  },
  {
    match: /vimeo\.com\/(?:video\/)?(\d+)/,
    embed: (m) => `https://player.vimeo.com/video/${m[1]}`,
  },
  {
    match: /dailymotion\.com\/video\/([a-zA-Z0-9]+)/,
    embed: (m) => `https://www.dailymotion.com/embed/video/${m[1]}`,
  },
  {
    match: /clips\.twitch\.tv\/([a-zA-Z0-9_-]+)/,
    embed: (m, host) =>
      `https://clips.twitch.tv/embed?clip=${m[1]}&parent=${host}`,
  },
  {
    match: /twitch\.tv\/videos\/(\d+)/,
    embed: (m, host) =>
      `https://player.twitch.tv/?video=${m[1]}&parent=${host}`,
  },
  {
    match: /streamable\.com\/([a-zA-Z0-9]+)/,
    embed: (m) => `https://streamable.com/e/${m[1]}`,
  },
  {
    match: /kick\.com\/[^/]+\/clips\/([a-zA-Z0-9_-]+)/,
    embed: (m) => `https://kick.com/embed/clip/${m[1]}`,
  },
  {
    match:
      /(?:open\.)?spotify\.com\/(track|album|playlist|episode|show)\/([a-zA-Z0-9]+)/,
    embed: (m) => `https://open.spotify.com/embed/${m[1]}/${m[2]}`,
  },
];

/** Map a URL to an embeddable iframe src (or undefined). Pure; shared server+client. */
export function resolveVideoEmbed(
  url: string,
  host = "localhost",
): string | undefined {
  for (const rule of VIDEO_EMBED_RULES) {
    const m = rule.match.exec(url);
    if (m) return rule.embed(m, host);
  }
  return undefined;
}

/** Match http(s) URLs in free text (a message body or an AI reply). */
export const URL_RE = /https?:\/\/[^\s<>"')]+/g;

/**
 * Detect embeddable video/audio URLs in free text → embed cards (`{ url, embedUrl }`),
 * deduped by iframe src and capped. This is what lets the AI chat show a real player
 * for a link Pendi mentions (the DM/circle path unfurls the same links server-side).
 * Every `embedUrl` is an allowlist-computed src from a captured id, so it is safe to
 * put straight into an `<iframe src>` — the model's raw text never becomes the src.
 */
export function detectVideoEmbeds(
  text: string,
  host = "localhost",
  cap = 2,
): MessageEmbed[] {
  const urls = text.match(URL_RE);
  if (!urls) return [];
  const out: MessageEmbed[] = [];
  const seen = new Set<string>();
  for (const url of urls) {
    const embedUrl = resolveVideoEmbed(url, host);
    if (!embedUrl || seen.has(embedUrl)) continue;
    seen.add(embedUrl);
    out.push({ url, embedUrl });
    if (out.length >= cap) break;
  }
  return out;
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

// ── Reactions ────────────────────────────────────────────────────────────────
// A reaction is either a native `unicode` glyph or a `custom` library
// emoji/sticker (referenced by its `:shortcode:`, with a resolved `imageUrl`).
// Per message we send a grouped summary — one row per distinct value — so the
// bubble can render `[👍 3] [:partyblob: 1]` and tint the viewer's own.

export const ReactionKind = z.enum(["unicode", "custom"]);
export type ReactionKind = z.infer<typeof ReactionKind>;

/** Max distinct characters a reaction `value` may hold (a unicode emoji or a shortcode). */
export const REACTION_VALUE_MAX = 64;

/** A grouped reaction on a message (one entry per distinct value). */
export const ReactionSummary = z.object({
  /** Unicode glyph(s) for `unicode`; the `:shortcode:` for `custom`. */
  value: z.string().max(REACTION_VALUE_MAX),
  kind: ReactionKind,
  count: z.number().int().nonnegative(),
  /** Whether the requesting viewer is among the reactors. */
  me: z.boolean(),
  /** Resolved image for a `custom` emoji/sticker (absent for `unicode`). */
  imageUrl: z.url().optional(),
});
export type ReactionSummary = z.infer<typeof ReactionSummary>;

/** A single human/circle message. `clientMsgId` is the client's idempotency key. */
export const Message = z.object({
  id: z.string(),
  conversationId: z.string(),
  scope: z.enum(["dm", "circle"]),
  sender: PublicUser,
  // May be empty for an attachment-only message; capped otherwise. A message
  // always has text OR an attachment — enforced on the send request, not here.
  text: z.string().max(4000),
  /** Attachments (Klipy picks + user uploads), with resolved urls. */
  attachments: z.array(MessageMedia).default([]),
  /** Snapshots of the message(s) this one replies to, frozen at send. */
  replyTos: z.array(MessageReply).default([]),
  /** Resolved link previews (OG cards + video iframes), filled async. */
  embeds: z.array(MessageEmbed).default([]),
  /** Grouped emoji/sticker reactions on this message, with the viewer's own flagged. */
  reactions: z.array(ReactionSummary).default([]),
  /** Set once the message has been edited. */
  editedAt: z.iso.datetime().optional(),
  /** Soft-delete tombstone — when true, text/attachments/embeds are masked. */
  deleted: z.boolean().optional(),
  deletedAt: z.iso.datetime().optional(),
  deletedBy: z.string().optional(),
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
  /** A presigned GET URL for the circle's uploaded photo, when kind === "circle"
   *  and one is set. Falls back to emoji/color when absent. */
  iconUrl: z.string().optional(),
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

export const SendMessageRequest = z
  .object({
    // Trim first so whitespace-only captions collapse to empty; stored text has
    // no padding. Optional because an attachment-only message is allowed — the
    // refine below requires text OR at least one attachment.
    text: z.string().trim().max(4000).optional(),
    /** Klipy picks and/or user uploads (max MAX_ATTACHMENTS). */
    attachments: z.array(SendAttachment).max(MAX_ATTACHMENTS).optional(),
    /** Record ids of the messages being replied to, same conversation (max MAX_REPLIES). */
    replyToIds: z.array(z.string().max(256)).max(MAX_REPLIES).optional(),
    /** Optional idempotency key echoed back so the optimistic bubble reconciles. */
    clientMsgId: z.string().max(64).optional(),
  })
  .refine(
    (d) => (d.text?.length ?? 0) > 0 || (d.attachments?.length ?? 0) > 0,
    {
      message: "A message needs text or an attachment",
    },
  );
export type SendMessageRequest = z.infer<typeof SendMessageRequest>;

/** Edit a message's text in place (author only). Attachments are immutable. */
export const EditMessageRequest = z.object({
  text: z.string().trim().max(4000).optional(),
});
export type EditMessageRequest = z.infer<typeof EditMessageRequest>;

/**
 * Add (toggle on) a reaction to a message. For a `custom` reaction, `value` is
 * the emoji/sticker shortcode; the server resolves and re-signs its image from
 * the reactor's library (never trusting a client-supplied url), so the image is
 * authentic, host-controlled, and never expires.
 */
export const AddReactionRequest = z.object({
  value: z.string().trim().min(1).max(REACTION_VALUE_MAX),
  kind: ReactionKind,
});
export type AddReactionRequest = z.infer<typeof AddReactionRequest>;

/** Remove the viewer's own reaction matching `value` from a message. */
export const RemoveReactionRequest = z.object({
  value: z.string().trim().min(1).max(REACTION_VALUE_MAX),
});
export type RemoveReactionRequest = z.infer<typeof RemoveReactionRequest>;

// ── Media library (custom emoji / sticker / saved gif / widget media) ────────
// A personal (and optionally instance-`global`) library. An emoji and a sticker
// are the SAME asset — `kind` is only the picker's default size hint; render
// size is driven by `:code:` (inline) vs `::code::` (block) in message text.
// emoji/sticker/gif uploads are transcoded to WebP server-side; a saved Klipy
// gif keeps its CDN url. `keywords` power the `:`-autocomplete (so `:amazed:`
// and `:surprised:` can resolve the same art).
//
// `media` is the odd one out: a full-fidelity image OR video the user picks for
// the home "Showcase" widget. It is stored AS-IS (no WebP transcode, so APNG /
// animated WebP / alpha GIF / video survive intact), allows a larger 25 MB cap,
// carries no shortcode, and is served with a long-lived, cacheable presigned GET
// (a heavy video must not re-download on every render — see the library service).

export const LibraryItemKind = z.enum([
  "emoji",
  "sticker",
  "gif",
  "media",
  "tree",
]);
export type LibraryItemKind = z.infer<typeof LibraryItemKind>;

/** A 3D tree recipe (FloraSynth). Deterministic: re-baking a spec yields the
 *  same geometry, so the recipe is the source of truth. Stored as `tree` library
 *  item metadata; @pendi/florasynth re-exports this inferred type. */
export const TreeSpec = z.object({
  presetId: z.string().max(64),
  seed: z.number().int().nonnegative(),
  lightAngleDeg: z.number(),
  foliageDensity: z.number(),
  foliageSize: z.number(),
  growthPerTapYears: z.number(),
  growthCapYears: z.number(),
  startYears: z.number(),
  paramOverrides: z
    .record(z.string(), z.union([z.number(), z.boolean()]))
    .optional(),
});
export type TreeSpec = z.infer<typeof TreeSpec>;

/** Mode-agnostic input for persisting a baked tree to the library. The raw bytes
 *  are uploaded to S3 (hosted) or stored inline (on-device); both paths end with
 *  a `tree` LibraryItem. Carries binary, so it's a plain interface, not a schema. */
export interface SaveTreeInput {
  /** The encoded BakedTree bundle (all growth stages). */
  blob: ArrayBuffer;
  /** The PNG thumbnail bytes. */
  thumbnail: ArrayBuffer;
  spec: TreeSpec;
  keywords?: string[];
}

/** Mode-agnostic input for persisting a Showcase `media` item to the library. The
 *  raw bytes are uploaded to S3 (hosted) or stored inline (on-device); both paths
 *  end with a `media` LibraryItem. Stored as-is (no transcode), so animated/alpha
 *  formats and video survive. Carries binary, so it's a plain interface. */
export interface SaveMediaInput {
  /** The original media bytes (image or video). */
  bytes: ArrayBuffer;
  mimeType: string;
  keywords?: string[];
  width?: number;
  height?: number;
  durationMs?: number;
}

export const LibraryItemScope = z.enum(["user", "global"]);
export type LibraryItemScope = z.infer<typeof LibraryItemScope>;

/** Shortcodes are lowercased; matched as `:code:` / `::code::` in message text. */
export const SHORTCODE_RE = /^[a-z0-9_+-]{2,32}$/;
export const MAX_KEYWORDS = 16;
export const MAX_KEYWORD_LEN = 32;
/** Upload source allowlist for emoji/sticker/gif library assets (pre-transcode). */
export const LIBRARY_UPLOAD_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);
export const LIBRARY_MAX_BYTES = 8 * 1024 * 1024; // 8 MB pre-transcode

/** Upload allowlist for `media` (Showcase widget) assets — stored as-is, NOT
 *  transcoded, so animated/alpha formats and video survive. APNG arrives from
 *  browsers as `image/png`; `image/apng` is listed for callers that label it. */
export const LIBRARY_MEDIA_UPLOAD_MIME = new Set([
  "image/png",
  "image/apng",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "video/mp4",
  "video/webm",
]);
/** `media` is full-fidelity (incl. video), so it gets the larger message cap. */
export const LIBRARY_MEDIA_MAX_BYTES = 25 * 1024 * 1024; // 25 MB, stored as-is

/** Cover art (pursuits + tracked media) uploads ride the library `media`
 *  flow — same storage, same size cap — restricted to its image types (a
 *  cover is a poster, never a video). The upload lands in the user's library
 *  and is LINKED to the item (`coverItemId`); unlinking keeps the asset. */
export const COVER_IMAGE_MIME = [
  "image/png",
  "image/apng",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;
export const COVER_IMAGE_MAX_BYTES = LIBRARY_MEDIA_MAX_BYTES;

/** A `tree` library item is a baked-geometry blob (all growth stages) + a PNG
 *  thumbnail, both stored as-is under `library/{userId}/tree/`. */
export const LIBRARY_TREE_MAX_BYTES = 25 * 1024 * 1024; // 25 MB baked bundle
export const LIBRARY_TREE_BLOB_MIME = "application/octet-stream";
export function libraryTreeExt(contentType: string): string {
  return contentType === "image/png" ? "png" : "tree";
}

/** File extension for a stored `media` object, by content type (key suffix so
 *  the presigned GET serves a correct Content-Type for `<img>`/`<video>`). */
export function libraryMediaExt(contentType: string): string {
  switch (contentType) {
    case "image/png":
    case "image/apng":
      return "png";
    case "image/jpeg":
      return "jpg";
    case "image/gif":
      return "gif";
    case "image/webp":
      return "webp";
    case "video/mp4":
      return "mp4";
    case "video/webm":
      return "webm";
    default:
      return "bin";
  }
}

const Keyword = z.string().trim().toLowerCase().min(1).max(MAX_KEYWORD_LEN);
const Shortcode = z
  .string()
  .trim()
  .toLowerCase()
  .regex(SHORTCODE_RE, "2–32 chars: a–z, 0–9, _ + -");

/** A resolved library entry as sent to clients. */
export const LibraryItem = z.object({
  id: z.string(),
  kind: LibraryItemKind,
  scope: LibraryItemScope,
  /** Whether the requesting user owns it (can edit/delete it). */
  owned: z.boolean(),
  /** Present for emoji/sticker; absent for gif. */
  shortcode: z.string().optional(),
  keywords: z.array(z.string()).default([]),
  source: z.enum(["upload", "klipy"]),
  /** S3 key for `source:"upload"` items — lets the client re-send a saved gif as
   *  an upload attachment (the server re-validates the prefix + HEADs it). */
  key: z.string().optional(),
  /** Display url — a freshly minted presigned GET for uploads, CDN url for klipy. */
  url: z.url(),
  previewUrl: z.url().optional(),
  mp4Url: z.url().optional(),
  blurPreview: z.string().optional(),
  mimeType: z.string().max(100),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  size: z.number().int().nonnegative().optional(),
  /** Clip length for `media` videos (drives the player; absent for images). */
  durationMs: z.number().int().nonnegative().optional(),
  /** Klipy provider slug (for share/report tracking) when source === "klipy". */
  sourceId: z.string().max(256).optional(),
  /** `tree` only — the recipe. `url` is the baked blob, `previewUrl` the thumbnail. */
  treeSpec: TreeSpec.optional(),
  /** `tree` only — mutable per-tree state (growth + settings + daily tally), shared by
   *  every dashboard placement of this tree. Kept loose here; @pendi/widgets owns the
   *  shape (TreeWidgetState). Absent until the tree is first watered/configured. */
  state: z.record(z.string(), z.unknown()).optional(),
  createdAt: z.iso.datetime(),
});
export type LibraryItem = z.infer<typeof LibraryItem>;

/** Replace a `tree` library item's mutable state blob (growth/settings/tally). The
 *  client owns + sends the whole merged object, so the server replaces it wholesale. */
export const UpdateTreeStateRequest = z.object({
  state: z.record(z.string(), z.unknown()),
});
export type UpdateTreeStateRequest = z.infer<typeof UpdateTreeStateRequest>;

/** Presign a raw upload before finalizing. `kind: "media"` routes to the
 *  store-as-is path (larger cap, video allowed, no transcode); anything else
 *  (the default) is an emoji/sticker/gif transcoded to WebP. */
export const LibraryPresignRequest = z.object({
  contentType: z.string().max(100),
  size: z.number().int().nonnegative(),
  sha256: z.string().optional(),
  kind: LibraryItemKind.optional(),
});
export type LibraryPresignRequest = z.infer<typeof LibraryPresignRequest>;

export const LibraryPresignResponse = z.object({
  /** Temp key the client PUTs the original bytes to; the server transcodes from it. */
  rawKey: z.string(),
  uploadUrl: z.url(),
  requiredHeaders: z.record(z.string(), z.string()),
  expiresAt: z.iso.datetime(),
});
export type LibraryPresignResponse = z.infer<typeof LibraryPresignResponse>;

/** Finalize an uploaded asset into a library item. emoji/sticker/gif are
 *  transcoded to WebP server-side; `media` is stored as-is (the client supplies
 *  the real mimeType + probed dimensions/duration since the server never decodes
 *  it). gif + media carry no shortcode. */
export const CreateLibraryItemRequest = z
  .object({
    rawKey: z.string().min(1).max(512),
    kind: LibraryItemKind,
    shortcode: Shortcode.optional(),
    keywords: z.array(Keyword).max(MAX_KEYWORDS).default([]),
    scope: LibraryItemScope.default("user"),
    /** `media` only — the original content type + client-probed metadata. */
    mimeType: z.string().max(100).optional(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    durationMs: z.number().int().nonnegative().optional(),
    /** `tree` only — the PNG thumbnail key (separate upload) + the recipe. */
    thumbRawKey: z.string().min(1).max(512).optional(),
    treeSpec: TreeSpec.optional(),
  })
  .refine(
    (d) =>
      d.kind === "gif" ||
      d.kind === "media" ||
      d.kind === "tree" ||
      !!d.shortcode,
    { message: "Emoji and stickers need a shortcode", path: ["shortcode"] },
  );
export type CreateLibraryItemRequest = z.infer<typeof CreateLibraryItemRequest>;

/** Save a Klipy pick into the library as a reusable gif (no transcode). */
export const SaveClipToLibraryRequest = KlipyAttachmentInput.extend({
  keywords: z.array(Keyword).max(MAX_KEYWORDS).default([]),
  scope: LibraryItemScope.default("user"),
});
export type SaveClipToLibraryRequest = z.infer<typeof SaveClipToLibraryRequest>;

/** Quick-add another user's custom emoji/sticker (seen in a message) into your
 *  own library. The server copies their asset; `kind` is your choice (an emoji
 *  and a sticker are the same art at a different size). */
export const SaveEmojiToLibraryRequest = z.object({
  fromUserId: z.string().min(1).max(256),
  shortcode: Shortcode,
  kind: z.enum(["emoji", "sticker"]).default("emoji"),
});
export type SaveEmojiToLibraryRequest = z.infer<
  typeof SaveEmojiToLibraryRequest
>;

/** Lightweight catalog entry the composer + bubble renderer consume. */
export const EmojiCatalogEntry = z.object({
  shortcode: z.string(),
  url: z.url(),
  isSticker: z.boolean(),
  keywords: z.array(z.string()).default([]),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});
export type EmojiCatalogEntry = z.infer<typeof EmojiCatalogEntry>;

export const EmojiCatalog = z.array(EmojiCatalogEntry);
export type EmojiCatalog = z.infer<typeof EmojiCatalog>;

// ── Clip picker (GIFs / stickers / clips / memes via Klipy) ──────────────────
// A server-proxied, key-gated media picker for the chat composer. The Klipy key
// is server-only (it's a path segment in Klipy's URL), so the browser only ever
// talks to our /clips proxy; a picked item then rides on a message as
// MessageMedia { source: "klipy" }. Availability is reported IN the response
// (`available` / `aliveKinds`) so the UI shows a precise "needs a key" state
// without a separate capability call — same convention as media `providers[]`
// and places `provider`. Klipy is one source; the shapes below are neutral so a
// second provider (Giphy/Tenor) or an upload/emoji tab reuses them.

/** What the picker browses. Maps to Klipy resource prefixes server-side
 *  (gif→gifs, sticker→stickers, clip→clips, meme→static-memes). */
export const ClipKind = z.enum(["gif", "sticker", "clip", "meme"]);
export type ClipKind = z.infer<typeof ClipKind>;

export const ClipFeedMode = z.enum(["trending", "search", "recent"]);
export type ClipFeedMode = z.infer<typeof ClipFeedMode>;

/** One browsable item, normalized across Klipy's tiered (gif/sticker/meme) and
 *  single-file (clip) shapes. `url` is the best display rendition, `previewUrl`
 *  a lighter grid rendition; `slug` is Klipy's id for view/share/report. */
export const ClipItem = z.object({
  kind: ClipKind,
  slug: z.string(),
  title: z.string().optional(),
  url: z.url(),
  previewUrl: z.url(),
  mp4Url: z.url().optional(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  blurPreview: z.string().optional(),
});
export type ClipItem = z.infer<typeof ClipItem>;

/** A sponsored cell Klipy injects inline (≈3rd/4th grid position). `url` is an
 *  iframe source — the creative fires its own impression/click pixels — and it
 *  carries no slug, so it is never selectable or trackable on our side. */
export const ClipAd = z.object({
  url: z.url(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type ClipAd = z.infer<typeof ClipAd>;

/** Feed entries preserve Klipy's order so ads stay in their injected slots. */
export const ClipFeedEntry = z.discriminatedUnion("type", [
  z.object({ type: z.literal("content"), item: ClipItem }),
  z.object({ type: z.literal("ad"), ad: ClipAd }),
]);
export type ClipFeedEntry = z.infer<typeof ClipFeedEntry>;

/** A page of the picker. No total count — page forward while `hasNext`. */
export const ClipFeedResponse = z.object({
  entries: z.array(ClipFeedEntry),
  page: z.number().int().min(1),
  hasNext: z.boolean(),
  /** Masonry hints from Klipy (min content cell width; max ad upscaling %). */
  gridMinWidth: z.number().int().positive().optional(),
  adMaxResizePercent: z.number().int().min(0).optional(),
  /** False when the server has no Klipy key — the UI shows a teach panel. */
  available: z.boolean(),
  /** Which kinds Klipy reports healthy right now (gates the picker tabs). */
  aliveKinds: z.array(ClipKind).optional(),
});
export type ClipFeedResponse = z.infer<typeof ClipFeedResponse>;

/** A browse category (Klipy `{category,query,preview_url}`). Tapping it searches `query`. */
export const ClipCategory = z.object({
  label: z.string(),
  query: z.string(),
  previewUrl: z.url().optional(),
});
export type ClipCategory = z.infer<typeof ClipCategory>;

export const ClipCategoriesResponse = z.object({
  categories: z.array(ClipCategory),
  available: z.boolean(),
});
export type ClipCategoriesResponse = z.infer<typeof ClipCategoriesResponse>;

/** Fire-and-forget engagement signal Klipy expects: `view` on preview, `share`
 *  on pick/send (also populates the user's recents), `report` to flag. */
export const ClipTrackRequest = z.object({
  kind: ClipKind,
  slug: z.string().max(256),
  action: z.enum(["view", "share", "report"]),
  reason: z.string().max(500).optional(),
});
export type ClipTrackRequest = z.infer<typeof ClipTrackRequest>;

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
 *
 * NOT THE ONLY DOOR. `CalendarFeed.publicToken` publishes the same free/busy
 * information at an unauthenticated url, deliberately outside this model —
 * every scope here names a relationship with another Pendi account, which means
 * nothing for a link handed to someone who does not have Pendi. Do not try to
 * express that feed as a scope value; do remember that anything answering "who
 * can see when I'm free" must consult both.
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

/** Ask AI to draft a decomposition for the project form's "✨ Draft steps"
 *  button. The reply only ever PREFILLS the same editable step list; with no
 *  key configured the form simply starts empty (`aiAvailable: false`). */
export const SuggestProjectPlanRequest = z.object({
  title: z.string().min(1).max(120),
  description: z.string().max(1000).optional(),
  targetDate: z.iso.date().optional(),
});
export type SuggestProjectPlanRequest = z.infer<
  typeof SuggestProjectPlanRequest
>;

export const ProjectPlanSuggestion = z.object({
  steps: z.array(CreateProjectStepInline).max(20).default([]),
  note: z.string().max(240).optional(),
});
export type ProjectPlanSuggestion = z.infer<typeof ProjectPlanSuggestion>;

export const SuggestProjectPlanResponse = z.object({
  aiAvailable: z.boolean(),
  suggestion: ProjectPlanSuggestion.optional(),
});
export type SuggestProjectPlanResponse = z.infer<
  typeof SuggestProjectPlanResponse
>;

// ── Group projects (hosted-only layer over Projects) ─────────────────────────

export const ProjectRole = z.enum(["owner", "member"]);
export type ProjectRole = z.infer<typeof ProjectRole>;

/** A skill a member brings, with self-rated proficiency (1 = learning,
 *  5 = specialized). Proficiency scales assigned effort — the
 *  "user comfort/specialization" input to task division. */
export const ProjectSkill = z.object({
  skill: z.string().min(1).max(40),
  level: z.number().int().min(1).max(5).default(3),
});
export type ProjectSkill = z.infer<typeof ProjectSkill>;

export const ProjectMember = z.object({
  user: PublicUser,
  role: ProjectRole,
  /** Minutes per cycle this member gives the project. */
  dailyCapacityMin: z.number().int().min(15).max(480).default(60),
  workingDays: z.array(Weekday).optional(),
  /** Dates this member is away — allocation schedules around them. */
  timeOff: z.array(z.iso.date()).default([]),
  skills: z.array(ProjectSkill).default([]),
  /** Invite lifecycle: 'invited' = pending (no project access until they
   *  accept — declining is always available); absent/'member' = accepted. */
  status: z.enum(["invited", "member"]).default("member"),
});
export type ProjectMember = z.infer<typeof ProjectMember>;

/** Add existing friends as members (roster mirrors circles). */
export const AddProjectMembersRequest = z.object({
  userIds: z.array(z.string()).min(1).max(20),
});
export type AddProjectMembersRequest = z.infer<typeof AddProjectMembersRequest>;

export const UpdateProjectMemberRequest = z
  .object({
    dailyCapacityMin: z.number().int().min(15).max(480),
    workingDays: z.array(Weekday).nullable(),
    timeOff: z.array(z.iso.date()),
    skills: z.array(ProjectSkill).max(20),
  })
  .partial();
export type UpdateProjectMemberRequest = z.infer<
  typeof UpdateProjectMemberRequest
>;

/** Assign/unassign a step. The user's manual assignment always wins over the
 *  computed division; the schedule recomputes around it. */
export const AssignProjectStepRequest = z.object({
  assignee: z.string().nullable(),
});
export type AssignProjectStepRequest = z.infer<typeof AssignProjectStepRequest>;

/** Deterministic task-division proposal (skill-matched list scheduling,
 *  min-completion-time; MSPSP heuristics — docs/PROJECTS.md). Zero AI — the
 *  engine owns the math; AI may only annotate. */
export const ProjectAllocation = z.object({
  /** stepId → userId proposal (unassigned steps only; explicit picks kept). */
  assignments: z.record(z.string(), z.string()).default({}),
  /** Member-parallel planned windows per step (group projects): when two
   *  independent steps sit with different people they overlap in time —
   *  the timeline view prefers these over the single-resource fill. */
  windows: z
    .record(
      z.string(),
      z.object({
        plannedStart: z.iso.date(),
        plannedFinish: z.iso.date(),
        sessions: z
          .array(
            z.object({
              date: z.iso.date(),
              minutes: z.number().int().min(1),
            }),
          )
          .default([]),
      }),
    )
    .optional(),
  perMember: z
    .array(
      z.object({
        userId: z.string(),
        assignedMin: z.number().default(0),
        projectedFinish: z.iso.date().optional(),
      }),
    )
    .default([]),
  projectedFinish: z.iso.date().optional(),
  notes: z.array(z.string()).default([]),
});
export type ProjectAllocation = z.infer<typeof ProjectAllocation>;

/** A project's full group view (hosted): members + steps + the division. */
/** A step handed to me that I haven't accepted — my consent to give. */
export const ProjectHandoff = z.object({
  projectId: z.string(),
  projectTitle: z.string(),
  stepId: z.string(),
  stepTitle: z.string(),
});
export type ProjectHandoff = z.infer<typeof ProjectHandoff>;

/** A pending project invite, from the invitee's side — enough to decide. */
export const ProjectInvite = z.object({
  projectId: z.string(),
  title: z.string(),
  owner: PublicUser,
  invitedAt: z.iso.datetime(),
});
export type ProjectInvite = z.infer<typeof ProjectInvite>;

export const ProjectMembersDetail = z.object({
  members: z.array(ProjectMember).default([]),
  allocation: ProjectAllocation.optional(),
});
export type ProjectMembersDetail = z.infer<typeof ProjectMembersDetail>;

export const CircleRole = z.enum(["owner", "member"]);
export type CircleRole = z.infer<typeof CircleRole>;

export const CircleMember = z.object({
  user: PublicUser,
  role: CircleRole,
  /** They share their free/busy with this circle (the open-hours grant) —
   *  worn as a badge on the member list, so who's comparable is visible.
   *  Optional for back-compat with older payloads/local stubs. */
  sharesAvailability: z.boolean().optional(),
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
  /** A directly-usable presigned GET URL for the uploaded circle photo, when one
   *  is set. Short-lived (refetched with the circle); falls back to emoji/color
   *  when absent. The S3 key itself never leaves the server. */
  iconUrl: z.string().optional(),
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
      /** Presigned GET URL for the circle's uploaded photo, when set. */
      iconUrl: z.string().optional(),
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

/**
 * Task priority P0–P3 — 0 is the MOST important. It's an urgency *multiplier*:
 * the lower the number, the higher the weight (P0 ×4, P1 ×3, P2 ×2, P3 ×1), so a
 * P0 always outranks the same-deadline P3. Combined with deadline proximity by
 * {@link urgencyScore} in @pendi/engine to rank what to do first. Optional on the
 * wire (legacy items have none); treated as the default {@link DEFAULT_PRIORITY}.
 */
export const TaskPriority = z.number().int().min(0).max(3);
export type TaskPriority = z.infer<typeof TaskPriority>;
/** The priority assumed when none is set (P2 — a normal task). */
export const DEFAULT_PRIORITY = 2;

/** One sub-step of a broken-down to-do — a checklist row, not a child todo. */
export const TodoSubtask = z.object({
  id: z.string(),
  title: z.string().min(1).max(200),
  done: z.boolean().default(false),
});
export type TodoSubtask = z.infer<typeof TodoSubtask>;

export const Todo = z.object({
  id: z.string(),
  title: z.string().min(1),
  notes: z.string().optional(),
  /** Hard deadline (date) — sorts and badges the list. */
  deadline: z.iso.date().optional(),
  /** When to nudge (datetime) — creates/feeds a reminder. */
  remindAt: z.iso.datetime().optional(),
  status: z.enum(["open", "done"]).default("open"),
  /** Priority P0–P3 (0 = most important). See {@link TaskPriority}. */
  priority: TaskPriority.optional(),
  /** Do-not-surface-before gate: this to-do is NOT recommended or nudged before
   *  this instant (e.g. an exam registration that opens later). The moment it
   *  passes, the item can still be P0. Optional ISO datetime. */
  notBefore: z.iso.datetime().optional(),
  /** Link back to a goal this advances, if any. */
  goalLabel: z.string().optional(),
  estimatedMin: z.number().int().min(5).max(480).optional(),
  /** A tiny, concrete first action ("open the doc, write one sentence") —
   *  the activation scaffold (docs/ATTENTION_STYLE.md). */
  firstStep: z.string().max(200).optional(),
  /** If-then plan ("When I finish lunch, I will open the file") — an
   *  implementation intention (Gollwitzer & Sheeran 2006; large effects in
   *  ADHD samples, Gawrilow 2011 d≈1.09). Surfaced on the card + reminder. */
  ifThen: z.string().max(240).optional(),
  /** "Break it down" checklist. Manual path: the user types them; AI only
   *  prefills the same editable list. */
  subtasks: z.array(TodoSubtask).max(20).optional(),
  /** How this task sits with them — see {@link TaskAppeal}. */
  appeal: TaskAppeal.optional(),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().optional(),
});
export type Todo = z.infer<typeof Todo>;

export const CreateTodoRequest = z.object({
  title: z.string().min(1),
  notes: z.string().optional(),
  deadline: z.iso.date().optional(),
  remindAt: z.iso.datetime().optional(),
  priority: TaskPriority.optional(),
  notBefore: z.iso.datetime().optional(),
  goalLabel: z.string().optional(),
  estimatedMin: z.number().int().min(5).max(480).optional(),
  firstStep: z.string().max(200).optional(),
  ifThen: z.string().max(240).optional(),
  appeal: TaskAppeal.optional(),
  /** Subtask titles; ids are assigned at the data boundary. */
  subtasks: z
    .array(
      z.object({
        id: z.string().optional(),
        title: z.string().min(1).max(200),
        done: z.boolean().default(false),
      }),
    )
    .max(20)
    .optional(),
  /** Also email the reminder (when `remindAt` set). */
  emailReminder: z.boolean().default(false),
});
export type CreateTodoRequest = z.infer<typeof CreateTodoRequest>;

/**
 * Patch a to-do. The write is a MERGE, so **an absent key leaves the stored
 * value alone** — which is why every field a person can EMPTY is nullable here
 * rather than merely optional.
 *
 * `.optional()` alone cannot tell "I didn't touch this" from "I took this
 * off": both travel as an absent key, and the stored value outlives the
 * gesture that removed it. Each nullable field below had (or would have had)
 * that bug in the product: the reminder that kept firing after its time was
 * emptied, the "Unlink" item on a to-do's hobby menu that linked it right back,
 * the deadline and the not-before gate the chat could clear and the form could
 * not.
 *
 * **Absent leaves it; `null` REMOVES it; a value replaces it.** Nullability is
 * layered onto the create side's OWN field schemas, so a limit can never drift
 * between the two doors.
 *
 * Two fields deliberately stay merely optional:
 * - `priority` — absent IS {@link DEFAULT_PRIORITY}, so "clear it" and "set P2"
 *   are the same row. There is no removed state to reach.
 * - `subtasks` — an empty list already says "none left", the schema accepts it,
 *   and a nullable would be a second spelling of the same thing.
 *
 * **A form built on this must SEED every nullable field from the to-do it is
 * editing** — `sveltekit-superforms` defaults a nullable to `null`, so a form
 * started on the bare schema submits a clear for everything nobody touched.
 * See {@link UpdateTrackerRequest} for the seeding rule in full.
 */
export const UpdateTodoRequest = CreateTodoRequest.partial().extend({
  status: z.enum(["open", "done"]).optional(),
  /**
   * NULLABLE on purpose. `.optional()` alone cannot say "the user cleared the
   * reminder time": absent and cleared look identical on the wire, so emptying
   * the field left the linked reminder standing and it fired anyway. An
   * explicit `null` means clear it, and the data layer removes the reminder.
   */
  remindAt: z.iso.datetime().nullable().optional(),
  /** A deadline someone set and then decided they were wrong about. */
  deadline: CreateTodoRequest.shape.deadline.nullable(),
  /** The do-not-surface-before gate: removing it lets the item come back now. */
  notBefore: CreateTodoRequest.shape.notBefore.nullable(),
  notes: CreateTodoRequest.shape.notes.nullable(),
  estimatedMin: CreateTodoRequest.shape.estimatedMin.nullable(),
  /** `null` unlinks the to-do from the goal it was advancing — the "Unlink"
   *  the plate's hobby menu already offers. Same rule, same reason as
   *  {@link UpdateProjectRequest.linkedGoalLabel}. */
  goalLabel: CreateTodoRequest.shape.goalLabel.nullable(),
  firstStep: CreateTodoRequest.shape.firstStep.nullable(),
  ifThen: CreateTodoRequest.shape.ifThen.nullable(),
  /** How the task sits with them is a thing they can stop saying — the editor's
   *  chips already toggle OFF. Mirrors {@link UpdateProjectStepRequest.appeal}. */
  appeal: CreateTodoRequest.shape.appeal.nullable(),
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
  /** Priority P0–P3 (0 = most important). See {@link TaskPriority}. */
  priority: TaskPriority.optional(),
  /** Do-not-surface-before gate (see {@link Todo.notBefore}). */
  notBefore: z.iso.datetime().optional(),
  entityRef: ReminderEntityRef.optional(),
  createdAt: z.iso.datetime(),
});
export type Reminder = z.infer<typeof Reminder>;

export const CreateReminderRequest = z.object({
  message: z.string().min(1),
  dueAt: z.iso.datetime(),
  email: z.boolean().default(false),
  priority: TaskPriority.optional(),
  notBefore: z.iso.datetime().optional(),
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
    windows: z.array(ExamSlotInput).min(1).optional(),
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
  /**
   * The sitting date, once it is known. NULLABLE, not merely optional: the
   * update is a merge over the stored plan, so an absent key keeps whatever is
   * there, and a date entered by mistake could never be taken back out — the
   * dialog said "Updated" and reopened showing the date the person had just
   * deleted.
   *
   * **Absent leaves the stored date; `null` REMOVES it; a date replaces it.**
   * Removing it returns the plan to the state every plan starts in — a
   * `tentative` exam whose practice rotates across its candidate windows and
   * whose confirm-your-slot reminder is still the honest thing to send. It also
   * clears the pursuit's target date, because a finish line for a date nobody
   * knows is a countdown to nothing.
   */
  examDate: z.iso.date().nullable().optional(),
  windows: z.array(ExamSlotInput).min(1).optional(),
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

/** A reader folder (user-scoped, ordered). `name` is deliberately unbounded on
 *  the ENTITY so any stored row still parses; the length rule lives on the
 *  write shape ({@link CreateReaderFolderRequest}), which is where it can be
 *  enforced without retroactively rejecting somebody's existing folder. */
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

/**
 * Subscribe to a feed by URL — the reader's one create path.
 *
 * `url` is a URL and not a bare string because the SERVER dereferences it: an
 * unparseable address survives the form, crosses the network, and comes back as
 * an opaque failure the person has to guess at, when the field itself could
 * have said so. `folderId` absent means the top level.
 *
 * Written to be usable from a plain function, not only from a `<form>`: the
 * reader's native iOS rows submit with no DOM form anywhere in the path, so the
 * validation has to sit in the shared submit rather than in the markup.
 */
export const SubscribeFeedRequest = z.object({
  url: z.url(),
  folderId: z.string().optional(),
});
export type SubscribeFeedRequest = z.infer<typeof SubscribeFeedRequest>;

/**
 * Name a reader folder — and the same shape a RENAME sends. The reader's folder
 * dialog is one form serving both, so they share one schema and cannot drift
 * into disagreeing about what a folder may be called.
 *
 * `max(80)` is not invented here. It is the bound the API has enforced on this
 * exact field all along, and it is what every other user-typed name in this
 * file settles on ({@link Tracker.name}, {@link TrackerGroup.name}). Trimmed
 * before the length check, so a name of nothing but spaces is empty rather than
 * valid — and so the trimming the callers already do by hand happens once, in
 * the shape.
 */
export const CreateReaderFolderRequest = z.object({
  name: z.string().trim().min(1).max(80),
});
export type CreateReaderFolderRequest = z.infer<
  typeof CreateReaderFolderRequest
>;

// ── Journal (per-day rich entry) ─────────────────────────────────────────────

/** A per-user, per-day journal entry. `content` is the editor's Markdown:
 *  emoji/stickers ride inline as `:code:` / `::code::`, embedded images/videos
 *  as durable `library:<id>` refs (resolved to a fresh presigned URL at render).
 *  `preview` is a server-derived plain-text snippet for the digest. One row per
 *  user+date. */
export const JournalEntry = z.object({
  date: z.iso.date(),
  content: z.string().max(50000).default(""),
  preview: z.string().max(280).default(""),
  updatedAt: z.iso.datetime().optional(),
});
export type JournalEntry = z.infer<typeof JournalEntry>;

/** Save (full replace) a day's journal content. */
export const SaveJournalRequest = z.object({
  date: z.iso.date(),
  content: z.string().max(50000),
});
export type SaveJournalRequest = z.infer<typeof SaveJournalRequest>;

/** Debounced autosave patch for a day's journal content. */
export const UpdateJournalRequest = z.object({
  content: z.string().max(50000),
});
export type UpdateJournalRequest = z.infer<typeof UpdateJournalRequest>;

/** Plain-text snippet of a journal entry for digests — strips embedded media,
 *  HTML, emoji/sticker shortcodes, and Markdown punctuation. Pure + shared by the
 *  hosted service and the on-device local API so both store the same preview. */
export function journalPreview(content: string): string {
  return content
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "") // markdown images
    .replace(/<[^>]+>/g, "") // html tags (embedded <video> etc.)
    .replace(/::[a-z0-9_+-]+::/gi, "") // ::sticker::
    .replace(/:[a-z0-9_+-]+:/gi, "") // :emoji:
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // links -> their text
    .replace(/[#>*_`~|-]+/g, " ") // markdown punctuation
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

// ── Tracker: a shared metric with a dated numeric series ─────────────────────
// A tracker is a named thing the user counts per day ("Anime episodes", "Game
// hours", "Stuck to my plan"). Its dated readings live in ONE `data` blob
// (`counts[YYYY-MM-DD] = n`, `0`/absent = nothing logged) so the whole series is
// read and shared in a single row — every dashboard placement that points at the
// same tracker id sees the same live data. Edits are retroactive AND future: set
// any date key. The heatmap/histogram/line widget is just a VIEW over this.

/** How a tracker's counts are produced:
 *  - `manual`   : the user taps to log (the off-app metrics — water, pushups).
 *  - `derived`  : computed on read from an ambient app signal (see {@link TrackerSignalSpec}).
 *  - `external` : ingested from an outside caller (the documented `api` shape).
 *  Legacy `self`/`activity`/`api` rows are mapped forward on read (preprocess). */
export const TrackerSource = z.preprocess(
  (v) =>
    v === "self"
      ? "manual"
      : v === "activity"
        ? "derived"
        : v === "api"
          ? "external"
          : v,
  z.enum(["manual", "derived", "external"]),
);
export type TrackerSource = z.infer<typeof TrackerSource>;

/** Which subsystem an ambient signal observes. Adding a system = a NEW ENUM VALUE
 *  + one derivation branch — never a schema/column change (the provider-agnostic
 *  rule in CLAUDE.md). */
export const TrackerSystem = z.enum([
  "plan",
  "pursuit",
  "project",
  "rhythm",
  "commitment",
  "amenity",
  "reader",
  "library",
  "messages",
  "reactions",
  "stories",
  "media",
]);
export type TrackerSystem = z.infer<typeof TrackerSystem>;

/** The ref namespace a group's members live in (people / shows / …). A group is
 *  usable by any signal whose catalog `refKind` matches. */
export const TrackerRefKind = z.enum([
  "conversation",
  "pursuit",
  "project",
  "rhythm",
  "commitment",
  "amenity",
  "media",
  "libraryKind",
]);
export type TrackerRefKind = z.infer<typeof TrackerRefKind>;

/** How MANY sources fold into one daily number: total, presence ("did I do any"),
 *  distinct-active count ("how many of them"), or peak. */
export const TrackerAggregate = z.enum(["sum", "any", "distinct", "max"]);
export type TrackerAggregate = z.infer<typeof TrackerAggregate>;

/** ONE ambient source: WHAT to observe + an optional specific `ref` (an entity /
 *  counterparty) XOR a `filter` (a dynamic set the server resolves per-system,
 *  e.g. `{ kind: "anime" }` → every tracked anime). Omitting both = the whole
 *  system for that user. */
export const TrackerSignal = z.object({
  system: TrackerSystem,
  metric: z.string().max(48),
  ref: z.string().max(160).optional(),
  filter: z.record(z.string(), z.string()).optional(),
});
export type TrackerSignal = z.infer<typeof TrackerSignal>;

/** The composite a `derived` tracker holds. Effective sources = inline `sources`
 *  ∪ the referenced group's members (mapped into this `system`/`metric`), folded
 *  by `aggregate`. Zero sources + no group ⇒ the `system`/`metric` itself is the
 *  single source. One source ⇒ a plain single signal. */
export const TrackerSignalSpec = z.object({
  system: TrackerSystem,
  metric: z.string().max(48),
  sources: z.array(TrackerSignal).max(200).optional(),
  groupId: z.string().optional(),
  aggregate: TrackerAggregate.default("sum"),
});
export type TrackerSignalSpec = z.infer<typeof TrackerSignalSpec>;

/** A member of a reusable group: a specific entity `ref` OR a dynamic `filter`. */
export const TrackerGroupMember = z.object({
  ref: z.string().max(160).optional(),
  label: z.string().max(120).optional(),
  filter: z.record(z.string(), z.string()).optional(),
});
export type TrackerGroupMember = z.infer<typeof TrackerGroupMember>;

/** A first-class reusable collection ("Family" = people, "Anime" = shows). Defined
 *  once, referenced by many trackers; a tracker pairs it with its own metric + fold.
 *  `refKind` gates which signals can use it. */
export const TrackerGroup = z.object({
  id: z.string(),
  name: z.string().min(1).max(80),
  emoji: z.string().max(16).optional(),
  color: z.string().max(32).optional(),
  refKind: TrackerRefKind,
  members: z.array(TrackerGroupMember).max(500).default([]),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime().optional(),
});
export type TrackerGroup = z.infer<typeof TrackerGroup>;

export const CreateTrackerGroupRequest = z.object({
  name: z.string().min(1).max(80),
  emoji: z.string().max(16).optional(),
  color: z.string().max(32).optional(),
  refKind: TrackerRefKind,
  members: z.array(TrackerGroupMember).max(500).optional(),
});
export type CreateTrackerGroupRequest = z.infer<
  typeof CreateTrackerGroupRequest
>;

export const UpdateTrackerGroupRequest = CreateTrackerGroupRequest.partial();
export type UpdateTrackerGroupRequest = z.infer<
  typeof UpdateTrackerGroupRequest
>;

/** A catalog entry describing an offered ambient signal (shared by the config
 *  picker + server validation). `scope:"server"` signals need social data absent
 *  on a single-user device; `captured` signals are fed by the capture table. */
export interface TrackerSignalDef {
  system: TrackerSystem;
  metric: string;
  label: string;
  unit: string;
  needsRef: boolean;
  refKind?: TrackerRefKind;
  scope: "both" | "server";
  captured?: boolean;
  /** Filter keys the "any of…" option offers (e.g. `["kind","genre"]`). */
  filterFacets?: string[];
}

/** The offered ambient signals. New rows here surface in the picker automatically. */
export const TRACKER_SIGNALS: TrackerSignalDef[] = [
  {
    system: "plan",
    metric: "personalMin",
    label: "You-time",
    unit: "min",
    needsRef: false,
    scope: "both",
  },
  {
    system: "plan",
    metric: "movementMin",
    label: "Movement",
    unit: "min",
    needsRef: false,
    scope: "both",
  },
  {
    system: "plan",
    metric: "focusMin",
    label: "Focus",
    unit: "min",
    needsRef: false,
    scope: "both",
  },
  {
    system: "plan",
    metric: "projectMin",
    label: "Project time",
    unit: "min",
    needsRef: false,
    scope: "both",
  },
  {
    system: "plan",
    metric: "connectionMin",
    label: "Connection",
    unit: "min",
    needsRef: false,
    scope: "both",
  },
  {
    system: "plan",
    metric: "leisureMin",
    label: "Leisure",
    unit: "min",
    needsRef: false,
    scope: "both",
  },
  {
    system: "plan",
    metric: "adherence",
    label: "Plan adherence",
    unit: "pts",
    needsRef: false,
    scope: "both",
  },
  {
    system: "messages",
    metric: "sent",
    label: "Messages sent",
    unit: "messages",
    needsRef: false,
    refKind: "conversation",
    scope: "server",
  },
  {
    system: "messages",
    metric: "conversations",
    label: "People talked to",
    unit: "people",
    needsRef: false,
    refKind: "conversation",
    scope: "server",
  },
  {
    system: "reactions",
    metric: "given",
    label: "Reactions given",
    unit: "reactions",
    needsRef: false,
    scope: "server",
  },
  {
    system: "stories",
    metric: "posted",
    label: "Stories posted",
    unit: "stories",
    needsRef: false,
    scope: "server",
  },
  {
    system: "reader",
    metric: "read",
    label: "Articles read",
    unit: "articles",
    needsRef: false,
    scope: "both",
  },
  {
    system: "library",
    metric: "uploaded",
    label: "Uploads",
    unit: "items",
    needsRef: false,
    refKind: "libraryKind",
    scope: "both",
    filterFacets: ["kind"],
  },
  {
    system: "pursuit",
    metric: "progress",
    label: "Pursuit progress",
    unit: "units",
    needsRef: true,
    refKind: "pursuit",
    scope: "both",
  },
  {
    system: "pursuit",
    metric: "sessions",
    label: "Pursuit sessions",
    unit: "sessions",
    needsRef: true,
    refKind: "pursuit",
    scope: "both",
  },
  {
    system: "project",
    metric: "minutes",
    label: "Project time",
    unit: "min",
    needsRef: true,
    refKind: "project",
    scope: "both",
  },
  {
    system: "media",
    metric: "episodes",
    label: "Episodes watched",
    unit: "episodes",
    needsRef: false,
    refKind: "media",
    scope: "both",
    captured: true,
    filterFacets: ["kind"],
  },
  {
    system: "rhythm",
    metric: "done",
    label: "Rhythm done",
    unit: "times",
    needsRef: true,
    refKind: "rhythm",
    scope: "both",
    captured: true,
  },
  {
    system: "commitment",
    metric: "attended",
    label: "Attended",
    unit: "times",
    needsRef: true,
    refKind: "commitment",
    scope: "both",
    captured: true,
  },
  {
    system: "amenity",
    metric: "used",
    label: "Used",
    unit: "times",
    needsRef: true,
    refKind: "amenity",
    scope: "both",
    captured: true,
  },
];

/** Look up a signal's catalog definition. */
export function trackerSignalDef(
  system: TrackerSystem,
  metric: string,
): TrackerSignalDef | undefined {
  return TRACKER_SIGNALS.find(
    (s) => s.system === system && s.metric === metric,
  );
}

/** Today (or any Date) as a LOCAL `YYYY-MM-DD` — the one canonical day helper for
 *  the tracker system. The `activity_counter` capture table and the heatmap both
 *  bucket by the user's LOCAL day, so a capture/tracker day must come from HERE,
 *  never `new Date().toISOString().slice(0,10)` (that is the UTC day and lands an
 *  evening action on tomorrow's cell for anyone west of UTC). */
export function localDayISO(d: Date = new Date()): string {
  const p = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Record an ambient activity for a captured system (the ONE sanctioned explicit
 *  mark — for commitments/amenities, which have no other interaction to observe).
 *  `ref` is the entity id (amenity: its label); `day` defaults to today. */
export const MarkActivityRequest = z.object({
  system: TrackerSystem,
  ref: z.string().min(1).max(160),
  day: z.iso.date().optional(),
  // Add-only: a mark records a doing, so the delta must be positive (the
  // `activity_counter` never decrements). Defaults to +1 server-side.
  delta: z.number().int().positive().optional(),
});
export type MarkActivityRequest = z.infer<typeof MarkActivityRequest>;

/** Systems whose per-day series is fed by the capture table (`activity_counter`). */
export const CAPTURED_SYSTEMS: readonly TrackerSystem[] = [
  "rhythm",
  "commitment",
  "amenity",
  "media",
];

/** Systems the ONE sanctioned explicit mark (`POST /tracker/mark`) may write:
 *  commitments and amenities, which have no other interaction to observe. A
 *  strict subset of {@link CAPTURED_SYSTEMS} — `rhythm` and `media` are captured
 *  automatically as a repository side-effect, so they must NOT get a second,
 *  hand-driven write door (that would double-count). */
export const MARKABLE_SYSTEMS: readonly TrackerSystem[] = [
  "commitment",
  "amenity",
];

/** The dated series, blob-encoded. `counts` maps a local `YYYY-MM-DD` to that
 *  day's value; a missing/`0` key is an un-logged day. `notes` is optional
 *  free text per day. Replaced WHOLESALE on write (never nested-MERGEd) so
 *  removing a day actually deletes it. */
export const TrackerData = z.object({
  counts: z.record(z.string(), z.number()).default({}),
  notes: z.record(z.string(), z.string()).optional(),
});
export type TrackerData = z.infer<typeof TrackerData>;

export const Tracker = z.object({
  id: z.string(),
  name: z.string().min(1).max(80),
  unit: z.string().max(24).optional(), // "episodes", "hours", "min"
  emoji: z.string().max(16).optional(),
  color: z.string().max(32).optional(), // a kind/accent token key, e.g. "connection"
  source: TrackerSource.default("manual"),
  /** For `derived` trackers: the ambient signal(s) this surfaces. */
  signal: TrackerSignalSpec.optional(),
  /** Legacy single-metric derived trackers — read-only, migrated into `signal`
   *  on read (see {@link trackerWithSignal}). No new writes. */
  activityMetric: z.string().max(48).optional(),
  /**
   * Optional daily goal — drives the heatmap color ceiling AND the
   * "you haven't hit this in N days" nudge.
   *
   * **It is no longer private once this tracker is bound to a comparison.** It
   * resolves that member's completion criterion ({@link memberCriterion}) and
   * travels to the comparison's audience as
   * {@link ComparisonMemberSeries.goal}, so a row reads "8 of 12 cups" to
   * everybody who can see the chart. That makes editing this number from the
   * ordinary tracker form — a surface with no comparison anywhere in it —
   * change what a group sees, which is a consequence a form that says nothing
   * about it will surprise somebody with. Same for `unit` above.
   *
   * The comparison's own shared target is a DEFAULT, never a write: nothing in
   * a comparison edits this field, and this field edits nothing in a comparison
   * (see {@link TrackerComparison.target}).
   *
   * **Absent and `0` are different statements, and a form must not blur them.
   * Absent lets the group's shared default apply; `0` deliberately blocks it.**
   * Absent is "no goal of my own": no ceiling on the heatmap, and inside a
   * comparison the shared target becomes this member's criterion wherever the
   * units allow it ({@link memberCriterion} rule 3) — so an absent goal is how
   * somebody takes the group's number rather than how they opt out of having
   * one. `0` is a goal OF zero — an abstinence goal, "none today", a real thing
   * to have set — and it is stored, it travels, and it stops the shared default
   * dead ({@link memberCriterion} rule 2 consults nothing else once a member's
   * own target is present). What it can never be is a DENOMINATOR: zero
   * resolves to no goal for the criterion and draws no heatmap ceiling, so
   * nothing is ever measured as a fraction of it.
   *
   * A negative is neither, and clamping one with `Math.max(0, …)` invents an
   * abstinence goal the user never typed — and, with it, a refusal of the
   * group's default nobody asked for. Reject the input instead, so the person
   * who meant `5` and typed `-5` is told, not silently given a goal.
   */
  target: z.number().nonnegative().optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime().optional(),
  data: TrackerData.default({ counts: {} }),
});
export type Tracker = z.infer<typeof Tracker>;

/** Back-fill a legacy derived tracker's `signal` from `activityMetric` on read, so
 *  old `activity` rows keep rendering. Idempotent; a no-op once `signal` exists. */
export function trackerWithSignal(t: Tracker): Tracker {
  if (t.source === "derived" && !t.signal && t.activityMetric) {
    return {
      ...t,
      signal: { system: "plan", metric: t.activityMetric, aggregate: "sum" },
    };
  }
  return t;
}

/** Lightweight tracker meta without the (potentially large) series blob — for
 *  pickers/lists where the full history isn't needed. */
export const TrackerSummary = Tracker.omit({ data: true });
export type TrackerSummary = z.infer<typeof TrackerSummary>;

export const CreateTrackerRequest = z.object({
  name: z.string().min(1).max(80),
  unit: z.string().max(24).optional(),
  emoji: z.string().max(16).optional(),
  color: z.string().max(32).optional(),
  source: TrackerSource.optional(),
  /** For `derived` trackers — the ambient signal(s) to surface. */
  signal: TrackerSignalSpec.optional(),
  activityMetric: z.string().max(48).optional(),
  /** Optional daily goal. Absent is "no goal of my own", which lets a
   *  comparison's shared target apply; `0` is a goal OF zero, which blocks it.
   *  See {@link Tracker.target} — same field, same rule, and the same reason a
   *  negative must be REJECTED rather than clamped to 0. */
  target: z.number().nonnegative().optional(),
});
export type CreateTrackerRequest = z.infer<typeof CreateTrackerRequest>;

/**
 * Patch a tracker's meta and/or its whole series blob. `data`, when present,
 * REPLACES the series wholesale (the deletion-safe path); meta fields merge —
 * so **an absent meta key leaves the stored value alone.**
 *
 * That merge is why `target` is NULLABLE, for the same reason
 * {@link UpdateTodoRequest.remindAt} is: `.optional()` alone cannot say "the
 * user cleared the daily goal", because absent and cleared look identical on
 * the wire, and the old goal quietly survived every attempt to remove it.
 *
 * **Absent leaves the stored goal; `null` REMOVES it; a number replaces it.**
 * `0` is never the eraser — it is a goal of zero, which is a different
 * statement (see {@link Tracker.target}).
 *
 * This is not only about the tracker's own form. A bound tracker's `target`
 * travels to a comparison's audience as {@link ComparisonMemberSeries.goal} and
 * resolves that member's completion criterion, so a goal that could be set but
 * never removed would leave somebody permanently measured against a number they
 * had stopped choosing. {@link UpdateComparisonRequest.target} spells the same
 * rule for the comparison's own shared default.
 *
 * **A form built on this must SEED every nullable field below from the tracker
 * it is editing.** `sveltekit-superforms` infers `null` as the default for a
 * nullable field — `zod4(UpdateTrackerRequest).defaults` is `{ target: null,
 * unit: null, signal: null }` — so a form initialised from the bare schema
 * submits a CLEAR for a goal, a unit and an ambient signal nobody touched.
 *
 * ```ts
 * defaults({ target: tracker.target ?? null }, zod4(UpdateTrackerRequest))
 * ```
 *
 * Correct in both directions: it restates an existing goal, and for a tracker
 * that has none, `null` clears nothing. **The seed goes FIRST** —
 * `defaults(data, adapter, options?)` is the real signature, and it is what
 * every existing call in this repo passes (`defaults(seed(), zod4(…))`).
 * Reversed, the second argument is read as `SuperSchemaOptions` (`{ id?,
 * defaults? }`), the seed is discarded, and the form starts on the schema's own
 * `{ target: null }` — which is precisely the silent clear this paragraph
 * exists to prevent. `tsc` does reject the reversed call, but as a wall of
 * overload mismatches whose nearest "fix" is the broken one.
 */
export const UpdateTrackerRequest = CreateTrackerRequest.partial().extend({
  data: TrackerData.optional(),
  // Nullability layered onto the SAME field schema, so the sign limit can never
  // drift from the create form's.
  target: CreateTrackerRequest.shape.target.nullable(),
  /**
   * The other clearable field, and for the same merge reason. A self-logged
   * tracker's unit is free text the editor lets you empty; switching one to an
   * ambient signal that has no unit of its own says the same thing. Both used
   * to leave the old word standing next to numbers it no longer described —
   * and a unit is not decoration here, it is what
   * {@link TrackerComparison.unit} matches a member against
   * ({@link sameUnit}), so a stale one changes who is measured how.
   *
   * `null` REMOVES it; absent leaves it; a string replaces it.
   * {@link UpdateComparisonRequest.unit} spells the same rule on the
   * comparison's side.
   */
  unit: CreateTrackerRequest.shape.unit.nullable(),
  /**
   * The third clearable field, and the one a person reaches for by changing
   * their mind about the whole tracker: **"stop deriving this — I'll log it
   * myself."**
   *
   * A `derived` tracker's days are not stored, they are computed from this spec
   * on every read ({@link TrackerSignalSpec}), so the spec IS the series. While
   * `.optional()` was the only thing this field could say, there was no way to
   * withdraw one: absent meant "I didn't touch this", the stored spec stood, and
   * a tracker switched to self-logged kept a live description of an ambient
   * signal its owner had walked away from.
   *
   * `null` REMOVES it; absent leaves it; a spec replaces it — and "replaces" is
   * whole-object, never a merge, so re-pointing a tracker from a group to inline
   * sources leaves no stale `groupId` behind ({@link
   * TrackerRepository.setSignal}).
   *
   * **This does not touch `source`, and `source` does not touch this.** They are
   * two facts about a tracker, and a patch that mentions one says nothing about
   * the other — a server that inferred the clear from `source: "manual"` would
   * destroy a spec the caller never mentioned, which is the exact rule ("an
   * absent key leaves the stored value alone") this whole family of nullable
   * fields exists to keep. The tracker editor sends BOTH, because it is the one
   * surface that shows both controls at once and knows what it is replacing.
   *
   * A `derived` tracker whose spec is cleared and left derived simply derives an
   * empty series — the same nothing it shows when a spec resolves to no sources.
   * The editor's own validation is what stops somebody parking there; the wire
   * stays free to make the change in two steps.
   */
  signal: CreateTrackerRequest.shape.signal.nullable(),
});
export type UpdateTrackerRequest = z.infer<typeof UpdateTrackerRequest>;

/** External/API ingestion: merge (default) or replace dated readings. This is
 *  the shape the "api" source documents to callers. */
export const IngestTrackerRequest = z.object({
  entries: z
    .array(z.object({ date: z.iso.date(), value: z.number() }))
    .max(2000),
  mode: z.enum(["merge", "replace"]).default("merge"),
});
export type IngestTrackerRequest = z.infer<typeof IngestTrackerRequest>;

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

/** Circle photos: same small web image types + size budget as avatars. A circle
 *  icon is a group's "avatar", uploaded to private S3 and shown to its members
 *  (emoji/color remain the zero-upload fallback). */
export const CIRCLE_ICON_MIME = AVATAR_MIME;
export const CIRCLE_ICON_MAX_BYTES = AVATAR_MAX_BYTES;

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
    /** The device's IANA zone (`Intl…resolvedOptions().timeZone`). The one
     *  reliable way to know a user's wall clock: the profile location's
     *  `timezone` is only populated on the Open-Meteo geocoding path, so on a
     *  Google-Places deployment it is absent for nearly everyone. Time-of-day
     *  sensitive sends (release roll-ups) resolve the user's clock from here. */
    timezone: z.string().optional(),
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
  // Direct messages. Circle messages are a SEPARATE key: a busy circle is the
  // noisiest thing the app can send, and silencing it must never cost the user
  // their DMs.
  "messages",
  "circleMessages",
  "friendRequests",
  "circleInvites",
  "stories",
  // Shared projects: an invite, a handoff answered, a step finished by someone
  // else. Previously laundered through `messages`, which meant turning off DMs
  // silently killed project handoffs.
  "projects",
  // Plans made with other people: a meetup proposed or answered, a circle
  // hangout, an RSVP landing with the organizer.
  "planTogether",
  // The user's own reminders, delivered at the instant they chose. Their words,
  // their time: the least surprising notification the app can send.
  "reminders",
  // A block on today's plan is about to start. Opt-IN as a category, and opt-in
  // AGAIN per block, so nothing nags by default (see `notifyAtStart` on an
  // event override).
  "planBlocks",
  // One morning note when the day is shaped. Opt-IN: a daily self-invited
  // summary is welcome, a daily uninvited one is a summons.
  "dayBrief",
  // New-release roll-ups for media the user explicitly tracks. Unlike a person
  // reaching out, this is a content broadcast — so it is opt-IN, invited in
  // context from the Playlist.
  "mediaReleases",
  // Somebody invited you to watch a metric side by side, or answered your
  // invitation. A person reaching out about a thing you both do — the same
  // shape as a friend request, and kept out of `friendRequests` so silencing
  // one never silences the other.
  "comparisons",
  // Billing/pre-charge notices. Intentionally NOT a key in NotificationPrefs —
  // a subscription charge reminder is legally required, so it is never
  // user-suppressible (the sender treats a missing pref key as "always on").
  "billing",
]);
export type NotificationCategory = z.infer<typeof NotificationCategory>;

/**
 * Per-category opt-outs. A key missing from the stored blob falls back to the
 * default below, so every default is a decision about people who never opened
 * this screen: ON only where another PERSON is acting toward the user (or the
 * user set the cue themselves), OFF for anything the product initiates.
 *
 * `circleMessages` is the one key that must not be read naively: it was split
 * out of `messages` after launch, so a stored blob with `messages: false` and
 * no `circleMessages` means the user silenced BOTH. Read prefs through
 * {@link resolveNotificationPrefs}, never `NotificationPrefs.parse` directly.
 */
export const NotificationPrefs = z.object({
  messages: z.boolean().default(true),
  circleMessages: z.boolean().default(true),
  friendRequests: z.boolean().default(true),
  circleInvites: z.boolean().default(true),
  stories: z.boolean().default(true),
  projects: z.boolean().default(true),
  planTogether: z.boolean().default(true),
  /** The user authored the reminder and picked its instant: that IS consent. */
  reminders: z.boolean().default(true),
  /** Opt-IN, and opt-in again per block. */
  planBlocks: z.boolean().default(false),
  /** Opt-IN: a daily note must be invited. */
  dayBrief: z.boolean().default(false),
  /** Opt-IN: a content broadcast, not a person reaching out, so existing users
   *  are never retroactively enrolled by a schema default. */
  mediaReleases: z.boolean().default(false),
  /** ON, for the same reason as `friendRequests`: another PERSON is inviting
   *  you into something, and an invitation nobody hears is an invitation that
   *  did not happen. */
  comparisons: z.boolean().default(true),
});
export type NotificationPrefs = z.infer<typeof NotificationPrefs>;

/**
 * Change some categories and leave the rest alone — **the shape that makes
 * "absent" actually absent.**
 *
 * `NotificationPrefs.partial()` does not do this, and the difference is not
 * academic. `.partial()` marks a key optional; it does NOT stop the
 * `.default()` underneath from firing, so
 * `NotificationPrefs.partial().parse({ messages: false })` comes back with all
 * TWELVE keys at their defaults. `NotificationsService.setPrefs` layers what it
 * is handed over what is stored, so a caller who names one category resets
 * every other one: the three opt-INs (`dayBrief`, `planBlocks`,
 * `mediaReleases`) forced off, and anything the user silenced resurrected to
 * `true` — which `resolveNotificationPrefs` cannot repair afterwards, because a
 * written `true` is an explicit answer rather than an absence.
 *
 * Derived from `NotificationPrefs.shape` rather than restated, so a new
 * category is a value and not a second edit: add it above and it is patchable
 * here the same day. `unwrap()` peels the `.default()` off each field, leaving
 * the field's own schema; `clearable-fields.test.ts` pins the two key sets
 * equal so the derivation cannot silently stop covering one.
 */
const notificationPrefsPatchShape = Object.fromEntries(
  Object.entries(NotificationPrefs.shape).map(([key, field]) => [
    key,
    field.unwrap().optional(),
  ]),
) as {
  // The value type is READ OFF each field rather than written down, so the day
  // a non-boolean pref with a default is added the static type follows it. The
  // runtime was always general — `unwrap()` peels whatever default is there —
  // and a hard-coded `ZodBoolean` here would have been the half that lied.
  [K in keyof typeof NotificationPrefs.shape]: z.ZodOptional<
    ReturnType<(typeof NotificationPrefs.shape)[K]["unwrap"]>
  >;
};

export const UpdateNotificationPrefsRequest = z.object(
  notificationPrefsPatchShape,
);
export type UpdateNotificationPrefsRequest = z.infer<
  typeof UpdateNotificationPrefsRequest
>;

/**
 * Parse stored prefs, honouring the `messages` → `circleMessages` split: a blob
 * written before the split carries one answer for both, and an explicit `false`
 * there must keep circle messages silent rather than resurrect them at the
 * schema default.
 */
export function resolveNotificationPrefs(raw: unknown): NotificationPrefs {
  const parsed = NotificationPrefs.parse(raw ?? {});
  const blob = (raw ?? {}) as Record<string, unknown>;
  if (blob.circleMessages === undefined && blob.messages === false) {
    return { ...parsed, circleMessages: false };
  }
  return parsed;
}

/** A wall-clock "HH:mm" in 24h form — the canonical value `TimeField` binds, so
 *  the picker and the wire agree without a conversion step. */
const WallClock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/**
 * A nightly window where nothing is allowed to buzz. Deliberately a SEPARATE
 * record and endpoint from {@link NotificationPrefs}: that shape is a map of
 * category → boolean, and quiet hours is a time window that cuts ACROSS every
 * category. Folding it in would mean a key that isn't a category, which is the
 * kind of shape drift that costs every future reader a second look.
 *
 * `from` may be later than `to` — the window wraps past midnight, which is the
 * normal case (22:00 → 07:00). A window whose ends are equal is empty, not
 * all-day: silencing everything forever is what the device switch is for.
 */
export const NotificationQuietHours = z.object({
  enabled: z.boolean().default(false),
  /** Local wall clock the quiet window opens (inclusive). */
  from: WallClock.default("22:00"),
  /** Local wall clock it closes (exclusive). */
  to: WallClock.default("07:00"),
});
export type NotificationQuietHours = z.infer<typeof NotificationQuietHours>;

/**
 * Quiet hours plus the zone they are actually judged in, which is the most
 * recently seen device's IANA zone rather than anything the user picked here.
 *
 * Read-only, and surfaced deliberately: someone whose phone is in Kolkata but
 * who last opened Pendi on a London laptop is held mid-afternoon and rung at
 * half three, and the only defensible version of that is one the settings
 * screen names out loud. `null` when no device has reported a zone yet, which
 * is also when quiet hours cannot apply at all.
 */
export const NotificationQuietHoursState = NotificationQuietHours.extend({
  zone: z.string().nullable().default(null),
});
export type NotificationQuietHoursState = z.infer<
  typeof NotificationQuietHoursState
>;

/**
 * Categories quiet hours may never silence.
 *
 * `billing` because a pre-charge notice is legally required, and `reminders`
 * because the user wrote it and picked its instant — holding back a 3am alarm
 * someone deliberately set is the app overruling them about their own night.
 *
 * `planBlocks` for the same reason, only more so: a block nudge takes THREE
 * deliberate acts — the category on, the per-block switch, and an explicitly
 * chosen lead time — which is strictly more consent than a reminder. Someone
 * who flags an 05:00 departure asked for that nudge three times, and this is
 * why the sender drops its own sleep-window filter rather than second-guessing
 * them. The exemption is safe here specifically because every row in that queue
 * is individually flagged by construction: there is no "notify me for all
 * blocks" path that could turn it into a nightly firehose.
 *
 * Everything else is Pendi or another person choosing the moment, which is
 * exactly what a quiet window exists to defer.
 */
export const QUIET_HOURS_EXEMPT: readonly NotificationCategory[] = [
  "billing",
  "reminders",
  "planBlocks",
];

export function isQuietHoursExempt(category: NotificationCategory): boolean {
  return QUIET_HOURS_EXEMPT.includes(category);
}

/** Minutes since local midnight for an "HH:mm", or null when unparseable. */
export function minutesOfDay(hhmm: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/**
 * Whether `localMinutes` (minutes since the USER'S local midnight) falls inside
 * the quiet window. Callers own the timezone resolution and pass the already
 * localized clock, so this stays pure and testable.
 *
 * Disabled or unparseable windows are never quiet: a malformed stored value
 * must fail OPEN, because silently swallowing someone's notifications is a far
 * worse failure than one that arrives during their evening.
 */
export function isWithinQuietHours(
  quiet: NotificationQuietHours,
  localMinutes: number,
): boolean {
  if (!quiet.enabled) return false;
  const from = minutesOfDay(quiet.from);
  const to = minutesOfDay(quiet.to);
  if (from === null || to === null || from === to) return false;
  return from < to
    ? localMinutes >= from && localMinutes < to
    : // Wraps past midnight: quiet is everything at or after `from`, plus
      // everything before `to` on the far side of the night.
      localMinutes >= from || localMinutes < to;
}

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

/** Which illustration kit the signed-out welcome screen draws from. */
export const WelcomeKit = z.enum(["retro-warm", "pendulum"]);
export type WelcomeKit = z.infer<typeof WelcomeKit>;

/** Public brand config (admin-managed). A field is absent when it's unset — the
 *  app then falls back to its own default. */
export const BrandConfig = z.object({
  /** The illustration kit the signed-out welcome screen uses. */
  welcomeKit: WelcomeKit.optional(),
});
export type BrandConfig = z.infer<typeof BrandConfig>;

/**
 * The cache epoch for MUTABLE static assets — the ones served from a stable URL
 * whose bytes can change under it (the FloraSynth bark/foliage textures being
 * the ones that bit us).
 *
 * nginx stamps images `Cache-Control: public, max-age=604800` with no
 * `must-revalidate`, which is correct for an asset whose URL identifies its
 * content and wrong for one whose URL is just a name. When the bytes behind such
 * a name change, every browser that already has it keeps the old copy for a
 * week and never asks — no redeploy, no CDN purge and no cache-rule change
 * reaches it, because the client does not make a request at all.
 *
 * So the app appends `?v=<version>` to those URLs, and an admin can bump the
 * number to change the cache KEY. It is deliberately a plain integer rather than
 * a timestamp or hash: it has to be readable in a log, comparable at a glance,
 * and typeable by a human in a hurry.
 *
 * Absent means "never bumped" — the app then omits the parameter entirely, so a
 * fresh install's URLs stay clean and byte-identical to the ones nginx and
 * Cloudflare already have cached.
 *
 * This can only reach URLs the APP BUILDS AT RUNTIME. An asset referenced from
 * a static page's own HTML or CSS (the Tree Studio's markup) is not stamped by
 * this and needs a content-hashed filename instead.
 */
export const AssetConfig = z.object({
  version: z.number().int().min(0).optional(),
});
export type AssetConfig = z.infer<typeof AssetConfig>;

// ── Billing & entitlement ────────────────────────────────────────────────────
// The paywall gates ONLY Pendi-hosted AI. BYOK + on-device (local) are exempt.
// One `subscription:<userId>` record is the single source of truth; every AI
// gate reads only it. Providers (Dodo, RevenueCat, comp-codes, future Stripe)
// normalize their events into this shape — see `NormalizedSubEvent`.

/** Lifecycle status a subscription source can be in. Provider-agnostic. */
export const SubStatus = z.enum([
  "trialing",
  "active",
  "grace", // dunning / billing-issue window; access RETAINED until graceUntil
  "paused", // Android SUBSCRIPTION_PAUSED
  "refunded", // immediate revoke
  "disputed", // chargeback opened → immediate revoke
  "canceled", // cancel scheduled; access kept until period end
  "expired",
]);
export type SubStatus = z.infer<typeof SubStatus>;

/** The user-facing tier, derived from the active source(s). */
export const SubTier = z.enum(["free", "trial", "paid", "comp"]);
export type SubTier = z.infer<typeof SubTier>;

/** Which billing backend an entitlement source came from. */
export const BillingProviderKind = z.enum(["dodo", "rc", "comp", "stripe"]);
export type BillingProviderKind = z.infer<typeof BillingProviderKind>;

/** Providers that represent a PAID billing method (everything except `comp`, a
 *  reviewer/promo grant). A source from one of these owns billing for the
 *  single-biller exclusivity gate — key off this, never an inline
 *  `!== 'dodo' && !== 'rc'` (which silently treats a new paid provider as free). */
export const PAID_PROVIDERS: readonly BillingProviderKind[] = [
  "dodo",
  "rc",
  "stripe",
];
export const isPaidProvider = (
  k: BillingProviderKind | null | undefined,
): boolean => !!k && PAID_PROVIDERS.includes(k);

/** The platform a user can actively manage their subscription on. */
export const ManagementPlatform = z.enum(["web", "ios", "android", "none"]);
export type ManagementPlatform = z.infer<typeof ManagementPlatform>;

/** A store platform that sells the in-app subscription (the axis a store
 *  product id is keyed by — NOT the store brand `appstore`/`playstore`). */
export const StorePlatform = z.enum(["ios", "android"]);
export type StorePlatform = z.infer<typeof StorePlatform>;

/** Fields every provider source normalizes to, so `isSourceActive` is uniform. */
const SubSourceBase = {
  status: SubStatus,
  /** Effective access-until (ISO). Access is retained until this instant. */
  expiresAt: z.iso.datetime().optional(),
  /** Dunning/grace window end (ISO); takes precedence over expiresAt in grace. */
  graceUntil: z.iso.datetime().optional(),
  updatedAt: z.iso.datetime().optional(),
};

/** Set on a REPEAT (or abuse) identity's trial source: the free-trial window
 *  grants NO access (one free trial per identity, ever), so entitlement begins
 *  only when the first real charge posts (status → active). Keeps a returning
 *  customer able to subscribe and pay, without handing out a second freebie. */
const noFreeTrialField = { noFreeTrial: z.boolean().optional() };

/** Server-owned bound on a trialing source's FREE access (ISO): the end of the
 *  identity's ONE trial window (`trialStartedAt + trialDays`). A first-ever
 *  activation stamps a fresh full window; a returning identity inside its
 *  window resumes the ORIGINAL end (never a fresh 7 days). Once the first
 *  charge posts (status → active) it stops mattering. Distinct from
 *  `noFreeTrial`, which withholds ALL free access. */
const trialAccessField = { trialAccessUntil: z.iso.datetime().optional() };

/**
 * A single billing source on the subscription record — provider-agnostic. Every
 * source shares `SubSourceBase`; provider-specific fields are optional and set
 * only by the relevant adapter (web/desktop sets `customerId`/`currentPeriodEnd`/
 * `cancelAtPeriodEnd`; a store sets `store`/`multiStore`; a comp sets `code`/
 * `kind`). Keyed by `BillingProviderKind` in `SubscriptionRecord.sources`, so a
 * NEW provider is a new key, never a new field on the record.
 */
export const SubSource = z.object({
  ...SubSourceBase,
  ...noFreeTrialField,
  ...trialAccessField,
  customerId: z.string().optional(),
  subId: z.string().optional(),
  trialEndsAt: z.iso.datetime().optional(),
  currentPeriodEnd: z.iso.datetime().optional(),
  cancelAtPeriodEnd: z.boolean().optional(),
  /** Store field (store sources): app_store | play_store | mac_app_store | … */
  store: z.string().optional(),
  /** Set at reconcile when a store reports MORE THAN ONE live subscription for
   *  this user (family sharing / cross-store races) — duplicate billing the
   *  admin should resolve. Refreshed on every reconcile. */
  multiStore: z.boolean().optional(),
  /** Comp (access-/discount-code) sources only: the redeemed code + its kind. */
  code: z.string().optional(),
  kind: z.enum(["free_forever", "free_days", "percent_off"]).optional(),
});
export type SubSource = z.infer<typeof SubSource>;

/**
 * The single source of truth, keyed `subscription:<userId>`. `aiEntitled` is a
 * DERIVED mirror = any source active; never set it by hand — recompute it from
 * the sources on every write.
 */
export const SubscriptionRecord = z.object({
  id: z.string().optional(), // meta::id(id) === userId
  tier: SubTier,
  aiEntitled: z.boolean(),
  /** Billing sources keyed by provider (`dodo`/`rc`/`comp`/`stripe`/…). A source
   *  is present only when the user has (or had) that provider; a new provider is
   *  a new KEY, not a new record field. Replaces the old named dodo/rc/comp
   *  slots. */
  sources: z.partialRecord(BillingProviderKind, SubSource).optional(),
  /** Which pre-charge reminder buckets already fired this trial. */
  remindersSent: z.array(z.enum(["d3", "d2", "d1", "d0"])).optional(),
  /** The platform the user actively subscribed on (management routing). */
  managementPlatform: ManagementPlatform.optional(),
  updatedAt: z.iso.datetime().optional(),
});
export type SubscriptionRecord = z.infer<typeof SubscriptionRecord>;

/** The concept a billing timeline row represents — named for the lifecycle
 *  event, never the provider (a `dodo`/`rc`/`stripe` refund is all `refund`).
 *  `reconciled` is our own local drift-heal, not a provider event. */
export const BillingTimelineType = z.enum([
  "purchase",
  "renewal",
  "cancel",
  "uncancel",
  "refund",
  "dispute",
  "grace",
  "expire",
  "transfer",
  "product_change",
  "comp_grant",
  "comp_revoke",
  "reconciled",
]);
export type BillingTimelineType = z.infer<typeof BillingTimelineType>;

/** Where a timeline row came from: a provider webhook, a reconcile (live GET or
 *  local recompute), an admin action, or a cron. */
export const BillingTimelineOrigin = z.enum([
  "webhook",
  "reconcile",
  "admin",
  "cron",
]);
export type BillingTimelineOrigin = z.infer<typeof BillingTimelineOrigin>;

/**
 * The normalized event every provider adapter produces from a webhook or an
 * IAP validation. `EntitlementService.applyEvent` is the ONLY consumer.
 */
export const NormalizedSubEvent = z.object({
  provider: BillingProviderKind,
  userId: z.string(),
  status: SubStatus,
  currentPeriodEnd: z.iso.datetime().optional(),
  expiresAt: z.iso.datetime().optional(),
  graceUntil: z.iso.datetime().optional(),
  trialEndsAt: z.iso.datetime().optional(),
  cancelAtPeriodEnd: z.boolean().optional(),
  customerId: z.string().optional(),
  subId: z.string().optional(),
  store: z.string().optional(),
  /** Stable provider event id — backs two-phase idempotency. */
  eventId: z.string(),
  /** Production vs sandbox — sandbox never grants prod entitlement. */
  environment: z.enum(["production", "sandbox"]),
  /** True ONLY for an explicit payment-revocation reversal (Dodo dispute won /
   *  RC refund reversed). It alone lifts a sticky refunded/disputed source and
   *  clears the abuse flag — a routine active/renewal (or a bare reconcile-GET)
   *  never does. */
  reversal: z.boolean().optional(),
  /** True for an event that proves the store took a genuinely NEW charge (RC
   *  INITIAL_PURCHASE) or moved a live sub onto this account (RC TRANSFER-to).
   *  It lifts a sticky refunded/disputed source — RC's subId is the PRODUCT id,
   *  identical across every purchase a user ever makes, so the "different
   *  subId" escape can never fire for a store re-purchase and a re-subscribing
   *  refunded user would otherwise be charged with no access forever. Unlike
   *  `reversal` it NEVER clears the abuse flag (a fresh purchase does not
   *  un-prove a chargeback). */
  freshPurchase: z.boolean().optional(),
  /** RC reconcile only: MORE THAN ONE live store subscription backs this user
   *  (family sharing / cross-store races) — mirrored onto `RcSource.multiStore`
   *  so the duplicate-billing alert can fire. */
  multiStore: z.boolean().optional(),
  /** RC reconcile only: the subscriber holds a LIVE store subscription while
   *  the entitlement grants nothing — the product is not attached to the
   *  entitlement (or the entitlement id is wrong), so the store keeps charging
   *  a user reconcile writes as `expired`. Observability only (the write stays
   *  honest to the entitlement); surfaces the `store_unmapped_sub` alert. */
  unmappedLiveSub: z.boolean().optional(),
  /** Charge amount in MINOR units (e.g. 1000 = $10.00), when the event carries
   *  one. Timeline/observability only — the entitlement logic never reads it, so
   *  the money paths are untouched. Normalized to minor units by the adapter. */
  amount: z.number().int().optional(),
  /** ISO 4217 currency for `amount`. */
  currency: z.string().optional(),
  /** The adapter's faithful timeline classification when it knows it (e.g. a RC
   *  `INITIAL_PURCHASE` → `purchase`). The capture hook falls back to a
   *  status-transition heuristic when absent. */
  timelineType: BillingTimelineType.optional(),
  /** Skip the per-user timeline row for this event — set by an adapter for a
   *  REDUNDANT delivery that carries no distinct transition (e.g. Dodo's
   *  `payment.succeeded` / generic `subscription.updated`, which re-affirm an
   *  activation the `subscription.active`/`.renewed` event already recorded).
   *  Entitlement still applies the event; only the timeline is spared a
   *  duplicate/conflicting row. Never set for a real state change. */
  timelineSuppress: z.boolean().optional(),
  /** A STATUS-ONLY assertion whose payload does NOT carry authoritative
   *  subscription state (period-end, cancel-at-period-end, trial window) — e.g.
   *  a Dodo `payment.succeeded` (a Payment object) or `dunning.recovered` (a
   *  DunningAttempt object), neither of which is a subscription snapshot. The
   *  writer merges ONLY the status (and the grace window) and MUST NOT touch the
   *  fields the event can't speak to, so an incomplete delivery can never delete
   *  a known `expiresAt` / un-schedule a cancel. A full subscription snapshot
   *  (any webhook whose data is a Subscription, or a reconcile-via-GET) is never
   *  partial and rewrites the whole source. */
  partial: z.boolean().optional(),
});
export type NormalizedSubEvent = z.infer<typeof NormalizedSubEvent>;

/**
 * One append-only row in the per-user billing timeline (#131) — our own
 * normalized history of what the entitlement engine did, so a web→store move
 * reads as one continuous story. Keyed by `provider` (BillingProviderKind) +
 * the `store` axis + `origin`; NEVER a per-provider column, so a new provider is
 * a new enum value, not a schema change. Retained through account deletion for
 * money-safety.
 */
export const BillingTimelineEvent = z.object({
  id: z.string().optional(), // meta::id(id) — the composite idempotency key
  userId: z.string(),
  at: z.iso.datetime(),
  provider: BillingProviderKind,
  /** Store axis (app_store | play_store | web | …) when relevant; never a brand
   *  branch — the value is carried, not switched on. */
  store: z.string().optional(),
  type: BillingTimelineType,
  status: SubStatus,
  /** The source's status BEFORE this transition, for feed fidelity. */
  fromStatus: SubStatus.optional(),
  environment: z.enum(["production", "sandbox"]),
  /** Charge amount in MINOR units when carried (see NormalizedSubEvent.amount). */
  amount: z.number().int().optional(),
  currency: z.string().optional(),
  origin: BillingTimelineOrigin,
  note: z.string().optional(),
});
export type BillingTimelineEvent = z.infer<typeof BillingTimelineEvent>;

/** One entry in the merged admin timeline feed: either a provider/engine event
 *  (`source: 'event'`) or an admin action pulled from the audit log
 *  (`source: 'admin'`). */
export const UserTimelineEntry = z.object({
  id: z.string(),
  at: z.iso.datetime(),
  source: z.enum(["event", "admin"]),
  type: z.string(), // BillingTimelineType, or an admin action label
  provider: BillingProviderKind.optional(),
  store: z.string().optional(),
  status: SubStatus.optional(),
  fromStatus: SubStatus.optional(),
  environment: z.enum(["production", "sandbox"]).optional(),
  amount: z.number().int().optional(),
  currency: z.string().optional(),
  origin: BillingTimelineOrigin,
  note: z.string().optional(),
  /** Admin entries only: who performed the action. */
  adminEmail: z.string().optional(),
});
export type UserTimelineEntry = z.infer<typeof UserTimelineEntry>;

/** A page of the merged per-user timeline; `nextBefore` is the `at` cursor for
 *  the next (older) page, present only when more rows remain. */
export const UserTimelineView = z.object({
  userId: z.string(),
  entries: z.array(UserTimelineEntry),
  nextBefore: z.iso.datetime().optional(),
});
export type UserTimelineView = z.infer<typeof UserTimelineView>;

/** A source's active-ness. Pure + shared by client and server. Refund/dispute
 *  are an immediate-revoke override regardless of any remaining expiry. */
export function isSourceActive(
  s:
    | { status: SubStatus; expiresAt?: string; graceUntil?: string }
    | undefined
    | null,
  nowMs: number,
): boolean {
  if (!s) return false;
  if (s.status === "refunded" || s.status === "disputed") return false;
  // `paused` (Android): the pause takes effect when the PAID period ends, so
  // access is retained until `graceUntil ?? expiresAt` — the user paid for it.
  // A boundless pause (no known end) fails CLOSED: unlike `active`, a paused
  // sub is not being billed, so an unbounded grant would never expire.
  if (s.status === "paused") {
    const until = s.graceUntil ?? s.expiresAt;
    return !!until && nowMs < Date.parse(until);
  }
  // `canceled` = cancellation SCHEDULED — access is retained until the paid
  // period ends (the `now < until` check below gates it).
  if (
    !(
      s.status === "active" ||
      s.status === "trialing" ||
      s.status === "grace" ||
      s.status === "canceled"
    )
  )
    return false;
  const until = s.graceUntil ?? s.expiresAt;
  if (!until) return true; // active with no known expiry → treat as active
  return nowMs < Date.parse(until);
}

/**
 * Whether the entitlement view shows a PAID billing method (Dodo or a store
 * via RevenueCat) that hasn't fully ENDED — the client-side single-biller
 * exclusivity gate: while this is true, no OTHER billing method may open a
 * checkout/payment sheet. Deliberately WIDER than access-oriented activeness:
 * a scheduled cancellation (`canceled`) still owns billing until its period
 * truly lapses, and a `paused` store sub (Android) counts as UNENDED even with
 * no known expiry — a pause can resume billing, so starting a second method
 * would double-bill (the exact opposite fail-direction from `isSourceActive`,
 * which fails closed on granting access). Comp never counts: a promo/reviewer
 * grant must not stop a real paid signup.
 */
export function entitlementHasActivePaidSource(
  dto:
    | Pick<EntitlementDTO, "source" | "status" | "expiresAt">
    | undefined
    | null,
  nowMs: number,
): boolean {
  if (!dto) return false;
  if (!isPaidProvider(dto.source)) return false;
  const s = dto.status;
  if (
    !(
      s === "trialing" ||
      s === "active" ||
      s === "grace" ||
      s === "canceled" ||
      s === "paused"
    )
  )
    return false;
  // Paused = billing suspended but the method still owns the subscription —
  // unended regardless of (or without) an expiry.
  if (s === "paused") return true;
  if (!dto.expiresAt) return true; // live with no known end → still owns billing
  return nowMs < Date.parse(dto.expiresAt);
}

/** Rolling token-usage summary surfaced to the client (for the warm
 *  "limit reached" state, never an upgrade paywall). The budget is a SLIDING
 *  `periodDays` window, not a counter that zeroes on a date: usage ages out
 *  continuously, so the client shows the window length and never a fake reset
 *  time. */
export const UsageSummary = z.object({
  tokensUsed: z.number(),
  tokenBudget: z.number().nullable(),
  /** Length of the rolling usage window in days (admin-tunable per tier). */
  periodDays: z.number(),
  exhausted: z.boolean(),
});
export type UsageSummary = z.infer<typeof UsageSummary>;

/** `GET /subscription` — the client's authoritative entitlement view. The
 *  client refetches this on every `subscription.changed` SSE. */
export const EntitlementDTO = z.object({
  aiEntitled: z.boolean(),
  tier: SubTier,
  status: SubStatus.optional(),
  /** The active source, if any. */
  source: BillingProviderKind.optional(),
  /** Where the sub lives (global entitlement). */
  managementPlatform: ManagementPlatform,
  /** Where THIS client can self-manage; "none" ⇒ show read-only + email link. */
  manageOn: ManagementPlatform,
  expiresAt: z.iso.datetime().optional(),
  trialEndsAt: z.iso.datetime().optional(),
  cancelAtPeriodEnd: z.boolean().optional(),
  /** Whether this identity may still start (or resume) its ONE free trial:
   *  never trialed, or still inside the single 7-day window its first
   *  activation opened. False once the window is spent or the identity is
   *  refund/dispute-flagged. Only set while the user is Free; a returning
   *  Free user inside the window sees `trialEndsAt` = the ORIGINAL window end. */
  trialEligible: z.boolean().optional(),
  /** Dunning/grace copy, e.g. "update your card to keep Pendi AI". */
  billingWarning: z.string().optional(),
  /** True when both a Dodo and a store sub are active (double-billing). */
  duplicateBilling: z.boolean().optional(),
  usage: UsageSummary.optional(),
});
export type EntitlementDTO = z.infer<typeof EntitlementDTO>;

/** A resolved price (minor units, e.g. 1000 = $10.00). */
export const BillingPrice = z.object({
  amount: z.number(),
  currency: z.string(),
  interval: z.enum(["month", "year"]).default("month"),
});
export type BillingPrice = z.infer<typeof BillingPrice>;

/** `config:billing` — admin-managed pricing. Flat $10/mo now; `regions` +
 *  `providerRefs` make regional pricing a DATA change later, not a code change. */
export const BillingConfig = z.object({
  plan: z.string().default("personal"),
  trialDays: z.number().default(7),
  default: BillingPrice,
  /** Region code → price. Resolved by user region, falling back to `default`. */
  regions: z.record(z.string(), BillingPrice).default({}),
  providerRefs: z
    .object({
      dodo: z
        .object({
          productId: z.string().optional(),
          priceIds: z.record(z.string(), z.string()).optional(),
        })
        .optional(),
    })
    .default({}),
  /** Store product ids keyed by STORE PLATFORM (ios/android), not the store
   *  brand — a new store is a new key. Distinct from `providerRefs` (payment
   *  providers): the platform is the axis a mobile client queries StoreKit/Play
   *  with. */
  storeRefs: z
    .partialRecord(
      StorePlatform,
      z.object({ productId: z.string().optional() }),
    )
    .default({}),
  enabled: z.boolean().default(true),
  /** QA escape hatch: userIds allowed to gain entitlement from SANDBOX store
   *  receipts in PRODUCTION (license-tester purchases are always sandbox).
   *  Admin-managed at runtime — unioned with the BILLING_SANDBOX_USER_IDS env
   *  seed. Never exposed through PublicBillingConfig. */
  sandboxUserIds: z.array(z.string()).default([]),
  updatedAt: z.iso.datetime().optional(),
});
export type BillingConfig = z.infer<typeof BillingConfig>;

/** `GET /config/billing` — the public slice the checkout UI needs. The store
 *  product ids let a mobile client (IAP bridge present) query StoreKit / Play
 *  for the product instead of hardcoding the id. */
export const PublicBillingConfig = z.object({
  trialDays: z.number(),
  price: BillingPrice,
  enabled: z.boolean(),
  /** Store product ids keyed by platform (ios/android) — a mobile client reads
   *  `storeProductIds[platform]` to query StoreKit/Play, no brand-named field. */
  storeProductIds: z.partialRecord(StorePlatform, z.string()).optional(),
});
export type PublicBillingConfig = z.infer<typeof PublicBillingConfig>;

/** Per-tier token limits. Generous / abuse-only; admin-tunable without redeploy. */
export const TierLimits = z.object({
  /** Rolling token budget per period; null = unlimited. */
  tokenBudget: z.number().nullable().default(null),
  /** Rolling-window length in days. */
  periodDays: z.number().default(30),
  /** Cheap per-minute request burst cap. */
  burstPerMinute: z.number().default(30),
});
export type TierLimits = z.infer<typeof TierLimits>;

/** `config:limits` — token budgets keyed by tier. */
export const LimitsConfig = z.object({
  free: TierLimits,
  trial: TierLimits,
  paid: TierLimits,
  comp: TierLimits,
  updatedAt: z.iso.datetime().optional(),
});
export type LimitsConfig = z.infer<typeof LimitsConfig>;

/** Access/discount code kinds an admin can issue. */
export const AccessCodeKind = z.enum([
  "free_forever",
  "free_days",
  "percent_off",
]);
export type AccessCodeKind = z.infer<typeof AccessCodeKind>;

/** An admin-issued access/discount code (reviewer & tester bypass). */
export const AccessCode = z.object({
  id: z.string().optional(),
  code: z.string(),
  kind: AccessCodeKind,
  /** free_days → number of days; percent_off → 1-100. */
  value: z.number().optional(),
  maxRedemptions: z.number().optional(),
  redemptions: z.number().default(0),
  expiresAt: z.iso.datetime().optional(),
  note: z.string().optional(),
  revoked: z.boolean().default(false),
  createdAt: z.iso.datetime().optional(),
  createdBy: z.string().optional(),
});
export type AccessCode = z.infer<typeof AccessCode>;

/** `POST /billing/redeem-code`. */
export const RedeemCodeRequest = z.object({ code: z.string().min(1) });
export type RedeemCodeRequest = z.infer<typeof RedeemCodeRequest>;

// ── IAP account attribution (StoreKit appAccountToken / Play obfuscated id) ──
// StoreKit only accepts a UUID, so the client derives one DETERMINISTICALLY
// from the Pendi userId (UUIDv5 under this fixed namespace) — the same user
// always attributes to the same token, letting the server correlate a bare
// store transaction back to the account AND verify a submitted receipt was
// bought by the signed-in user. Shared here so client and server can never
// drift; the constant is pinned byte-identical by a test.

export const PENDI_IAP_NAMESPACE = "9f2c1af4-52fd-4f6b-9a83-6c5c5d9f6c21";

/** WebCrypto/TextEncoder reached structurally through globalThis: this package
 *  compiles with the bare ES lib (no DOM, no node types), but both globals
 *  exist at runtime in every supported environment (browsers, WebViews,
 *  node >= 19). */
type IapGlobals = {
  crypto: {
    subtle: { digest(alg: string, data: Uint8Array): Promise<ArrayBuffer> };
  };
  TextEncoder: new () => { encode(s: string): Uint8Array };
};

/** RFC 4122 v5 (SHA-1, name-based) UUID via WebCrypto — byte-identical on the
 *  browser (app-core) and node (API), which is the whole point. */
export async function uuidV5(name: string, namespace: string): Promise<string> {
  const g = globalThis as unknown as IapGlobals;
  const ns = namespace.replace(/-/g, "");
  const nsBytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++)
    nsBytes[i] = parseInt(ns.slice(i * 2, i * 2 + 2), 16);
  const nameBytes = new g.TextEncoder().encode(name);
  const data = new Uint8Array(nsBytes.length + nameBytes.length);
  data.set(nsBytes);
  data.set(nameBytes, nsBytes.length);
  const hash = new Uint8Array(await g.crypto.subtle.digest("SHA-1", data));
  const b = hash.slice(0, 16);
  b[6] = (b[6] & 0x0f) | 0x50; // version 5
  b[8] = (b[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** `POST /billing/iap/validate` — the client asks the server to reconcile its
 *  store purchase via RevenueCat (the server never trusts the client receipt). */
export const IapValidateRequest = z.object({
  platform: z.enum(["ios", "android", "macos"]),
  productId: z.string().optional(),
  /** The store receipt to register with RevenueCat before reconciling: the
   *  StoreKit 2 signed transaction (JWS) on Apple, the purchase token on Play.
   *  There is no client RC SDK, so a FRESH purchase must carry it — without it
   *  the endpoint only re-reads state RC already knows. */
  fetchToken: z.string().optional(),
});
export type IapValidateRequest = z.infer<typeof IapValidateRequest>;

/** Deep-link payload carried with a push (all values are strings — FCM/APNs/Web
 *  Push only allow string data). Drives tap routing on every client. */
export const PushNotificationData = z.object({
  // Not alphabetical: this list and {@link NotificationCategory} run in the
  // same relative order, so the two can be read side by side when checking
  // that a notice deep-links to the thing whose opt-out it obeys. (They are
  // not one-to-one in either direction — `circleMessages` shares the `message`
  // kind, `friendAccepted` shares the `friendRequests` category — but nothing
  // crosses over another entry, and `billing` is last in both.)
  //
  // A receiver must treat this as an OPEN set: it is a closed `z.enum`, so a
  // kind added after a client shipped fails `PushNotificationData.parse`, and
  // the clients accordingly route off a plain string bag with a default branch
  // rather than parsing. Adding a value here is safe precisely because of that;
  // making a receiver parse this schema would end it.
  kind: z.enum([
    "message",
    "friendRequest",
    "friendAccepted",
    "circleInvite",
    "story",
    "project",
    "planTogether",
    "reminder",
    "planBlock",
    "dayBrief",
    "mediaRelease",
    // Somebody invited you into a tracker comparison, or joined one of yours.
    // (A join notifies the current steward, who is not necessarily whoever
    // sent the invitation — stewardship passes.) TAP TARGET — this sentence
    // is the contract two separately-written routers implement,
    // `deepLinkForPush` in `@pendi/app-core` and its hand-mirrored twin
    // `deepLinkPath` in `apps/pendi/web/static/service-worker.js` (plain JS,
    // so no typecheck will ever tell you the two disagree): open
    // `/social/compare/<entityId>`, falling back to `/social` when no
    // `entityId` travelled.
    "comparison",
    "billing",
  ]),
  conversationId: z.string().optional(),
  circleId: z.string().optional(),
  actorId: z.string().optional(),
  storyId: z.string().optional(),
  projectId: z.string().optional(),
  /** The thing a notice is about — a meetup, a hangout, a plan block, a
   *  reminder, or a comparison — so a tap can land on it rather than on the
   *  tab it lives in. `kind` says which of those it is and where it opens; a
   *  router that cannot place it (or gets none) falls back to that kind's list
   *  surface.
   *
   *  NOT every kind's routers read it yet, so "can land" is deliberate: a
   *  `reminder` ships its id here, but both routers send `reminder` to
   *  `/todos` unconditionally and never look. That is a tap worth landing one
   *  day (the reminder's own text is the whole message, so the list is a fair
   *  place to arrive meanwhile) — it is NOT dead weight to strip on an audit
   *  of the string bag, which would foreclose the fix. */
  entityId: z.string().optional(),
  /** Local date (YYYY-MM-DD) a day-scoped notice belongs to. */
  date: z.string().optional(),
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

// ── Calendar interop ────────────────────────────────────────────────────────

/**
 * Where an external calendar's events come from. Deliberately named for the
 * TRANSPORT/axis, never a vendor: `ics_file` is a one-shot upload/import,
 * `ics_url` is a pollable subscription URL. Future backends (a live API sync,
 * CalDAV, …) land here as NEW VALUES — adding one must be a data change, never
 * a schema change, so nothing downstream may branch on a brand name.
 */
export const CalendarSourceKind = z.enum(["ics_file", "ics_url"]);
export type CalendarSourceKind = z.infer<typeof CalendarSourceKind>;

/** Kinds that are re-fetchable on a schedule (a poller can refresh them without
 *  the user re-uploading). Key off this, never an inline `kind === 'ics_url'`,
 *  so a future pollable kind is covered automatically. */
export const POLLABLE_CALENDAR_SOURCES: readonly CalendarSourceKind[] = [
  "ics_url",
];
export const isPollableCalendarSource = (
  k: CalendarSourceKind | null | undefined,
): boolean => !!k && POLLABLE_CALENDAR_SOURCES.includes(k);

/** Outcome of the last refresh attempt for a source. */
export const CalendarSyncStatus = z.enum(["ok", "error"]);
export type CalendarSyncStatus = z.infer<typeof CalendarSyncStatus>;

/**
 * One connected external calendar, user-scoped and vendor-neutral. `url` is only
 * meaningful for a pollable kind (an uploaded file has none); everything else is
 * shared by every kind, so a new backend adds a `CalendarSourceKind` value and
 * reuses this exact row.
 */
export const CalendarSource = z.object({
  id: z.string(),
  kind: CalendarSourceKind,
  /** User-given label ("Work", "Family") — never a provider name. */
  name: z.string(),
  enabled: z.boolean(),
  /** Subscription URL; set only for pollable kinds. */
  url: z.string().optional(),
  createdAt: z.iso.datetime(),
  lastSyncedAt: z.iso.datetime().optional(),
  lastSyncStatus: CalendarSyncStatus.optional(),
  lastSyncError: z.string().optional(),
  /** Events currently stored for this source (last successful sync). */
  eventCount: z.number().int().nonnegative().optional(),
  /**
   * IANA zone the client was in when it connected this source, captured so the
   * SERVER-SIDE poller (which has no client request, and cannot trust a profile
   * whose location may never have been geocoded) can re-expand zoned/UTC ICS
   * times into the same local wall clock the user first saw. Absent → the
   * ingest falls back to the profile/device zone, then the host zone.
   */
  timeZone: z.string().optional(),
});
export type CalendarSource = z.infer<typeof CalendarSource>;

/**
 * A normalized event imported from an external calendar, keyed by its source.
 *
 * RECURRENCE IS PRE-EXPANDED BEFORE STORAGE — there is deliberately NO `rrule`
 * field. `@pendi/engine`'s `occursOn` (src/time.ts) understands only
 * `FREQ=DAILY` and `FREQ=WEEKLY;BYDAY=…` and SILENTLY RETURNS TRUE (i.e. "every
 * day") for anything else, so real-world rules (MONTHLY, INTERVAL, COUNT,
 * UNTIL, BYMONTHDAY, EXDATE) would be catastrophically mis-expanded into a
 * daily event. Storing one row per concrete occurrence keeps every reader —
 * engine, UI, per-day queries — free of RRULE interpretation entirely. The ICS
 * parser owns expansion; `date` then makes a day lookup a single indexed read.
 */
export const ExternalEvent = z.object({
  id: z.string(),
  /** The `CalendarSource` this occurrence was imported from. */
  sourceId: z.string(),
  /**
   * The foreign calendar's UID for this occurrence — the stable upsert key
   * (`(sourceId, uid)` is UNIQUE), so a re-sync updates in place instead of
   * duplicating. Expanded occurrences of one recurring series must carry
   * per-occurrence-distinct uids (e.g. `⟨uid⟩#⟨recurrence-id⟩`).
   */
  uid: z.string(),
  title: z.string(),
  /** ISO local datetime (no zone suffix) — matches the plan block convention. */
  start: z.string(),
  end: z.string(),
  allDay: z.boolean(),
  /** YYYY-MM-DD of `start`, denormalized for a cheap indexed per-day query. */
  date: z.string(),
  location: z.string().optional(),
  description: z.string().optional(),
});
export type ExternalEvent = z.infer<typeof ExternalEvent>;

/** Create a calendar source. `url` is required for a pollable kind and ignored
 *  otherwise; a file-backed kind uploads its payload separately. */
export const CreateCalendarSourceRequest = z.object({
  kind: CalendarSourceKind,
  name: z.string().min(1).max(120),
  url: z.string().optional(),
  enabled: z.boolean().optional(),
  /** The client's IANA zone (`Intl…timeZone`) — the only reliable source of the
   *  user's real timezone on web, where no device row exists. Stored on the
   *  source for the poller. */
  timeZone: z.string().optional(),
});
export type CreateCalendarSourceRequest = z.infer<
  typeof CreateCalendarSourceRequest
>;

/** Patch a source's user-editable fields. */
export const UpdateCalendarSourceRequest = z.object({
  name: z.string().min(1).max(120).optional(),
  url: z.string().optional(),
  enabled: z.boolean().optional(),
});
export type UpdateCalendarSourceRequest = z.infer<
  typeof UpdateCalendarSourceRequest
>;

/** Import raw ICS text into a source (the on-device/local path — no server, no
 *  network). The client reads the file and sends its text. */
export const ImportCalendarFileRequest = z.object({
  /** Target source; omitted creates one from `name`. */
  sourceId: z.string().optional(),
  name: z.string().min(1).max(120).optional(),
  /** Raw iCalendar document text. */
  ics: z.string(),
  /** The client's IANA zone (`Intl…timeZone`), used to resolve the file's
   *  zoned/UTC times into local wall clock. See {@link CalendarSource.timeZone}. */
  timeZone: z.string().optional(),
});
export type ImportCalendarFileRequest = z.infer<
  typeof ImportCalendarFileRequest
>;

/** Result of an import or a manual re-sync — the refreshed source plus what the
 *  parse produced, so the UI can report "42 events" without a second read. */
export const CalendarSyncResult = z.object({
  source: CalendarSource,
  eventCount: z.number().int().nonnegative(),
  status: CalendarSyncStatus,
  error: z.string().optional(),
});
export type CalendarSyncResult = z.infer<typeof CalendarSyncResult>;

/** The full list the settings surface renders. */
export const CalendarSourceList = z.object({
  sources: z.array(CalendarSource),
});
export type CalendarSourceList = z.infer<typeof CalendarSourceList>;

/**
 * The per-user outbound feed token row (`calendar_feed:⟨userId⟩`) — the capability
 * that lets an external calendar subscribe to the user's plan.
 */
export const CalendarFeed = z.object({
  token: z.string(),
  createdAt: z.iso.datetime(),
  rotatedAt: z.iso.datetime().optional(),

  /**
   * The PUBLIC free/busy token. Its PRESENCE is the on-switch — there is no
   * separate `enabled` flag, because two fields can disagree and this one
   * cannot: absent means the route has nothing to resolve, so "off" answers 404
   * by construction rather than by remembering a WHERE clause. Disabling UNSETs
   * it, so re-enabling later mints a genuinely NEW url instead of resurrecting
   * one the user retired.
   *
   * THIS IS A SECOND AVAILABILITY-SHARING AXIS, deliberately outside
   * {@link AvailabilityScope}. That model keys on a RELATIONSHIP with another
   * Pendi account — everyone I'm connected to, a circle, a person, each with an
   * expiry — and none of that is meaningful for a capability url handed to
   * someone who does not have Pendi at all. So the two do not collapse into one
   * another: in-app visibility is keyed to identity, this is keyed to a secret
   * and revoked by rotating it. Anything that answers "who can see when I'm
   * free" has to consult BOTH.
   */
  publicToken: z.string().optional(),
  publicCreatedAt: z.iso.datetime().optional(),
  publicRotatedAt: z.iso.datetime().optional(),
  /**
   * Secret that makes the public feed's UIDs opaque. SERVER-ONLY — it must never
   * reach {@link CalendarFeedResponse}.
   *
   * A Pendi block uid is `goal-<label-slug>` / `commit-<label-slug>`, so
   * publishing it verbatim would put the user's goal and commitment names in the
   * one document whose entire purpose is to reveal only WHEN. Salting with a
   * stored secret rather than with `publicToken` also stops whoever holds the
   * url from confirming a guessed label by recomputing the hash.
   */
  publicSalt: z.string().optional(),

  /**
   * Monotonic content revision. Everything that makes a conditional GET possible
   * hangs off this: DTSTAMP, LAST-MODIFIED, SEQUENCE, and the cross-replica
   * cache check. Bumped by every schedule/override write.
   *
   * Deliberately NOT derived from data timestamps: `DayOverride` has no
   * `updatedAt`, and removing an override DELETES the row, so a deletion is
   * invisible to any max(timestamp) derivation.
   *
   * A CHANGE MARKER, NOT A CHANGE COUNT. The bumps are fired and not awaited, so
   * concurrent increments can collapse and the value can jump or skip. It stays
   * monotonic, which is all `SEQUENCE` requires and all a cache check needs —
   * but never infer "how many edits happened" from a delta.
   *
   * ABSENT means 0 — rows minted before this field existed.
   */
  revision: z.number().int().nonnegative().optional(),
  /** When `revision` last advanced. ABSENT falls back to
   *  `rotatedAt ?? createdAt` — NEVER to `now`, which would reintroduce exactly
   *  the per-render instability this field exists to remove, and would do it
   *  silently (every ETag would miss). */
  revisedAt: z.iso.datetime().optional(),
});
export type CalendarFeed = z.infer<typeof CalendarFeed>;

/** The feed token plus the ready-to-paste subscription URL. */
export const CalendarFeedResponse = z.object({
  token: z.string(),
  url: z.string(),
  createdAt: z.iso.datetime(),
  rotatedAt: z.iso.datetime().optional(),
  /** Present ⇔ the busy-only link is switched on. */
  publicToken: z.string().optional(),
  publicUrl: z.string().optional(),
  publicRotatedAt: z.iso.datetime().optional(),
});

/**
 * The wire shape, with the row's secrets made UNREPRESENTABLE.
 *
 * `publicSalt?: never` is a compile-time barrier, not documentation. The obvious
 * way to build this response is `{ ...feed, url }`, and a spread does NOT trigger
 * TypeScript's excess-property check — so a plain `CalendarFeedResponse` return
 * type would let the salt onto the wire silently. Typing the field as `never`
 * makes `string | undefined` unassignable, so the spread fails to compile and
 * the author is forced to name every field that leaves the server.
 *
 * The salt is what keeps the public feed's uids opaque; leaking it to a browser
 * hands anyone with the url the ability to confirm a guessed block label by
 * recomputing the hash, which is the one thing the busy feed exists to prevent.
 */
export type CalendarFeedResponse = z.infer<typeof CalendarFeedResponse> & {
  publicSalt?: never;
  revision?: never;
  revisedAt?: never;
};

// ── Tracker comparisons: one metric, watched side by side ────────────────────
//
// A comparison is a NAMED METRIC — "Water", "Gym visits" — that two friends, or
// the members of a circle, agree to watch together. Each PARTICIPANT binds ONE
// of their OWN trackers to it, which is what keeps this from being a window
// into anybody's tracker list: the only series that ever leaves a person's
// account is the single one they picked, and it only reaches people whose
// invitation they already accepted.
//
// Not everyone in one contributes. A member is either a PARTICIPANT or a
// WATCHER ({@link ComparisonMemberKind}), so sharing does not have to be a
// trade: you can let a friend see how your water is going and ask them to keep
// you honest, without asking them to put a tracker in. One participant and
// several watchers is a whole comparison, not a half-built one.
//
// Four decisions worth stating up front, because every surface downstream
// inherits them:
//
//  1. **The audience is keyed by an enum, never a field per kind.** One
//     `scope` discriminant plus ONE `audienceId` — not `friendUserId` AND
//     `circleId` AND a third one when the next audience arrives. Same shape as
//     {@link AddAvailabilityGrantRequest}, which models this exact
//     circle-or-person axis over one `targetId`; the field is named for the
//     audience here because `target` on this entity is already the shared daily
//     goal, and two fields a letter apart meaning "which circle" and "how many
//     glasses" is a collision waiting for somebody who never read this block.
//     Adding an audience is a new enum value and a service branch; it is not a
//     schema change here, in the row, in the index, or in the purge.
//  2. **Declining or leaving DELETES the member row**, exactly as `friendship`
//     does. There is no `declined` status to keep, because a record of who
//     said no is a thing the product has no use for and the person who said it
//     never asked to leave behind.
//  3. **A friend-scope comparison is readable only while the friendship is
//     live and accepted**, re-checked on EVERY read rather than trusted from
//     the member row — the same consent model open-hours availability already
//     uses. Two people who unfriend each other must stop seeing each other's
//     daily logs at once, and an "accepted" membership row is not evidence
//     that the relationship it was granted under still exists. Enforcement
//     belongs to the API; this is the rule it enforces.
//  4. **Watching is opted into, exactly as contributing is.** A watcher binds
//     nothing and appears in no series, but they got there by ACCEPTING an
//     invitation, not by being handed a link — receiving somebody's daily
//     numbers is a thing the receiver says yes to, and there is no other door
//     in. The status machine below is identical for both kinds; only the
//     binding requirement differs.

/** Who a comparison is shared with. A new audience is a new value here, never
 *  a new column on the comparison. */
export const ComparisonScope = z.enum(["friend", "circle"]);
export type ComparisonScope = z.infer<typeof ComparisonScope>;

/** Where a MEMBER stands — participant and watcher alike, because both accept
 *  the same way (see {@link ComparisonMemberKind}). Only two states,
 *  deliberately: declining or leaving removes the row rather than parking it in
 *  a third. */
export const ComparisonMemberStatus = z.enum(["pending", "accepted"]);
export type ComparisonMemberStatus = z.infer<typeof ComparisonMemberStatus>;

/**
 * What a member DOES in a comparison: contribute a series, or read one.
 *
 * Keyed by an enum so a third arrangement is a VALUE rather than a schema
 * change — the same rule {@link ComparisonScope} follows.
 *
 *  - **participant** — binds one of their OWN trackers, appears in
 *    {@link ComparisonMemberSeries}, and their days are part of
 *    {@link ComparisonBand}. Every member that existed before watchers did is
 *    one of these, which is why an ABSENT kind reads as `participant`
 *    everywhere (see {@link isComparisonParticipant}).
 *  - **watcher** — binds nothing, appears in no series, and contributes nothing
 *    to the band or to any statistic drawn from it. They accepted an invitation
 *    to SEE, and that acceptance is the whole of their consent.
 *
 * **The one direction that moves is watcher → participant**, by binding a
 * tracker ({@link BindComparisonTrackerRequest}), which is always the member's
 * own act and needs no promotion step. The reverse is deliberately not offered:
 * everybody else agreed to a side-by-side arrangement with a known set of
 * people contributing, and quietly stopping while carrying on reading changes
 * that arrangement for all of them without anyone being asked. It is also the
 * exact shape this feature must never take — watching people who are still
 * logging for you. Someone who no longer wants to contribute leaves, which
 * costs nothing and is honest.
 *
 * A participant whose tracker is DELETED has not downgraded: they stay a
 * participant with an empty series, the same as a participant who logged
 * nothing. Absence is absence, here as everywhere else in this block.
 *
 * A watcher never carries a bound tracker, and anything carrying one is a
 * participant — every write path that binds sets the kind in the same
 * statement, so the two cannot drift apart.
 *
 * NOT the same axis as {@link ComparisonRole}. `role` is who may rename,
 * retarget, invite and delete; `kind` is who is in the numbers. They are
 * independent by construction, and neither implies the other.
 */
export const ComparisonMemberKind = z.enum(["participant", "watcher"]);
export type ComparisonMemberKind = z.infer<typeof ComparisonMemberKind>;

/**
 * Read a member's kind where it may be ABSENT — which it is on every row stored
 * before watchers existed, and on anything that has not been through
 * {@link ComparisonMember}'s parse (a stored row, most of all).
 *
 * **Use these rather than comparing the field.** `kind === "participant"` is
 * FALSE for every legacy row, so a series or a band filtered that way silently
 * drops the very people it was built to show, and no type checker can see it.
 * Absent means participant, everywhere, permanently.
 */
export function isComparisonParticipant(
  kind: ComparisonMemberKind | undefined | null,
): boolean {
  return kind !== "watcher";
}

/** The other side of {@link isComparisonParticipant}. Absent is never a
 *  watcher: watching has to have been asked for and agreed to. */
export function isComparisonWatcher(
  kind: ComparisonMemberKind | undefined | null,
): boolean {
  return kind === "watcher";
}

/**
 * Whether the VIEWER may act on the comparison — rename it, move or clear its
 * goal line, invite, delete. Everyone's power over their OWN row (bind, rebind,
 * leave) is total regardless, and needs no role.
 *
 * **`owner` here is STEWARDSHIP, not authorship, and the two are not the same
 * person forever.** Who STARTED the comparison is {@link
 * TrackerComparison.owner}, which is historical and never reassigned.
 * Stewardship is DERIVED on every read: normally the creator, but once they
 * stop being a live member (they left the circle, or the friendship lapsed) it
 * falls to the earliest-joined live accepted member, ties broken by user id.
 * Deriving rather than persisting keeps it reversible — a creator who rejoins is
 * steward again — and stops a comparison outliving its creator as a fixture
 * nobody can rename or delete.
 *
 * **The server projects `owner` ONLY onto the requesting user's own member row**,
 * and only when that user is the current steward; every other row says `member`.
 * So searching the member list for "the one whose role is owner" finds either
 * you or nobody, and "may I act?" is exactly: does MY OWN row say `owner`.
 *
 * That confinement is a privacy decision. If the flag rode on whichever member
 * is steward, a viewer who is accepted and live and can see no steward anywhere
 * would learn one exists and is hidden from them — and only a block hides a live
 * accepted member. Confined to the viewer's own row, its absence says the same
 * thing to everybody: you are not the steward. The cost is that no surface can
 * render "Sam looks after this", which a product that refuses to rank its
 * members can afford.
 */
export const ComparisonRole = z.enum(["owner", "member"]);
export type ComparisonRole = z.infer<typeof ComparisonRole>;

/**
 * One member, as the VIEWER is allowed to see them.
 *
 * This is a per-viewer projection, not the stored row: the server fills it in
 * differently depending on who is asking, and TWO fields differ — `trackerId`
 * and `role`. Both are confined to the viewer's own row, for reasons stated on
 * each; neither can be read as a fact about anybody else. `kind` is expressly
 * NOT one of them, and says why on itself.
 *
 * WHICH ROWS are here is per-viewer too. A member the viewer may not see —
 * because a block stands between them, or because that member's own consent has
 * lapsed — is absent entirely, and nobody is told which of the two it was.
 */
export const ComparisonMember = z.object({
  user: PublicUser,
  status: ComparisonMemberStatus,
  /**
   * Whether this member contributes a series or only reads one — see
   * {@link ComparisonMemberKind}.
   *
   * **Unlike `trackerId` and `role`, this is NOT confined to the viewer's own
   * row, and it must not be.** Anyone whose days are in this chart is owed the
   * knowledge of who receives them; a watcher the participants cannot see is
   * precisely the shape this feature exists to avoid. So every member the
   * viewer may see at all carries their real kind.
   *
   * DEFAULTED rather than optional, alone among the fields added to this block
   * after it shipped. Every stored row that predates watchers is a participant,
   * so a payload from an API that predates them parses to exactly that, and
   * every reader gets a value — there is no absent case for two surfaces to
   * interpret differently. On the STORED row the same field is optional, since
   * nothing parses it on the way out of the database; that is what
   * {@link isComparisonParticipant} is for.
   */
  kind: ComparisonMemberKind.default("participant"),
  /**
   * Whether the VIEWER may act — see {@link ComparisonRole}. `owner` appears
   * **only on the viewer's own row**, and only when they are the current
   * steward, so this is never a fact about the person this row describes.
   */
  role: ComparisonRole,
  /** When they were invited (pending) or accepted — the row's own age. */
  joinedAt: z.iso.datetime(),
  /**
   * Which of the viewer's trackers is bound — **populated ONLY on the viewer's
   * own row**, and absent on everybody else's.
   *
   * Another member's tracker id is not the viewer's business: it addresses a
   * record in that person's private tracker list, and handing it out would turn
   * a shared metric into a handle on the account behind it. The viewer needs
   * their own id to render "you are comparing your Water tracker" and to
   * pre-select the rebind picker; nobody needs anyone else's.
   */
  trackerId: z.string().optional(),
  /**
   * Whether this member has bound a tracker at all. This IS the part other
   * members legitimately need — it is the difference between "Sam logs nothing"
   * and "Sam hasn't picked a tracker yet", and a chart that cannot tell those
   * apart quietly accuses somebody.
   *
   * **Read `kind` first.** For a WATCHER this is always false and carries no
   * such meaning: they bound nothing because there was never anything for them
   * to bind, and rendering "hasn't picked a tracker yet" at them invents a wait
   * nobody is in. The "not yet" reading belongs to an accepted PARTICIPANT
   * alone.
   */
  hasBound: z.boolean(),
});
export type ComparisonMember = z.infer<typeof ComparisonMember>;

/**
 * A comparison from the viewer's side, members embedded — the same shape
 * {@link Circle} uses, so the list and the detail view are one payload.
 *
 * `unit`, `emoji` and `target` describe the SHARED metric, not any one
 * person's tracker: participants may each have named their own tracker
 * something different, and this is the name everyone sees.
 *
 * `members` carries EVERYBODY in it, watchers included — a watcher is a member
 * who contributes nothing (see {@link ComparisonMemberKind}), not a separate
 * list. It is therefore never SHORTER than
 * {@link ComparisonSeriesResponse.series}, which is participants alone, and the
 * two come out exactly as long whenever every member the viewer can see is an
 * accepted, BOUND participant and there are no more than fifty of them. That is
 * the settled state of an established comparison rather than a rule, and three
 * ordinary things break it with no watcher anywhere in sight: a pending
 * invitee, an accepted participant who has not picked a tracker yet, and the
 * fifty-first participant, whom the series cap drops. A comparison is BORN in
 * two of those states — the creator accepted and bound, everybody else pending.
 * Equal length is never permission to zip the two: see that field for why.
 */
export const TrackerComparison = z.object({
  id: z.string(),
  scope: ComparisonScope,
  /**
   * The audience this comparison is scoped to, read through `scope`: a CIRCLE
   * id when `scope` is "circle", and absent for "friend", whose audience is
   * exactly its member rows. One field for every kind, so a third audience is
   * a new `scope` value rather than a fourth column.
   *
   * NOT `target` below, which is the shared daily goal. This one identifies WHO
   * is comparing; that one is the number they compare against.
   */
  audienceId: z.string().optional(),
  /**
   * User id of whoever CREATED it. Historical, never reassigned, and constant
   * whoever is asking — which is exactly why it is safe to ship to everyone,
   * and why it supports no inference about who is currently present.
   *
   * **It is NOT who may act, so never gate an affordance on
   * `owner === signedInUser`.** Who may rename, retarget, invite or delete is
   * the current STEWARD, and the only thing that answers that is the viewer's
   * own member row: `role === 'owner'` (see {@link ComparisonRole}). Reading
   * this field instead strips Edit, Invite and Delete from the very person the
   * server would let use them, the moment a creator walks away — and grants them
   * to a departed creator the server will 403.
   *
   * Nor is it ATTRIBUTION: "started by" or "invited you" off this field can
   * credit somebody who left long ago. Name people from the member rows.
   */
  owner: z.string(),
  name: z.string().min(1).max(80),
  /**
   * "glasses", "visits", "min" — the SHARED DEFAULT unit, and the label on a
   * VALUE-mode axis. Matches `Tracker.unit`'s budget so a tracker's own unit
   * can be offered as the default.
   *
   * **It labels the shared metric, not anybody's numbers.** A participant whose
   * own bound tracker names a unit speaks in THAT one
   * ({@link ComparisonMemberSeries.unit}); this is what a participant whose
   * tracker names none falls back to. It is also the compatibility test for the
   * shared `target` below — see {@link sameUnit} and {@link memberCriterion}.
   *
   * On a FRACTION-mode axis it labels nothing at all, because there is no
   * shared metric there to name: every number is a multiple of its own owner's
   * day (see {@link ComparisonAxis}).
   */
  unit: z.string().max(24).optional(),
  emoji: z.string().max(16).optional(),
  /**
   * An optional SHARED daily goal — the number, not the audience (that is
   * `audienceId` above). Absent means the group is simply watching, with
   * nothing to fall short of.
   *
   * **It is the DEFAULT, not the override.** A participant who has set a target
   * on their own bound tracker is measured against THAT, because a completion
   * criterion has to be true in the unit its owner counts in: "8 of 12 cups"
   * and "3 of 8 litres" are both real days and neither is the other. This
   * number is what a participant whose own tracker sets no target is measured
   * against — and only where the two units are compatible, because a tracker
   * that explicitly names a different unit taking this 12 would print "3 of 12
   * litres" from a 12 that meant cups. {@link memberCriterion} is the whole
   * rule and {@link ComparisonMemberSeries.goal} is its answer.
   *
   * The separation runs BOTH ways, and neither direction writes anything. This
   * never overwrites the private goal anybody set for themselves — it is the
   * number the group agreed to look at, not an edit to anyone's tracker — and a
   * member's private goal never becomes anybody else's either: it resolves
   * their own criterion and nobody's row but theirs.
   */
  target: z.number().nonnegative().optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime().optional(),
  members: z.array(ComparisonMember),
});
export type TrackerComparison = z.infer<typeof TrackerComparison>;

/**
 * Start a comparison, binding your own tracker in the same act — there is no
 * such thing as a comparison whose creator has not picked a series, so the two
 * are one request.
 *
 * **What `audienceId` means is decided by `scope`, and the SERVICE checks it
 * with a `BadRequestException` — not a `.refine()` here.** A refinement on this
 * schema would make `.omit()`/`.partial()` throw at module evaluation, which
 * takes the API down at import time and is invisible to `tsc` (see AI.md). So
 * the rule is written down instead of typed:
 *
 *  - `scope: "circle"` → `audienceId` is a circle id, and the caller must be a
 *    member of it. Every accepted member of that circle is invited EXCEPT
 *    anyone on either side of a block with the caller: suppressing the push
 *    alone would still land the invitation ROW, leaving a blocked person a
 *    pending arrangement about the blocker's daily numbers. The skip is
 *    symmetric and silent — an id that does not qualify is never reported, so
 *    nothing here answers "do these two people have a block".
 *  - `scope: "friend"` → `audienceId` is the invited person's user id, and they
 *    must be an ACCEPTED friend. Only they are invited.
 *
 * This is also the shape a manual form and an LLM tool both fill, field for
 * field, so the two paths cannot drift.
 */
export const CreateComparisonRequest = z.object({
  scope: ComparisonScope,
  /** Who this is with — a circle id or a friend's user id, read through
   *  `scope`. Never both, and never a second field: see the audience rule at
   *  the top of this block. Not `target` below, which is the daily goal. */
  audienceId: z.string(),
  name: z.string().min(1).max(80),
  unit: z.string().max(24).optional(),
  emoji: z.string().max(16).optional(),
  target: z.number().nonnegative().optional(),
  /**
   * The creator's OWN tracker id. Rejected if it belongs to anybody else.
   *
   * **Naming it here shares that tracker's UNIT and TARGET with everybody
   * invited, not only its daily numbers** — see
   * {@link BindComparisonTrackerRequest}, where the widening is argued in full.
   * A create form is the first place anybody meets it, so it is the first place
   * that should say so.
   */
  trackerId: z.string(),
  /**
   * What the people being INVITED join as — participants who will bind a
   * tracker of their own, or watchers who will only read (see
   * {@link ComparisonMemberKind}). Absent means participant, which is what
   * every comparison meant before watchers existed.
   *
   * One kind for the whole invitation, because an invitation is one act. To mix
   * them, invite again with {@link InviteToComparisonRequest}.
   *
   * It does NOT apply to the CREATOR, who is always a participant: `trackerId`
   * above stays required, and binding it is half of what starting a comparison
   * means. That keeps one from ever existing with nobody having agreed to be
   * seen — and it makes `inviteAs: "watcher"` exactly the accountability
   * arrangement, one person logging and everybody else keeping them honest.
   *
   * OPTIONAL rather than defaulted, unlike {@link ComparisonMember.kind}: the
   * service is the only thing that ever reads it, at the moment it writes the
   * invited rows, so there is one place for the absent case to be handled and
   * no filter anywhere that a missing value could silently fall out of.
   */
  inviteAs: ComparisonMemberKind.optional(),
});
export type CreateComparisonRequest = z.infer<typeof CreateComparisonRequest>;

/**
 * Edit the shared metric — the current STEWARD only, enforced server-side.
 *
 * Not "the owner": stewardship is derived and can have moved off the creator
 * (see {@link ComparisonRole}), so gating on {@link TrackerComparison.owner} is
 * wrong in both directions — a creator who left the circle cannot edit, and an
 * heir who never created it can. A client decides whether to offer this form
 * from its OWN member row's `role`, which is computed from the same steward the
 * server enforces, so an affordance can never disagree with the server.
 *
 * Picked from {@link CreateComparisonRequest} rather than re-declared, so the
 * two can never disagree about what a name or a target is. `scope`,
 * `audienceId`, `trackerId` and `inviteAs` are all excluded on purpose: moving
 * a comparison to a
 * different audience is a different comparison, changing whose tracker is
 * bound is {@link BindComparisonTrackerRequest}'s job on the caller's own row,
 * and what somebody joined AS is settled by their own invitation and their own
 * accept — never edited on their behalf from here.
 *
 * **Absent leaves the stored value alone; `null` CLEARS it.** Nullable for the
 * reason every clearable field in this file is (see
 * {@link UpdateProjectRequest}): the update is a merge, so an omitted key keeps
 * what is stored and there would otherwise be no way back.
 *
 * `target` matters most here. A group that decides to stop measuring itself
 * against a number is making the healthiest move available to it, and a shared
 * goal that can be set but never removed turns a thing they chose into a thing
 * they are stuck with. `target: null` clears it; `target: 0` is a goal of zero,
 * which is a different statement and not the eraser.
 *
 * **What clearing it actually removes is the DEFAULT, and a steward's form must
 * not promise more.** Since a member's own tracker target wins for that member
 * (see {@link TrackerComparison.target}), clearing the shared one only affects
 * people who had none of their own: they lose their criterion and their row
 * goes back to a bare number. Everybody with a personal target keeps their "8
 * of 12", and in a group where every contributor has one, clearing this changes
 * nothing anybody can see — the chart stays in fraction mode and the 1.0 line
 * does not move. "Stop measuring ourselves against a number" is no longer in
 * the steward's power to do on anybody's behalf, which is the right way round:
 * a goal somebody set for themselves is not a thing another member gets to
 * delete.
 */
export const UpdateComparisonRequest = CreateComparisonRequest.pick({
  name: true,
  unit: true,
  emoji: true,
  target: true,
})
  .partial()
  .extend({
    // Nullability layered onto the SAME field schemas, so the length and sign
    // limits can never drift from the create form's.
    unit: CreateComparisonRequest.shape.unit.nullable(),
    emoji: CreateComparisonRequest.shape.emoji.nullable(),
    target: CreateComparisonRequest.shape.target.nullable(),
  });
export type UpdateComparisonRequest = z.infer<typeof UpdateComparisonRequest>;

/**
 * Bind one of your own trackers to a comparison — and, if you were only
 * watching, become a PARTICIPANT in the same act.
 *
 * This was once one shape for two moments, accepting and rebinding. Accepting
 * has its own now ({@link AcceptComparisonRequest}), because a watcher accepts
 * with no tracker at all and a required `trackerId` cannot say that. What is
 * left here is the single act it always described: "this tracker of mine is the
 * one that counts here."
 *
 * **What that act shares GREW, and a form built from the old sentence
 * understates it.** Binding once sent only the tracker's daily numbers. It now
 * also sends its UNIT and its TARGET, resolved into this member's completion
 * criterion ({@link memberCriterion}) and delivered to everybody in the
 * comparison as {@link ComparisonMemberSeries.unit} and `.goal` — so the
 * audience reads "8 of 12 cups", not a bare 8. That widening is deliberate and
 * argued on {@link ComparisonMemberSeries.unit}: a number already being shared
 * is worse without its unit than with it. But it is a widening, and a person
 * choosing a tracker should be able to see it in the form rather than discover
 * it in the chart. The tracker's NAME and its id still never leave the account.
 *
 * The same is true of {@link AcceptComparisonRequest} and of
 * {@link CreateComparisonRequest.trackerId} — every door into contributing is
 * the same door.
 *
 * **And it does not stop at this form.** The bound tracker's `unit` and
 * `target` are editable from the ordinary tracker form, which has no comparison
 * context in it at all, so changing a goal there changes what a group sees. See
 * {@link Tracker.target}.
 *
 * `trackerId` stays REQUIRED, and that is the shape doing real work. There is
 * deliberately no way to spell "unbind": a participant may not quietly stop
 * contributing while carrying on watching — see {@link ComparisonMemberKind}
 * for why that direction is closed — and the exit for someone who is done is to
 * leave. Binding is also the whole of the upgrade path, so a watcher who calls
 * this is a participant from that moment, with no separate promotion step and
 * no state in which a bound tracker and a watching kind are both true.
 */
export const BindComparisonTrackerRequest = z.object({
  trackerId: z.string(),
});
export type BindComparisonTrackerRequest = z.infer<
  typeof BindComparisonTrackerRequest
>;

/**
 * Accept an invitation to a comparison.
 *
 * `trackerId` is optional because the two kinds of member accept differently,
 * and this is the one place in this block where its absence MEANS something:
 *
 *  - **present** — you are joining as a participant, and this is the tracker of
 *    yours that counts. Somebody invited to WATCH who sends one is joining as a
 *    participant instead; that is the upgrade, and it is theirs to make.
 *  - **absent** — you are joining as a watcher: you will see the participants'
 *    days and contribute none of your own.
 *
 * **Sending one shares that tracker's UNIT and TARGET, not only its daily
 * numbers** — {@link BindComparisonTrackerRequest} argues the widening in full,
 * and this is the moment somebody first agrees to it. An accept form that
 * describes the old, narrower share is describing a consent nobody actually
 * gave.
 *
 * **Which of the two a form should offer is on the viewer's OWN member row:
 * `kind` (see {@link ComparisonMember}), which a PENDING row already carries —
 * the invitation records what was offered before it is answered.** Read it to
 * decide whether to put a tracker picker in front of somebody or a plain "start
 * watching", instead of guessing and building a form that can only be refused.
 *

 * **The pairing is checked by the SERVICE with a `BadRequestException`, not by
 * a `.refine()` here.** A refinement makes the derived `.omit()`/`.partial()`
 * shapes throw at module evaluation, which takes the API down at import time
 * and is invisible to `tsc` (see AI.md); this block's other conditional rule,
 * {@link CreateComparisonRequest}'s `audienceId`, is written down for exactly
 * the same reason. The rule: somebody invited as a PARTICIPANT must send a
 * `trackerId` and is refused without one. Nobody is turned into a watcher by
 * omitting a field — the arrangement the inviter offered does not change
 * because a body was empty.
 */
export const AcceptComparisonRequest = z.object({
  trackerId: z.string().optional(),
});
export type AcceptComparisonRequest = z.infer<typeof AcceptComparisonRequest>;

/** Invite more people. Ids, not emails: a comparison is only ever offered to
 *  someone the inviter already shares a friendship or a circle with, so there
 *  is nobody to reach who does not already have an account. */
export const InviteToComparisonRequest = z.object({
  userIds: z.array(z.string()).min(1).max(50),
  /** What everybody named here joins as — the same field, the same meaning and
   *  the same absent case as {@link CreateComparisonRequest.inviteAs}. One kind
   *  per call; invite twice to add some of each. */
  inviteAs: ComparisonMemberKind.optional(),
});
export type InviteToComparisonRequest = z.infer<
  typeof InviteToComparisonRequest
>;

/**
 * One PARTICIPANT's numbers over the requested window.
 *
 * Only accepted PARTICIPANTS appear here, and only those the REQUESTING VIEWER
 * may see. A WATCHER never does, and has no entry of any kind: they bound
 * nothing, so they have no days, and they contribute nothing to this array, to
 * {@link ComparisonBand}, or to any statistic drawn from either. They are in
 * the comparison's `members` and nowhere in its numbers — see
 * {@link ComparisonMemberKind}. A pending invitee has consented to nothing yet;
 * a participant who accepted but has not bound a tracker has no series to send;
 * and a member whose consent has lapsed, or who is on either side of a block
 * with the viewer, is absent entirely — which is the point of the block, not a
 * gap to explain away.
 *
 * Among the participants that survive that filter, one who has bound a tracker
 * but logged NOTHING in the window still appears, with empty `counts`,
 * `typical: 0` and `total: 0` — they are part of the comparison, and leaving
 * them out would read as having left it. What they are never part of is a
 * verdict: absence is not a low score (see `aboveAxis`).
 *
 * **A single entry is a complete answer, not a half-loaded one.** One
 * participant and any number of watchers is a first-class arrangement — the
 * person logging, with people keeping them honest — so nothing may treat a
 * one-line chart as an error, an empty state, or a comparison waiting to
 * become real.
 *
 * So this array is PER-VIEWER, exactly as {@link ComparisonBand} is. Two people
 * looking at the same comparison over the same window can honestly receive
 * different participant sets, and neither is stale.
 *
 * **Each entry carries its OWN completion criterion — `unit` and `goal`.** The
 * comparison's shared pair is a default, not an imposition: one person counts
 * cups against twelve while another counts litres against eight, and a row that
 * printed both against one shared label would be stating something false about
 * one of them. {@link memberCriterion} resolves each member's pair server-side
 * from their own bound tracker, so no client re-derives it differently.
 */
export const ComparisonMemberSeries = z.object({
  userId: z.string(),
  /**
   * Local `YYYY-MM-DD` → that day's value, mirroring {@link TrackerData}.
   *
   * An ABSENT day is an UN-LOGGED day, never a measured zero. Nothing may
   * back-fill the gaps with zeros: that turns "I did not record this" into "I
   * did none of this", which is both false and unkind, and it drags every
   * centre in {@link ComparisonBand} toward the floor.
   */
  counts: z.record(z.string(), z.number()),
  /** The MEDIAN of this member's POSITIVE days in the window — their ordinary
   *  day, not their average day. `median` from ./robust-stats.ts computes it,
   *  over the positive days ONLY; 0 when they logged nothing, which means
   *  "nothing to say" rather than "a typical day of zero". */
  typical: z.number(),
  /** Sum over the window. Absent days contribute nothing, which is the same
   *  arithmetic either way and stated here so nobody re-derives it. */
  total: z.number(),
  /**
   * Whether this member's `typical` sits ABOVE {@link ComparisonBand.axisMax},
   * so their summary must be drawn CLAMPED at the ceiling with a marker rather
   * than to scale — the same treatment {@link ComparisonOutlierPoint} gets.
   *
   * A drawing instruction, and deliberately not a verdict about a person.
   * `outlierFlags` is symmetric and correctly so, but the low tail is NOT
   * surfaced here: there is nothing to clamp at the bottom of a chart, so the
   * only thing a renderer could do with a low flag is characterise somebody,
   * and the only characterisation that fits is "behind". Pendi shows progress
   * with warmth rather than scorekeeping, and it does not nag or shame — so a
   * member logging less than everyone else gets a shorter bar, which is the
   * whole of what the data says, and no badge.
   *
   * FALSE by construction for a member who logged nothing: `typical` is 0 and 0
   * is never above the axis. Absence is absence.
   *
   * In FRACTION mode the comparison is against the same `axisMax` in the band's
   * own units, and the authoritative computation is `typical / goal` — this
   * member's own summary divided by their own criterion. No second statistic is
   * needed, and none should be taken: re-deriving a median over normalised
   * values answers the same question a second way and can disagree in the last
   * bit. See `fractionBand` in ./robust-stats.ts.
   */
  aboveAxis: z.boolean(),
  /**
   * The unit THIS member's numbers speak — their own bound tracker's, falling
   * back to the comparison's shared one. Resolved by {@link memberCriterion};
   * ABSENT when neither names one, and the numbers are then simply numbers.
   *
   * Per member rather than per comparison because they genuinely differ, and
   * nothing anywhere converts between them: a criterion is a PAIR, and three is
   * only three in litres.
   *
   * **This is a member's own tracker's unit crossing to the comparison's
   * audience, and the widening is deliberate.** It is the key that makes numbers
   * ALREADY being shared legible — an audience receiving "3" every day and
   * unable to be told it is litres has been handed something worse than the
   * unit, not something smaller. What still never leaves its owner's account is
   * the tracker's NAME, and its id (see {@link ComparisonMember.trackerId}):
   * what crosses is what the numbers MEAN, never which private record produced
   * them.
   *
   * OPTIONAL, never defaulted — a payload written before criteria were resolved
   * per member carries no unit, and "the shared one" is a guess a reader must
   * not make on the server's behalf.
   */
  unit: z.string().max(24).optional(),
  /**
   * This member's resolved daily criterion — the denominator behind a row that
   * reads "8 of 12", stated in `unit` above. {@link memberCriterion} decides it:
   * their own `Tracker.target` when they set one, otherwise the shared
   * {@link TrackerComparison.target}, and that fallback only where the units
   * agree.
   *
   * **Named `goal`, not `target`, on purpose.** The stored fields on both sides
   * are targets; this is the ANSWER those two produced for this one member, and
   * a third `target` in the same payload would read as a fourth place somebody
   * could set one.
   *
   * ABSENT means there is nothing here to be a fraction OF, and that includes an
   * explicit goal of ZERO: `target: 0` is a real thing to have set — an
   * abstinence or reduction goal — but it cannot be a denominator, which is the
   * stance `todayReference` in app-core already takes on the shared one.
   *
   * **A drawing input, never a verdict, and never printed as a percentage.** The
   * fraction lives in the geometry — how tall a bar is, where a line sits — and
   * every number a person reads stays raw and in its owner's own unit. See
   * {@link ComparisonAxis}, which is where that refusal is argued.
   */
  goal: z.number().positive().optional(),
});
export type ComparisonMemberSeries = z.infer<typeof ComparisonMemberSeries>;

/**
 * Whether two unit labels name the same thing — asked only to decide whether
 * one side's NUMBER may be used as the other side's denominator.
 *
 * Case-insensitive and trimmed, because "Cups", "cups" and " cups " are one
 * unit typed three ways and stranding somebody over a capital letter would be a
 * refusal with nothing behind it. Only exact-after-normalisation counts as the
 * same: nothing here knows that "l" is "litres" or that a cup is 240ml, and
 * guessing at either would be worse than admitting it does not know.
 *
 * **ABSENT on either side is COMPATIBLE, and a blank label is absent** — it
 * names nothing. Somebody who never named a unit has not contradicted the
 * group's; they have simply not said. The refusal this exists for is much
 * narrower than "not identical": it is a tracker that explicitly names a
 * DIFFERENT unit from the comparison's.
 */
export function sameUnit(
  a: string | undefined,
  b: string | undefined,
): boolean {
  const x = namedUnit(a);
  const y = namedUnit(b);
  if (x === undefined || y === undefined) return true;
  return x.trim().toLowerCase() === y.trim().toLowerCase();
}

/** A unit label that actually names something, or nothing at all. Whitespace
 *  names nothing, and every reader of a unit in this block agrees about that —
 *  {@link sameUnit} would otherwise call a blank compatible while
 *  {@link memberCriterion} handed it out as a label. Never normalises the value
 *  it keeps: the label belongs to whoever typed it, and only the COMPARISON is
 *  case-insensitive. */
function namedUnit(u: string | undefined): string | undefined {
  return u !== undefined && u.trim().length > 0 ? u : undefined;
}

/**
 * One member's completion criterion: the unit their numbers speak, and the
 * daily goal those numbers are a fraction of. The single answer that fills both
 * {@link ComparisonMemberSeries.unit} and `.goal`, resolved server-side so that
 * no two clients derive it differently.
 *
 * **Unit and goal travel together, always, and that pairing is the whole shape
 * of the thing.** A number is only meaningful in the unit it was stated in: 12
 * is not a goal, 12 cups is. Returning the two as one value is what makes it
 * unrepresentable to pair one person's litres with another person's twelve.
 *
 * Four rules, in order:
 *
 *  1. **The unit is the member's own, falling back to the shared one.** Absent
 *     when neither names one. A blank label counts as absent here exactly as it
 *     does in {@link sameUnit} — otherwise a tracker with an empty unit would
 *     take the shared target while displaying no unit at all.
 *  2. **A member who set a target on their own tracker is measured against it**,
 *     and the shared default is not consulted at all. A target of ZERO resolves
 *     to NO goal: an abstinence goal is a real thing to have set and cannot be a
 *     denominator.
 *  3. **Otherwise the shared default applies, IF the units are compatible.** A
 *     tracker that explicitly names a different unit gets no fallback, because
 *     "3 of 12 litres" built from a 12 that meant cups is a lie told in the
 *     product's own voice.
 *  4. **A DELETED tracker (`null`) is a member with nothing of their own**, and
 *     falls through rules 1–3 with vacuous compatibility: they get the shared
 *     default, which is exactly what every member got before criteria were
 *     resolved per person.
 *
 * Pure, total, and it never throws: every branch has a defined answer, and an
 * absent goal is a first-class one rather than a failure. A member with no goal
 * is not left out of the drawing for it — the whole chart drops back to value
 * mode instead (see {@link ComparisonAxis}).
 */
export function memberCriterion(
  tracker: { unit?: string; target?: number } | null,
  comparison: { unit?: string; target?: number },
): { unit?: string; goal?: number } {
  const own = namedUnit(tracker?.unit);
  const shared = namedUnit(comparison.unit);
  const unit = own ?? shared;

  // Rule 2 — a target of their own decides alone, zero included. `> 0` is also
  // what rules out a NaN that reached a stored row somehow.
  const ownTarget = tracker?.target;
  if (ownTarget !== undefined) {
    return Number.isFinite(ownTarget) && ownTarget > 0
      ? { unit, goal: ownTarget }
      : { unit };
  }

  // Rule 3 — the shared default, only where it can honestly be applied.
  const sharedTarget = comparison.target;
  if (
    sharedTarget !== undefined &&
    Number.isFinite(sharedTarget) &&
    sharedTarget > 0 &&
    sameUnit(own, shared)
  ) {
    return { unit, goal: sharedTarget };
  }
  return { unit };
}

/**
 * What a comparison's numbers are being MEASURED IN — the one axis question,
 * keyed by an enum so a third reading is a value rather than a second flag.
 *
 *  - **value** — the raw metric, everybody on one axis. Honest only when
 *    everybody is counting the same thing, which is the case the comparison's
 *    own `unit` and `target` were written for.
 *  - **fraction** — each contributor's days divided by their OWN daily goal, so
 *    1.0 is a finished day whatever it is measured in, and eight of twelve cups
 *    sits at exactly the height three of eight litres does.
 *
 * **Fraction mode is all-or-nothing, and value mode is the fallback.** It
 * applies only when the drawn set is non-empty AND every drawable member has a
 * resolved goal ({@link memberCriterion}). Somebody who has set none is not
 * dropped from the picture so that the others can have a tidier axis — the
 * whole chart falls back to values instead, and nobody is exiled for not
 * having a goal.
 *
 * **Whichever is in force, a PERCENTAGE IS NEVER PRINTED — not in a row, a
 * tooltip, an axis rail, a band label, a marker or a text alternative.** The
 * fraction is geometry and only geometry: how tall a bar is, where a line sits.
 * Every number a person reads stays raw and in its owner's own unit. This is the
 * load-bearing refusal of the whole shape — mixed units are exactly what makes
 * ranking impossible, and a printed "120%" is precisely what would put "Sam's at
 * 120%, you're at 40%" back on the screen. Pendi shows progress with warmth
 * rather than scorekeeping; a percentage is the scoreboard sneaking in through
 * the axis.
 */
export const ComparisonAxis = z.enum(["value", "fraction"]);
export type ComparisonAxis = z.infer<typeof ComparisonAxis>;

/**
 * The shape of the chart itself, computed by `robustBand` in ./robust-stats.ts
 * over the per-(participant, day) CLOUD of positive values — every logged day
 * in the window belonging to the PARTICIPANTS in
 * {@link ComparisonMemberSeries}, in one flat sample. Stated because it is not
 * the only readable choice: banding the participants' typicals instead draws a
 * materially different chart, and three surfaces guessing separately would draw
 * three of them.
 *
 * **Watchers contribute nothing to it, because they have no days.** Adding one
 * to a comparison cannot move the centre, the band edges or `axisMax`: the
 * chart's shape is a function of who LOGS, never of who is looking at it.
 *
 * **The cloud is exactly the series the viewer receives, so THE BAND IS
 * PER-VIEWER.** Participants hidden from the requesting viewer contribute
 * nothing to it — a block has to stop the numbers, and letting a blocked
 * person's days scale the axis would leak them through the axis. Two people can
 * therefore see different centres, different band edges and a different
 * `axisMax` for the same comparison and window, and both are correct. Nothing
 * may cache a band per (comparison, window) as though it were canonical, or
 * hand one viewer's band to another; a cache key that omits the viewer is a
 * leak.
 *
 * Days with no log are ABSENT from that cloud (and a stored 0 means un-logged,
 * so it is filtered out too — `robust-stats.ts` cannot tell absence from zero
 * and will happily flag a zero as unusual).
 *
 * The whole point is that ONE enormous value does not get to rescale everyone
 * else's ordinary one into the floor of the chart: the axis is fitted to the
 * data most people logged, and anything past it is drawn clamped with a marker
 * rather than by stretching the axis to meet it.
 *
 * **`axis` says what every number below is measured in, and in FRACTION mode
 * the cloud was normalised first**: each contributor's days divided by their
 * OWN goal ({@link memberCriterion}), so `center`, `low`, `high` and `axisMax`
 * are all multiples of a finished day and `axisMax` never falls below
 * `GOAL_HEADROOM_SCALE`. `fractionBand` in ./robust-stats.ts computes that one.
 *
 * **In FRACTION mode the shaded band and the centre line are NOT DRAWN.** This
 * is the one thing about this shape that a renderer cannot infer, so it is
 * settled here. In raw space the band says "what most people log" — an amount,
 * with no virtue attached to being inside it. Normalised, the same shading says
 * "how far through their own day most people get", which is a follow-through
 * distribution, and "my days land below the band" is exactly the
 * characterisation the no-low-side-flag rule (see
 * {@link ComparisonMemberSeries.aboveAxis}) exists to prevent. The 1.0 goal
 * line does the band's reference job there. The band is still COMPUTED, because
 * the trimming is what stops one wild day setting `axisMax` — computed, and not
 * rendered.
 *
 * **AND NOTHING IS PAID OUT FOR REACHING THAT LINE.** Crossing 1.0 changes no
 * colour, adds no marker, sets no completed state, and unlocks no check, tick
 * or flourish — a reached goal is drawn exactly as an approached one, and the
 * line is a reference the eye uses, never a threshold the interface rewards.
 *
 * This is what makes a shared axis of goal-fractions safe at all, and the
 * argument is worth having in front of you before somebody adds the tick.
 * Fractions equalise people whose goals are wildly different sizes: somebody
 * whose goal is two glasses draws a bar as tall for two glasses as somebody
 * whose eight-glass day draws for eight. (As tall, never FULL — at their goal
 * a bar reaches the 1.0 line, which is 80% of the axis or lower, and the
 * headroom above it is the whole of `GOAL_HEADROOM_SCALE`.) That is only
 * harmless because
 * the height buys nothing and every printed number stays raw and in its owner's
 * own unit ({@link ComparisonAxis}) — "2 cups" next to "8 cups" is legible, and
 * a reader can see for themselves what each person's day was. Pay something out
 * at the line and the small goal becomes the winning move: the group is now
 * ranked by who set the most reachable target, which is both a leaderboard and
 * an incentive to aim lower.
 *
 * A finished/unfinished visual state is the same thing wearing a friendlier
 * face. It is a per-person verdict rendered to everybody else in the
 * comparison, and it is precisely what `aboveAxis` refuses to be. DESIGN.md
 * sanctions "a gentle check on completion" elsewhere in the product, and that
 * is right where a person is looking at their OWN day alone — it does not carry
 * into a surface where other people are reading it.
 */
export const ComparisonBand = z.object({
  /** The median the chart centres on — the whole sample's, so it is the same
   *  reference the outlier verdicts were judged against. Not drawn in fraction
   *  mode; see the note above. */
  center: z.number(),
  /** Smallest ordinary value — the bottom of "what most people log". */
  low: z.number(),
  /** Largest ordinary value — the top of it. Both are real observations, not a
   *  computed interval around the centre. */
  high: z.number(),
  /** Suggested y-axis top: covers every NON-outlier value plus a little
   *  headroom, and is never 0. In VALUE mode it never falls below the shared
   *  `target`; in FRACTION mode there is no shared target to clear and it never
   *  falls below `GOAL_HEADROOM_SCALE` instead, so the 1.0 goal line sits at
   *  80% of the height for a group logging at or under their goals and LOWER
   *  as they routinely overshoot (45% at 2×, 30% at 3×). That descent is
   *  intended — see `GOAL_HEADROOM_SCALE` in ./robust-stats.ts, which has the
   *  function and the argument. Read `1/axisMax`; never assume 80%. */
  axisMax: z.number(),
  /** At least one value sits ABOVE `axisMax` and must be drawn clamped with a
   *  marker. An unusually LOW value does not set this — it is inside the axis
   *  already and needs no special drawing. */
  hasOutliers: z.boolean(),
  /**
   * What the four numbers above are measured in — see {@link ComparisonAxis}.
   *
   * **It rides on the BAND because it disambiguates the band's own numbers.**
   * `axisMax: 1.25` is a quarter past everybody's own goal in one reading and
   * one and a quarter glasses of water in the other, and the band is already
   * what travels into the chart.
   *
   * DEFAULTED to `value`, so every payload written before fraction mode existed
   * parses to exactly what it always meant and no reader is left with an absent
   * case to interpret. On the wire it is optional; off the parse it is not.
   */
  axis: ComparisonAxis.default("value"),
});
export type ComparisonBand = z.infer<typeof ComparisonBand>;

/**
 * A single day's value sitting ABOVE `band.axisMax` — enough to draw it and say
 * whose day it is, without the renderer re-deriving anything. High side only,
 * for the same reason `aboveAxis` is: a low day has nothing to clamp.
 *
 * **ONE MARKER PER POINT IS THE WRONG READING, and it is the reading this array
 * invites.** Where a member's {@link ComparisonMemberSeries.aboveAxis} is true,
 * their points are not a scatter of separate exceptions — they are THAT
 * MEMBER'S OFF-SCALE SERIES, and must be drawn once, as one series, labelled
 * with their real number. Draw them individually and the person the feature was
 * built to show separately gets about thirty "beyond the chart" badges a month,
 * which is scorekeeping about one member dressed up as chart furniture. Someone
 * who logs twenty glasses a day among people logging twelve is not having
 * thirty exceptional days; they are having their ordinary days, higher up.
 *
 * Points belonging to a member whose `aboveAxis` is FALSE are the other case,
 * and there the per-day marker is right: a genuinely unusual day for someone
 * whose typical day fits on the axis.
 */
export const ComparisonOutlierPoint = z.object({
  userId: z.string(),
  day: z.iso.date(),
  /**
   * The RAW value logged that day, in this member's own
   * {@link ComparisonMemberSeries.unit} — never a fraction, in either mode.
   *
   * **So the verdict and the label live in different spaces, deliberately.**
   * Whether this point cleared `band.axisMax` was decided in the band's own
   * units, which is fraction space when {@link ComparisonBand.axis} says so —
   * the renderer positions it by dividing by that member's own `goal`. What a
   * person READS is this number: the amount they actually logged, never a
   * percentage (see {@link ComparisonAxis}).
   */
  value: z.number(),
});
export type ComparisonOutlierPoint = z.infer<typeof ComparisonOutlierPoint>;

/**
 * Everything one chart needs in one response: who is in it, what they logged,
 * and how to scale it. `from`/`to` are inclusive local days, echoed back so a
 * late response can be matched to the window that asked for it.
 *
 * **`comparison.members` and `series` can differ in LENGTH and in ORDER, so
 * join them on `userId` and never by index.** The first is everybody in the
 * comparison, watchers included; the second is the participants alone, because
 * a watcher has no days (see {@link ComparisonMemberKind}). Expect members with
 * no series at all.
 *
 * Equal length proves nothing, and that is the trap worth spelling out. The two
 * arrays are sorted by `joinedAt` with DIFFERENT tiebreakers — members by
 * display NAME, series by USER ID — and the series is additionally capped at
 * fifty while the member list is not. So two people who joined in the same
 * instant can sit in opposite orders in arrays of identical length, and an
 * index zip then prints one person's name over another person's numbers. That
 * is the harm this paragraph exists to prevent, and it long predates watchers:
 * it is reachable in any comparison at all.
 *
 * `outlierPoints` is grouped BY MEMBER before it is drawn, never iterated flat:
 * a member with `aboveAxis` renders as a single off-scale series carrying their
 * real number, and only the remaining points — days that stand out for someone
 * whose typical day fits on the axis — become individual markers. See
 * {@link ComparisonOutlierPoint}; drawing the array flat is the one mistake
 * this payload makes easy and should not.
 */
export const ComparisonSeriesResponse = z.object({
  comparison: TrackerComparison,
  from: z.iso.date(),
  to: z.iso.date(),
  series: z.array(ComparisonMemberSeries),
  band: ComparisonBand,
  outlierPoints: z.array(ComparisonOutlierPoint),
});
export type ComparisonSeriesResponse = z.infer<typeof ComparisonSeriesResponse>;
