// Media the user tracks: releases and day cutoffs, and the provider search
// that finds them.

import { z } from "zod";
import { ClockTime } from "./core.js";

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

/** What the day does with a release that lands after wind-down. Absent on the
 *  profile behaves as `next_evening` and the day's notes invite the choice.
 *  docs/SCHEDULING.md. */
export const LateReleasePolicy = z.enum(["next_evening", "stay_up"]);
export type LateReleasePolicy = z.infer<typeof LateReleasePolicy>;

export const MediaPrefs = z.object({
  lateRelease: LateReleasePolicy.optional(),
});
export type MediaPrefs = z.infer<typeof MediaPrefs>;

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

/** One normalized media search hit, regardless of provider. */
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
  /** The user's custom cover: an image `media` library item they own, LINKED
   *  here — unlinking never deletes it. Overrides `imageUrl` at display without
   *  destroying it (the wire layer resolves the item's url INTO `imageUrl` at
   *  read, falling back to provider art when the item is gone). Set only via the
   *  dedicated cover endpoints, never through track/update requests. */
  coverItemId: z.string().optional(),
  url: z.string().optional(),
  /** Provider metadata captured at track time (episode counts, runtime…). */
  meta: MediaMeta.optional(),
  /** Episode/chapter numbers the user has marked watched/read. */
  watchedEpisodes: z.array(z.number().int()).default([]),
  /** Set when everything's watched (auto) or the user marks it done. */
  completedAt: z.iso.datetime().optional(),
  addedAt: z.iso.datetime(),
  /**
   * Whether the user is open to being FOUND on this title by friends who are
   * also watching it — the consent behind `MediaCompanionsResponse`
   * (media-comparisons.ts), and the only thing that makes any part of a private
   * playlist visible to anybody.
   *
   * **ABSENT AND `false` BOTH MEAN NO**, and absent is what every existing row
   * says — a privacy switch has to fail closed, so nothing back-fills this and
   * nothing may read a missing value as consent. `.optional()` rather than
   * `.default(false)` for the reason AI.md gives about new fields on existing
   * entities: a default would make it required on the inferred type and break
   * every construction site.
   *
   * Its whole scope is ONE disclosure, to one audience: an accepted friend who
   * has ALSO turned it on for the SAME title may learn that this title is on
   * this playlist. It publishes nothing about the rest of the library, nothing
   * about progress (that needs a comparison, which is separately accepted), and
   * nothing to anybody who is not already a friend.
   */
  openToCompany: z.boolean().optional(),
});
export type TrackedMedia = z.infer<typeof TrackedMedia>;

/** Patch a tracked item's progress. Omitted fields are untouched. */
export const UpdateTrackedRequest = z.object({
  watchedEpisodes: z.array(z.number().int().min(1)).optional(),
  completed: z.boolean().optional(),
  /** Adopt provider art onto a row that has none (the manual "Fetch cover"
   *  door). https-only at the write choke, and never touches a custom cover
   *  (`coverItemId`); an explicit alternative-art pick uses the cover endpoint. */
  imageUrl: z.string().optional(),
  /** The client's LOCAL day for the "episodes watched/day" ambient capture (the
   *  counter buckets locally). Supplied by the client layer; see `localDayISO`
   *  (trackers.ts). */
  captureDay: z.iso.date().optional(),
  /**
   * Turn being findable on this title by friends on or off — the MANUAL door for
   * `TrackedMedia.openToCompany`, and the only door there is (nothing infers it,
   * and no AI tool may own it).
   *
   * Omitted leaves the stored value alone, like every other field here; `false`
   * withdraws consent, and withdrawing must keep working forever, so this is a
   * plain boolean rather than a set-only flag. It has no bearing on comparisons
   * that already exist — those were separately accepted and are left by their
   * members, not by going quiet here.
   */
  openToCompany: z.boolean().optional(),
});
export type UpdateTrackedRequest = z.infer<typeof UpdateTrackedRequest>;

/** Point an item's cover somewhere (tracked media + pursuits share this).
 *  `provider` adopts one of the source's alternative images (https-only) into
 *  the provider-art slot, REPLACING the default art; `library` links an image
 *  library item the user owns into `coverItemId`, and DELETE on the same route
 *  unlinks it without touching the item. */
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
