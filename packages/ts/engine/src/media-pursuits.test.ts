import { describe, it, expect } from "vitest";
import type {
  GameDisposition,
  OnboardingProfile,
  Pursuit,
  TrackedMedia,
} from "@pendi/types";
import {
  buildSuggestions,
  CHAPTER_MIN,
  derivedProgress,
  EPISODE_FALLBACK_MIN,
  isFiniteMedia,
  kindOf,
  PAGE_MIN,
  pursuitInputFromMedia,
  SERIAL_KINDS,
} from "./media-pursuits.js";

// ── Fixtures ────────────────────────────────────────────────────────────────

const media = (over: Partial<TrackedMedia> = {}): TrackedMedia => ({
  id: "m1",
  kind: "tv",
  provider: "tmdb",
  externalId: "x1",
  title: "Show",
  watchedEpisodes: [],
  addedAt: "2026-06-01T00:00:00Z",
  ...over,
});

const profile = (over: Partial<OnboardingProfile> = {}): OnboardingProfile => ({
  name: "Sam",
  age: 30,
  sex: "female",
  wake: "07:00",
  sleep: "23:00",
  amenities: [],
  commitments: [],
  goals: [],
  location: { label: "Bengaluru" },
  essentials: {},
  ...over,
});

// ── kindOf / SERIAL_KINDS ─────────────────────────────────────────────────────

describe("kindOf", () => {
  it("maps games to finish-game", () => {
    expect(kindOf(media({ kind: "game" }))).toBe("finish-game");
  });

  it("maps text media (book/manga/webtoon/fiction) to finish-book", () => {
    for (const kind of ["book", "manga", "webtoon", "fiction"] as const) {
      expect(kindOf(media({ kind }))).toBe("finish-book");
    }
  });

  it("maps screen media (tv/anime/movie) to finish-show", () => {
    for (const kind of ["tv", "anime", "movie"] as const) {
      expect(kindOf(media({ kind }))).toBe("finish-show");
    }
  });
});

describe("SERIAL_KINDS", () => {
  it("includes the episodic kinds and excludes the finite ones", () => {
    for (const kind of [
      "anime",
      "tv",
      "manga",
      "webtoon",
      "fiction",
    ] as const) {
      expect(SERIAL_KINDS.has(kind)).toBe(true);
    }
    for (const kind of ["game", "book", "movie"] as const) {
      expect(SERIAL_KINDS.has(kind)).toBe(false);
    }
  });
});

// ── derivedProgress ───────────────────────────────────────────────────────────

