/**
 * Media → pursuit mapping — the pure part of promoting tracked media into
 * pursuits and of the promote-candidate suggestions. Extracted from the
 * server's `PursuitsService` so the on-device local factory runs the SAME
 * derivation (kind/unit/total) and the SAME suggestion shaping; the server
 * keeps its repo reads + best-effort HLTB heal and delegates the pure work
 * here. No I/O, no clocks — data in, decisions out.
 */
import type {
  CreatePursuitRequest,
  GameDisposition,
  OnboardingProfile,
  Pursuit,
  PursuitSuggestion,
  TrackedMedia,
} from "@pendi/types";
import { seriesCanAutoComplete } from "./backlog.js";

/** Default minutes-per-unit when the media metadata doesn't say. */
export const EPISODE_FALLBACK_MIN = 24;
export const CHAPTER_MIN = 8;
export const PAGE_MIN = 2;

/** Kinds that publish over time — the only ones "still airing" can describe. */
export const SERIAL_KINDS = new Set<TrackedMedia["kind"]>([
  "anime",
  "tv",
  "manga",
  "webtoon",
  "fiction",
]);

/** Pursuit kind for a tracked media item. */
export function kindOf(m: TrackedMedia): Pursuit["kind"] {
  if (m.kind === "game") return "finish-game";
  if (
    m.kind === "book" ||
    m.kind === "manga" ||
    m.kind === "webtoon" ||
    m.kind === "fiction"
  )
    return "finish-book";
  return "finish-show";
}

/** Unit/total/minPerUnit derived from media metadata; watch progress credited.
 *  A serial still running keeps an OPEN total: the count on file is only what
 *  has been listed so far, not the ending — the finish line arrives when the
 *  run does (or the user sets a catch-up target on the card). */
export function derivedProgress(m: TrackedMedia): Pursuit["progress"] {
  const watched = m.watchedEpisodes.length;
  const settledCount = seriesCanAutoComplete(m.meta)
    ? (m.meta?.episodes ?? undefined)
    : undefined;
  if (m.kind === "game") {
    return {
      unit: "hours",
      current: 0,
      total: m.meta?.hltbMainHours ?? undefined,
      minPerUnit: 60,
    };
  }
  if (m.kind === "movie") {
    const hours =
      m.meta?.runtimeMin != null
        ? Math.round((m.meta.runtimeMin / 60) * 10) / 10
        : 2;
    return { unit: "hours", current: 0, total: hours, minPerUnit: 60 };
  }
  if (m.kind === "manga" || m.kind === "webtoon" || m.kind === "fiction") {
    return {
      unit: "chapters",
      current: watched,
      total: settledCount,
      minPerUnit: CHAPTER_MIN,
    };
  }
  if (m.kind === "book") {
    return { unit: "pages", current: 0, minPerUnit: PAGE_MIN };
  }
  return {
    unit: "episodes",
    current: watched,
    total: settledCount,
    minPerUnit: m.meta?.runtimeMin ?? EPISODE_FALLBACK_MIN,
  };
}

/**
 * Finite items always qualify. "Ongoing" is a serialized-media state — a show
 * or comic still publishing qualifies once the user is actually watching it
 * (open finish line that arrives whenever the show's does). A game is NEVER
 * ongoing: no HLTB hours just means no estimate yet.
 */
export function isFiniteMedia(m: TrackedMedia): boolean {
  return m.meta?.episodes != null || m.meta?.hltbMainHours != null;
}

/**
 * The media-derived fields of a pursuit created by promoting a tracked item —
 * kind/unit/total from its metadata, existing watch progress credited.
 * Watching/playing/reading tracked media is restorative play unless the user
 * says otherwise (the pro gamer edits the card). The caller merges in
 * request-scoped fields (`targetDate`, `linkedGoalLabel`) and creates it.
 */
export function pursuitInputFromMedia(
  media: TrackedMedia,
): Pick<
  CreatePursuitRequest,
  "title" | "kind" | "nature" | "progress" | "mediaId" | "imageUrl"
> {
  return {
    title: media.title,
    kind: kindOf(media),
    nature: ["personal", "leisure"],
    progress: derivedProgress(media),
    mediaId: media.id,
    imageUrl: media.imageUrl,
  };
}

/**
 * Promote candidates: finite, non-completed tracked items that aren't pursuits
 * yet — plus profile game amenities that look finishable. Fully deterministic;
 * the caller reports `aiAvailable` separately. `classify` is the game↔amenity
 * heuristic (the server and local factory both pass `classifyGameHeuristic`).
 */
export function buildSuggestions(
  tracked: TrackedMedia[],
  pursuits: Pursuit[],
  profile: OnboardingProfile | null,
  classify: (title: string) => { disposition: GameDisposition; tags: string[] },
): PursuitSuggestion[] {
  const taken = new Set(
    pursuits.map((p) => p.mediaId).filter((v): v is string => v != null),
  );
  const finite = isFiniteMedia;
  const suggestions: PursuitSuggestion[] = tracked
    .filter(
      (m) =>
        !m.completedAt &&
        !taken.has(m.id) &&
        (finite(m) ||
          m.kind === "game" ||
          (m.kind !== "movie" && m.watchedEpisodes.length > 0)),
    )
    // Real finish lines lead; open-ended journeys follow.
    .sort((a, b) => Number(finite(b)) - Number(finite(a)))
    .map((m) => ({
      title: m.title,
      kind: kindOf(m),
      mediaId: m.id,
      imageUrl: m.imageUrl,
      progress: derivedProgress(m),
      // An open run never promises "a real ending" — a still-airing show with
      // a listed count is a journey, not a finish line.
      blurb:
        SERIAL_KINDS.has(m.kind) && !seriesCanAutoComplete(m.meta)
          ? `Still airing and you're with it — keep the journey logged?`
          : !finite(m)
            ? m.kind === "game"
              ? `No playtime estimate yet — set your own finish line and pace it.`
              : SERIAL_KINDS.has(m.kind)
                ? `Still airing and you're with it — keep the journey logged?`
                : `You're already partway in — make finishing it official?`
            : m.watchedEpisodes.length > 0
              ? `You're already partway in — make finishing it official?`
              : `It has a real ending — track the journey there?`,
    }));

  // Game amenities that look finishable (mislabeled stories) get a gentle
  // cross-suggestion the other way.
  const pursuitTitles = new Set(
    pursuits.map((p) => p.title.toLowerCase().trim()),
  );
  for (const a of profile?.amenities ?? []) {
    if (a.category !== "game" || a.openEnded) continue;
    if (pursuitTitles.has(a.label.toLowerCase().trim())) continue;
    if (classify(a.label).disposition !== "either") continue;
    suggestions.push({
      title: a.label,
      kind: "finish-game",
      imageUrl: a.imageUrl,
      progress: { unit: "hours", current: 0, minPerUnit: 60 },
      blurb: `If ${a.label} has an ending you're working toward, Pendi can pace it with you.`,
    });
  }
  return suggestions.slice(0, 12);
}
