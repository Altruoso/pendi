// Media the user tracks: releases and day cutoffs, and the provider search
// that finds them.

import { z } from "zod";
import { ClockTime } from "./core.js";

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