describe("derivedProgress", () => {
  it("credits watched episodes and total for a serial (tv)", () => {
    const p = derivedProgress(
      media({ kind: "tv", watchedEpisodes: [1, 2, 3], meta: { episodes: 12 } }),
    );
    expect(p).toEqual({
      unit: "episodes",
      current: 3,
      total: 12,
      minPerUnit: EPISODE_FALLBACK_MIN,
    });
  });

  it("uses the episode runtime as minPerUnit when present", () => {
    const p = derivedProgress(
      media({ kind: "tv", meta: { episodes: 10, runtimeMin: 45 } }),
    );
    expect(p.minPerUnit).toBe(45);
  });

  it("derives chapters for manga/webtoon/fiction", () => {
    const p = derivedProgress(
      media({
        kind: "manga",
        watchedEpisodes: [1, 2],
        meta: { episodes: 100 },
      }),
    );
    expect(p).toEqual({
      unit: "chapters",
      current: 2,
      total: 100,
      minPerUnit: CHAPTER_MIN,
    });
  });

  it("derives hours for a game from HLTB main hours", () => {
    const p = derivedProgress(
      media({ kind: "game", meta: { hltbMainHours: 30 } }),
    );
    expect(p).toEqual({ unit: "hours", current: 0, total: 30, minPerUnit: 60 });
  });

  it("derives hours for a movie from its runtime", () => {
    const p = derivedProgress(
      media({ kind: "movie", meta: { runtimeMin: 90 } }),
    );
    expect(p).toEqual({
      unit: "hours",
      current: 0,
      total: 1.5,
      minPerUnit: 60,
    });
  });

  it("defaults a movie without runtime to 2 hours", () => {
    const p = derivedProgress(media({ kind: "movie" }));
    expect(p.total).toBe(2);
  });

  it("derives pages for a book (no total, page cadence)", () => {
    const p = derivedProgress(media({ kind: "book" }));
    expect(p).toEqual({ unit: "pages", current: 0, minPerUnit: PAGE_MIN });
  });

  it("keeps the total OPEN for a serial whose run is still going", () => {
    // The listed count of a still-airing show is what's out so far, not the
    // ending: promoting it must not manufacture a finish line at the cour.
    const p = derivedProgress(
      media({
        kind: "anime",
        watchedEpisodes: [1, 2],
        meta: { episodes: 12, releaseStatus: "ongoing" },
      }),
    );
    expect(p.total).toBeUndefined();
    expect(p.current).toBe(2);
    const ch = derivedProgress(
      media({
        kind: "manga",
        meta: { episodes: 100, releaseStatus: "ongoing" },
      }),
    );
    expect(ch.total).toBeUndefined();
    // A finished run's count is a real finish line.
    const done = derivedProgress(
      media({
        kind: "anime",
        meta: { episodes: 12, releaseStatus: "finished" },
      }),
    );
    expect(done.total).toBe(12);
  });
});

// ── isFiniteMedia ─────────────────────────────────────────────────────────────

describe("isFiniteMedia", () => {
  it("is true with an episode count or HLTB hours", () => {
    expect(isFiniteMedia(media({ kind: "tv", meta: { episodes: 8 } }))).toBe(
      true,
    );
    expect(
      isFiniteMedia(media({ kind: "game", meta: { hltbMainHours: 12 } })),
    ).toBe(true);
  });

  it("is false without either metric", () => {
    expect(isFiniteMedia(media({ kind: "tv" }))).toBe(false);
    expect(isFiniteMedia(media({ kind: "game" }))).toBe(false);
    expect(isFiniteMedia(media({ kind: "book" }))).toBe(false);
  });
});

// ── pursuitInputFromMedia ─────────────────────────────────────────────────────

describe("pursuitInputFromMedia", () => {
  it("produces a CreatePursuitRequest shape crediting watch progress", () => {
    const m = media({
      id: "m9",
      kind: "tv",
      title: "The Expanse",
      imageUrl: "https://img/expanse.jpg",
      watchedEpisodes: [1, 2, 3, 4],
      meta: { episodes: 10 },
    });
    const input = pursuitInputFromMedia(m);
    expect(input).toEqual({
      title: "The Expanse",
      kind: "finish-show",
      nature: ["personal", "leisure"],
      mediaId: "m9",
      imageUrl: "https://img/expanse.jpg",
      progress: {
        unit: "episodes",
        current: 4,
        total: 10,
        minPerUnit: EPISODE_FALLBACK_MIN,
      },
    });
  });
});

// ── buildSuggestions ──────────────────────────────────────────────────────────

const classify = (
  title: string,
): {
  disposition: GameDisposition;
  tags: string[];
} => ({
  disposition: title === "Hollow Knight" ? "either" : "amenity",
  tags: [],
});

const ownedPursuit = (mediaId: string, title: string): Pursuit => ({
  id: `owned-${mediaId}`,
  title,
  kind: "finish-show",
  nature: ["personal", "leisure"],
  progress: { unit: "episodes", current: 0 },
  status: "active",
  log: [],
  createdAt: "2026-06-01T00:00:00Z",
  mediaId,
});

