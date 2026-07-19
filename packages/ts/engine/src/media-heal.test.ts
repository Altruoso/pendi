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
  });

  it("wants a run status for rows that predate it, then settles", () => {
    // Counted but status-less (legacy row) → one more heal fetches the status.
    expect(needsMediaCountHeal(media({ meta: { episodes: 12 } }))).toBe(true);
    expect(
      needsMediaCountHeal(
        media({ meta: { episodes: 12, releaseStatus: "finished" } }),
      ),
    ).toBe(false);
    expect(
      needsMediaCountHeal(
        media({ meta: { episodes: 12, releaseStatus: "ongoing" } }),
      ),
    ).toBe(false);
  });

  it("re-checks a caught-up row on an open run (it may have settled)", () => {
    const caughtUp = media({
      watchedEpisodes: [1, 2, 3],
      meta: { episodes: 3, releaseStatus: "ongoing" },
    });
    expect(needsMediaCountHeal(caughtUp)).toBe(true);
    // Behind on episodes, or already completed explicitly → nothing to ask.
    expect(
      needsMediaCountHeal(
        media({
          watchedEpisodes: [1],
          meta: { episodes: 3, releaseStatus: "ongoing" },
        }),
      ),
    ).toBe(false);
    expect(
      needsMediaCountHeal(
        media({
          watchedEpisodes: [1, 2, 3],
          completedAt: "2026-07-01T00:00:00Z",
          meta: { episodes: 3, releaseStatus: "ongoing" },
        }),
      ),
    ).toBe(false);
  });

  it("throttles status probes by the recorded check time (TTL)", () => {
    const NOW = "2026-07-16T12:00:00.000Z";
    const FRESH = "2026-07-16T06:00:00.000Z"; // 6h ago — inside the 12h TTL
    const STALE = "2026-07-15T00:00:00.000Z"; // 36h ago — well past it
    const caughtUp = (statusCheckedAt?: string) =>
      media({
        watchedEpisodes: [1, 2, 3],
        meta: { episodes: 3, releaseStatus: "ongoing", statusCheckedAt },
      });
    expect(needsMediaCountHeal(caughtUp(FRESH), NOW)).toBe(false);
    expect(needsMediaCountHeal(caughtUp(STALE), NOW)).toBe(true);
    expect(needsMediaCountHeal(caughtUp(undefined), NOW)).toBe(true);
    // The missing-status probe (legacy rows) throttles on the same stamp, so
    // a provider that can't answer isn't hammered on every read.
    const statusless = (statusCheckedAt?: string) =>
      media({ meta: { episodes: 12, statusCheckedAt } });
    expect(needsMediaCountHeal(statusless(FRESH), NOW)).toBe(false);
    expect(needsMediaCountHeal(statusless(STALE), NOW)).toBe(true);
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

  it("adopts a run status the row is missing", () => {
    const row = media({ meta: { episodes: 12, runtimeMin: 24 } });
    expect(
      mediaMetaFromDetail(row, {
        episodes: 12,
        runtimeMin: 24,
        releaseStatus: "ongoing",
      }),
    ).toEqual({ episodes: 12, runtimeMin: 24, releaseStatus: "ongoing" });
  });

  it("lets an open run settle, and follows its growing episode count", () => {
    // A "returning series" ended since we last looked: the status flips and
    // the full count replaces the mid-run one.
    const row = media({
      meta: { episodes: 12, releaseStatus: "ongoing" },
    });
    expect(
      mediaMetaFromDetail(row, { episodes: 22, releaseStatus: "finished" }),
    ).toEqual({ episodes: 22, releaseStatus: "finished" });
  });

  it("never moves a settled status or its count", () => {
    const row = media({
      meta: { episodes: 12, runtimeMin: 24, releaseStatus: "finished" },
    });
    expect(
      mediaMetaFromDetail(row, {
        episodes: 24,
        runtimeMin: 24,
        releaseStatus: "ongoing",
      }),
    ).toBeNull();
  });
});

