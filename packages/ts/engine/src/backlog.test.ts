import { describe, expect, it } from "vitest";
import type { MediaReleaseStatus } from "@pendi/types";
import { resolveWatchedPatch, seriesCanAutoComplete } from "./backlog.js";

const NOW = "2026-07-16T12:00:00.000Z";
const STAMP = "2026-07-01T00:00:00.000Z";

const row = (over: {
  watchedEpisodes?: number[];
  completedAt?: string;
  episodes?: number;
  releaseStatus?: MediaReleaseStatus;
}) => ({
  watchedEpisodes: over.watchedEpisodes ?? [],
  completedAt: over.completedAt,
  meta:
    over.episodes || over.releaseStatus
      ? { episodes: over.episodes, releaseStatus: over.releaseStatus }
      : undefined,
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

  it("full coverage of a still-airing series is caught up, never completed", () => {
    for (const releaseStatus of ["ongoing", "upcoming"] as const) {
      const out = resolveWatchedPatch(
        row({ episodes: 12, releaseStatus }),
        { watchedEpisodes: Array.from({ length: 12 }, (_, i) => i + 1) },
        NOW,
      );
      expect(out.completedAt).toBeNull();
    }
  });

  it("auto-completes at full coverage once the run is finished or cancelled", () => {
    for (const releaseStatus of ["finished", "cancelled"] as const) {
      const out = resolveWatchedPatch(
        row({ episodes: 3, releaseStatus }),
        { watchedEpisodes: [1, 2, 3] },
        NOW,
      );
      expect(out.completedAt).toBe(NOW);
    }
  });

  it("explicit completed:true still wins for a still-airing series", () => {
    const out = resolveWatchedPatch(
      row({ episodes: 12, releaseStatus: "ongoing" }),
      { watchedEpisodes: [1, 2], completed: true },
      NOW,
    );
    expect(out.completedAt).toBe(NOW);
  });

  it("forward marks never reopen a title completed mid-run", () => {
    // Dropped at 5/12, explicitly completed, then episode 6 gets marked: the
    // set GREW, so the completion stands (with or without a run status).
    for (const releaseStatus of [undefined, "ongoing" as const]) {
      const out = resolveWatchedPatch(
        row({
          episodes: 12,
          releaseStatus,
          watchedEpisodes: [1, 2, 3, 4, 5],
          completedAt: STAMP,
        }),
        { watchedEpisodes: [1, 2, 3, 4, 5, 6] },
        NOW,
      );
      expect(out.completedAt).toBe(STAMP);
    }
  });

  it("keeps an explicit completion on an airing series at full coverage", () => {
    // Marking more episodes must not silently reopen a title the user chose
    // to call done while its run was still open.
    const out = resolveWatchedPatch(
      row({
        episodes: 12,
        releaseStatus: "ongoing",
        watchedEpisodes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
        completedAt: STAMP,
      }),
      { watchedEpisodes: Array.from({ length: 12 }, (_, i) => i + 1) },
      NOW,
    );
    expect(out.completedAt).toBe(STAMP);
  });
});

describe("seriesCanAutoComplete", () => {
  it("is true for settled runs and for rows with no status at all", () => {
    expect(seriesCanAutoComplete(undefined)).toBe(true);
    expect(seriesCanAutoComplete({ episodes: 12 })).toBe(true);
    expect(seriesCanAutoComplete({ releaseStatus: "finished" })).toBe(true);
    expect(seriesCanAutoComplete({ releaseStatus: "cancelled" })).toBe(true);
  });

  it("is false while the run is still open", () => {
    expect(seriesCanAutoComplete({ releaseStatus: "ongoing" })).toBe(false);
    expect(seriesCanAutoComplete({ releaseStatus: "upcoming" })).toBe(false);
  });
});