describe("buildSuggestions", () => {
  it("includes finite/game/partway items and excludes promoted, completed, and bare movies", async () => {
    const tracked = [
      media({ id: "t1", kind: "tv", meta: { episodes: 12 } }), // finite → in
      media({ id: "t2", kind: "game", meta: { hltbMainHours: 30 } }), // finite → in
      media({ id: "t3", kind: "game" }), // game, no estimate → in
      media({ id: "t4", kind: "movie" }), // non-finite movie → out
      media({ id: "t5", kind: "tv", watchedEpisodes: [1] }), // partway serial → in
      media({ id: "t6", kind: "tv", meta: { episodes: 6 } }), // already promoted → out
      media({
        id: "t7",
        kind: "tv",
        meta: { episodes: 9 },
        completedAt: "2026-06-20T00:00:00Z",
      }), // done → out
    ];
    const pursuits = [ownedPursuit("t6", "Owned Show")];

    const out = buildSuggestions(tracked, pursuits, profile(), classify);
    const ids = out.map((s) => s.mediaId);
    expect(ids).toEqual(expect.arrayContaining(["t1", "t2", "t3", "t5"]));
    expect(ids).not.toContain("t4");
    expect(ids).not.toContain("t6");
    expect(ids).not.toContain("t7");
  });

  it("orders finite finish lines ahead of open-ended journeys", () => {
    const tracked = [
      media({ id: "open", kind: "tv", watchedEpisodes: [1] }), // non-finite, partway
      media({ id: "finite", kind: "tv", meta: { episodes: 12 } }), // finite
    ];
    const out = buildSuggestions(tracked, [], profile(), classify);
    const finiteIdx = out.findIndex((s) => s.mediaId === "finite");
    const openIdx = out.findIndex((s) => s.mediaId === "open");
    expect(finiteIdx).toBeLessThan(openIdx);
  });

  it("adds game-amenity cross-suggestions only for finishable, unowned, 'either' titles", () => {
    const prof = profile({
      amenities: [
        { label: "Hollow Knight", category: "game", tags: [] }, // either + finishable → in
        { label: "Gran Turismo", category: "game", tags: [], openEnded: true }, // openEnded → out
        { label: "Chess", category: "game", tags: [] }, // classify=amenity → out
        { label: "Owned Game", category: "game", tags: [] }, // matches a pursuit title → out
        { label: "Guitar", category: "other", tags: [] }, // not a game → out
      ],
    });
    const pursuits = [ownedPursuit("mx", "Owned Game")];

    const out = buildSuggestions([], pursuits, prof, classify);
    const amenityHits = out.filter((s) => s.mediaId == null);
    expect(amenityHits.map((s) => s.title)).toEqual(["Hollow Knight"]);
    expect(amenityHits[0].kind).toBe("finish-game");
    expect(amenityHits[0].progress).toEqual({
      unit: "hours",
      current: 0,
      minPerUnit: 60,
    });
  });

  it("caps the list at 12", () => {
    const tracked = Array.from({ length: 15 }, (_, i) =>
      media({ id: `s${i}`, kind: "tv", meta: { episodes: 10 } }),
    );
    const out = buildSuggestions(tracked, [], profile(), classify);
    expect(out).toHaveLength(12);
  });

  it("never promises 'a real ending' for a counted show still airing", () => {
    const tracked = [
      media({
        id: "airing",
        kind: "anime",
        meta: { episodes: 12, releaseStatus: "ongoing" },
      }),
      media({
        id: "done-run",
        kind: "anime",
        meta: { episodes: 12, releaseStatus: "finished" },
      }),
    ];
    const out = buildSuggestions(tracked, [], profile(), classify);
    const airing = out.find((s) => s.mediaId === "airing");
    const settled = out.find((s) => s.mediaId === "done-run");
    expect(airing?.blurb).toContain("Still airing");
    expect(airing?.progress.total).toBeUndefined();
    expect(settled?.blurb).toContain("real ending");
    expect(settled?.progress.total).toBe(12);
  });
});