describe("healTrackedCounts", () => {
  const NOW = "2026-07-16T12:00:00.000Z";

  it("heals count-less rows via detail and persists the merged meta", async () => {
    const rows = [
      media({ id: "a", kind: "tv" }),
      media({
        id: "b",
        kind: "anime",
        provider: "anilist",
        meta: { episodes: 12, releaseStatus: "finished" },
      }),
    ];
    const detail = vi.fn(async () => ({ episodes: 62, runtimeMin: 45 }));
    const persist = vi.fn(async () => undefined);

    const healed = await healTrackedCounts(rows, detail, persist, {
      nowIso: NOW,
    });

    // Only the count-less row looked anything up; the probe is recorded on
    // its meta so the next status check waits out the TTL.
    expect(detail).toHaveBeenCalledTimes(1);
    expect(detail).toHaveBeenCalledWith("tmdb", "x1", "tv");
    expect(persist).toHaveBeenCalledWith(rows[0], {
      episodes: 62,
      runtimeMin: 45,
      statusCheckedAt: NOW,
    });
    expect(healed[0].meta).toEqual({
      episodes: 62,
      runtimeMin: 45,
      statusCheckedAt: NOW,
    });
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

    const [healed] = await healTrackedCounts([media()], detail, persist, {
      nowIso: NOW,
    });

    expect(healed.meta).toEqual({ episodes: 8, statusCheckedAt: NOW });
  });

  it("records a probe that changed nothing, so re-checks stop firing", async () => {
    // Caught-up open run; the provider answers the SAME status and count.
    const row = media({
      watchedEpisodes: [1, 2, 3],
      meta: { episodes: 3, releaseStatus: "ongoing" },
    });
    const detail = vi.fn(async () => ({
      episodes: 3,
      releaseStatus: "ongoing" as const,
    }));
    const persist = vi.fn(async () => undefined);

    const [healed] = await healTrackedCounts([row], detail, persist, {
      nowIso: NOW,
    });

    expect(persist).toHaveBeenCalledWith(row, {
      episodes: 3,
      releaseStatus: "ongoing",
      statusCheckedAt: NOW,
    });
    // With the stamp on, the same read stops probing until the TTL passes.
    expect(needsMediaCountHeal(healed, NOW)).toBe(false);
  });

  it("completes a caught-up row when its run settles, via the callback", async () => {
    const row = media({
      watchedEpisodes: [1, 2, 3],
      meta: { episodes: 3, releaseStatus: "ongoing" },
    });
    const detail = vi.fn(async () => ({
      episodes: 3,
      releaseStatus: "finished" as const,
    }));
    const persist = vi.fn(async () => undefined);
    const complete = vi.fn(async (_row: TrackedMedia) => undefined);

    const [healed] = await healTrackedCounts([row], detail, persist, {
      nowIso: NOW,
      complete,
    });

    expect(healed.meta?.releaseStatus).toBe("finished");
    expect(healed.completedAt).toBe(NOW);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete.mock.calls[0][0]).toMatchObject({
      id: "m1",
      completedAt: NOW,
    });
    // A partially-watched settle never completes.
    const behind = media({
      watchedEpisodes: [1],
      meta: { episodes: 3, releaseStatus: "ongoing", statusCheckedAt: NOW },
    });
    expect(needsMediaCountHeal(behind, NOW)).toBe(false);
  });

  it("never completes without a genuine open-to-settled transition", async () => {
    // A status-null row that is fully watched yet un-completed only arises
    // from an explicit reopen (the write rule auto-completes that state), so
    // learning 'finished' on a background read must not undo the user's word.
    const reopened = media({
      watchedEpisodes: [1, 2, 3],
      meta: { episodes: 3 },
    });
    const detail = vi.fn(async () => ({
      episodes: 3,
      releaseStatus: "finished" as const,
    }));
    const persist = vi.fn(async () => undefined);
    const complete = vi.fn(async (_row: TrackedMedia) => undefined);

    const [healed] = await healTrackedCounts([reopened], detail, persist, {
      nowIso: NOW,
      complete,
    });

    expect(healed.meta?.releaseStatus).toBe("finished");
    expect(healed.completedAt).toBeUndefined();
    expect(complete).not.toHaveBeenCalled();
  });

  it("never completes while the status is still unknown after the probe", async () => {
    // The provider answered, but with no mappable status: nothing settled,
    // so nothing completes — on a status-null row OR a known open run.
    const statusNull = media({
      id: "a",
      watchedEpisodes: [1, 2, 3],
      meta: { episodes: 3 },
    });
    const openRun = media({
      id: "b",
      externalId: "x2",
      watchedEpisodes: [1, 2, 3],
      meta: { episodes: 3, releaseStatus: "ongoing" },
    });
    const detail = vi.fn(async () => ({ episodes: 3 }));
    const complete = vi.fn(async (_row: TrackedMedia) => undefined);

    const healed = await healTrackedCounts(
      [statusNull, openRun],
      detail,
      async () => undefined,
      { nowIso: NOW, complete },
    );

    expect(complete).not.toHaveBeenCalled();
    expect(healed[0].completedAt).toBeUndefined();
    expect(healed[1].completedAt).toBeUndefined();
    // Both probes were recorded, so neither re-walks the pool until the TTL.
    expect(needsMediaCountHeal(healed[0], NOW)).toBe(false);
    expect(needsMediaCountHeal(healed[1], NOW)).toBe(false);
  });

  it("records a FAILED status probe too, so an outage doesn't re-walk the pool", async () => {
    const row = media({ meta: { episodes: 12 } }); // status-null probe trigger
    const detail = vi.fn(async () => null); // outage / 429 / no detail API
    const persist = vi.fn(async () => undefined);

    const [healed] = await healTrackedCounts([row], detail, persist, {
      nowIso: NOW,
    });

    expect(persist).toHaveBeenCalledWith(row, {
      episodes: 12,
      statusCheckedAt: NOW,
    });
    expect(needsMediaCountHeal(healed, NOW)).toBe(false);
  });

  it("caps concurrent detail lookups at the pool size", async () => {
    const rows = Array.from({ length: 12 }, (_, i) =>
      media({ id: `r${i}`, externalId: `x${i}` }),
    );
    let inFlight = 0;
    let peak = 0;
    const detail = vi.fn(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      // A few microtask yields let every worker reach its probe before any
      // finishes — an unbounded fan-out would peak at the row count here.
      for (let i = 0; i < 5; i++) await Promise.resolve();
      inFlight -= 1;
      return null;
    });
    await healTrackedCounts(rows, detail, async () => undefined);
    expect(detail).toHaveBeenCalledTimes(12);
    expect(peak).toBeLessThanOrEqual(4);
  });
});
