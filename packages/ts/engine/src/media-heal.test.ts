import { describe, expect, it, vi } from "vitest";
import type { TrackedMedia } from "@pendi/types";
import {
  healTrackedCounts,
  mediaMetaFromDetail,
  needsMediaCountHeal,
} from "./media-heal.js";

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

describe("needsMediaCountHeal", () => {
  it("wants an episode count for count-less shows, anime and manga", () => {
    expect(needsMediaCountHeal(media({ kind: "tv" }))).toBe(true);
    expect(needsMediaCountHeal(media({ kind: "anime" }))).toBe(true);
    expect(needsMediaCountHeal(media({ kind: "manga" }))).toBe(true);
    expect(needsMediaCountHeal(media({ meta: { episodes: 12 } }))).toBe(false);
  });

  it("wants a runtime for movies, never an episode count", () => {
    expect(needsMediaCountHeal(media({ kind: "movie" }))).toBe(true);
    expect(
      needsMediaCountHeal(media({ kind: "movie", meta: { runtimeMin: 120 } })),
    ).toBe(false);
  });

  it("never asks for kinds without a detail source", () => {
    for (const kind of ["game", "book", "webtoon", "fiction"] as const) {
      expect(needsMediaCountHeal(media({ kind }))).toBe(false);
    }
  });
});

describe("mediaMetaFromDetail", () => {
  it("adds only the counts the row is missing, keeping what it has", () => {
    const row = media({ meta: { hltbMainHours: 30 } });
    expect(mediaMetaFromDetail(row, { episodes: 12, runtimeMin: 24 })).toEqual({
      hltbMainHours: 30,
      episodes: 12,
      runtimeMin: 24,
    });
    // Row already knows its episode count — only runtime is new.
    const partial = media({ meta: { episodes: 12 } });
    expect(
      mediaMetaFromDetail(partial, { episodes: 24, runtimeMin: 24 }),
    ).toEqual({ episodes: 12, runtimeMin: 24 });
  });

  it("answers null when the detail brings nothing new (nothing to persist)", () => {
    const row = media({ meta: { episodes: 12, runtimeMin: 24 } });
    expect(
      mediaMetaFromDetail(row, { episodes: 24, runtimeMin: 30 }),
    ).toBeNull();
    // Ongoing show: the provider can't answer counts yet either.
    expect(mediaMetaFromDetail(media(), {})).toBeNull();
  });
});

describe("healTrackedCounts", () => {
  it("heals count-less rows via detail and persists the merged meta", async () => {
    const rows = [
      media({ id: "a", kind: "tv" }),
      media({
        id: "b",
        kind: "anime",
        provider: "anilist",
        meta: { episodes: 12 },
      }),
    ];
    const detail = vi.fn(async () => ({ episodes: 62, runtimeMin: 45 }));
    const persist = vi.fn(async () => undefined);

    const healed = await healTrackedCounts(rows, detail, persist);

    // Only the count-less row looked anything up.
    expect(detail).toHaveBeenCalledTimes(1);
    expect(detail).toHaveBeenCalledWith("tmdb", "x1", "tv");
    expect(persist).toHaveBeenCalledWith(rows[0], {
      episodes: 62,
      runtimeMin: 45,
    });
    expect(healed[0].meta).toEqual({ episodes: 62, runtimeMin: 45 });
    expect(healed[1]).toBe(rows[1]);
  });

  it("passes rows through when detail can't answer, and survives a failing lookup", async () => {
    const rows = [media({ id: "a" }), media({ id: "b" })];
    const detail = vi
      .fn()
      .mockResolvedValueOnce(null) // provider without a detail API
      .mockRejectedValueOnce(new Error("network")); // provider hiccup
    const persist = vi.fn(async () => undefined);

    const healed = await healTrackedCounts(rows, detail, persist);

    expect(persist).not.toHaveBeenCalled();
    expect(healed).toEqual(rows);
  });

  it("still returns the healed row when the persist write hiccups", async () => {
    const detail = vi.fn(async () => ({ episodes: 8 }));
    const persist = vi.fn(async () => {
      throw new Error("db");
    });

    const [healed] = await healTrackedCounts([media()], detail, persist);

    expect(healed.meta).toEqual({ episodes: 8 });
  });
});
