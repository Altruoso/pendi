// Rhythms — the "pick it back up" tracker — and the disposition that
// classifies a game as one.

import { z } from "zod";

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
