import { describe, expect, it } from "vitest";
import { resolveWatchedPatch } from "./backlog.js";

const NOW = "2026-07-16T12:00:00.000Z";
const STAMP = "2026-07-01T00:00:00.000Z";

const row = (over: {
  watchedEpisodes?: number[];
  completedAt?: string;
  episodes?: number;
}) => ({
  watchedEpisodes: over.watchedEpisodes ?? [],
  completedAt: over.completedAt,
  meta: over.episodes ? { episodes: over.episodes } : undefined,
});

describe("resolveWatchedPatch — the watchlist's shared write rule", () => {
  it("dedupes and sorts the watched set", () => {
    const out = resolveWatchedPatch(
      row({ episodes: 12 }),
      { watchedEpisodes: [3, 1, 3, 2] },
      NOW,
    );
    expect(out.watchedEpisodes).toEqual([1, 2, 3]);
    expect(out.completedAt).toBeNull();
  });

  it("auto-completes when the known episode count is fully covered", () => {
    const out = resolveWatchedPatch(
      row({ episodes: 3 }),
      { watchedEpisodes: [1, 2, 3] },
      NOW,
    );
    expect(out.completedAt).toBe(NOW);
  });

  it("keeps an existing completion stamp instead of re-stamping", () => {
    const out = resolveWatchedPatch(
      row({ episodes: 3, completedAt: STAMP }),
      { watchedEpisodes: [1, 2, 3] },
      NOW,
    );
    expect(out.completedAt).toBe(STAMP);
  });

  it("explicit completed:true wins with partial coverage", () => {
    const out = resolveWatchedPatch(
      row({ episodes: 10 }),
      { watchedEpisodes: [1], completed: true },
      NOW,
    );
    expect(out.completedAt).toBe(NOW);
  });

  it("explicit completed:false clears even at full coverage", () => {
    const out = resolveWatchedPatch(
      row({ episodes: 2, completedAt: STAMP }),
      { watchedEpisodes: [1, 2], completed: false },
      NOW,
    );
    expect(out.completedAt).toBeNull();
  });

  it("un-watching after an auto-complete reopens the title", () => {
    const out = resolveWatchedPatch(
      row({ episodes: 3, watchedEpisodes: [1, 2, 3], completedAt: STAMP }),
      { watchedEpisodes: [1, 2] },
      NOW,
    );
    expect(out.completedAt).toBeNull();
  });

  it("without an episode count it never auto-completes or reopens", () => {
    expect(
      resolveWatchedPatch(row({}), { watchedEpisodes: [1, 2, 3] }, NOW)
        .completedAt,
    ).toBeNull();
    expect(
      resolveWatchedPatch(
        row({ completedAt: STAMP }),
        { watchedEpisodes: [] },
        NOW,
      ).completedAt,
    ).toBe(STAMP);
  });

  it("leaves the stored set untouched when the patch has no episodes", () => {
    const out = resolveWatchedPatch(
      row({ watchedEpisodes: [2, 1], completedAt: undefined }),
      { completed: true },
      NOW,
    );
    expect(out.watchedEpisodes).toEqual([1, 2]);
    expect(out.completedAt).toBe(NOW);
  });
});
