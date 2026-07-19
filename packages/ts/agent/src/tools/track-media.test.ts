import { describe, expect, it, vi } from "vitest";
import type { MediaDetail, TrackMediaRequest } from "@pendi/types";
import type { ToolCtx } from "./types";
import { trackMediaTool } from "./track-media.llm.tool";

/**
 * The meta round-trip + track-time heal — the reason a chat-tracked title
 * shows the same "x/y" finish line and backlog shelf a manually tracked one
 * does. Mirrors the life-tools fakeCtx style: only the ports the tool touches
 * are populated, cast `as unknown as ToolCtx`.
 */

function fakeCtx(opts: { detail?: Partial<MediaDetail> | null } = {}) {
  // Echo the request like the real repository: `{...item}` spread, so meta
  // persists exactly when the request carries it.
  const track = vi.fn(async (_u: string, req: TrackMediaRequest) => ({
    id: "m1",
    provider: req.provider,
    externalId: req.externalId,
    kind: req.kind,
    title: req.title,
    imageUrl: req.imageUrl,
    url: req.url,
    ...(req.meta ? { meta: req.meta } : {}),
    watchedEpisodes: [],
    addedAt: "2026-07-01T00:00:00.000Z",
  }));
  const setMeta = vi.fn(async () => undefined);
  const detail = vi.fn(async () => opts.detail ?? null);
  let synced = false;
  const syncFor = vi.fn(async () => {
    await Promise.resolve();
    synced = true;
  });
  const ctx = {
    userId: "u1",
    profile: {},
    trackedMedia: { track, setMeta },
    mediaSearch: { detail },
    releaseSync: { syncFor },
  } as unknown as ToolCtx;
  return { ctx, track, setMeta, detail, syncFor, wasSynced: () => synced };
}

const base = {
  provider: "anilist",
  externalId: "101",
  kind: "anime" as const,
  title: "Frieren",
};

describe("track_media — count round-trip + heal", () => {
  it("folds the flattened counts the model echoes back into persisted meta", async () => {
    const { ctx, track, detail } = fakeCtx();
    // The model copies the flattened keys search_media showed it.
    const out = await trackMediaTool.run(ctx, {
      ...base,
      episodes: 28,
      runtimeMin: 24,
      confirm: true,
    });

    expect(track).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({ meta: { episodes: 28, runtimeMin: 24 } }),
    );
    // Counts arrived at track time; the heal still probes once for the run
    // status (the model's flattened echo can't carry it). A null answer
    // leaves the row exactly as tracked.
    expect(detail).toHaveBeenCalledTimes(1);
    expect(out.result).toMatchObject({ ok: true, id: "m1", episodes: 28 });
    expect(out.card).toMatchObject({
      kind: "media",
      subtitle: "Anime · AniList · 28 episodes",
    });
  });

  it("keeps nested meta (the picker tile's payload) over a flattened echo", async () => {
    const { ctx, track } = fakeCtx();
    await trackMediaTool.run(ctx, {
      ...base,
      episodes: 99,
      meta: { episodes: 12 },
      confirm: true,
    });
    expect(track).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({ meta: { episodes: 12 } }),
    );
  });

  it("heals a count-less commit from provider detail, then syncs the healed row", async () => {
    const { ctx, setMeta, detail, syncFor, wasSynced } = fakeCtx({
      detail: { episodes: 62, runtimeMin: 45 },
    });
    const out = await trackMediaTool.run(ctx, {
      provider: "tmdb",
      externalId: "x1",
      kind: "tv",
      title: "Breaking Bad",
      confirm: true,
    });

    expect(detail).toHaveBeenCalledWith("tmdb", "x1", "tv");
    // The heal also records the probe time (statusCheckedAt) on the meta.
    expect(setMeta).toHaveBeenCalledWith(
      "u1",
      "m1",
      expect.objectContaining({ episodes: 62, runtimeMin: 45 }),
    );
    // The first release sync sees the HEALED row and is awaited, so the
    // client's life-signal refetch finds both counts and "Coming up".
    expect(syncFor).toHaveBeenCalledWith([
      expect.objectContaining({
        meta: expect.objectContaining({ episodes: 62, runtimeMin: 45 }),
      }),
    ]);
    expect(wasSynced()).toBe(true);
    expect(out.result).toMatchObject({ ok: true, episodes: 62 });
    expect(out.card).toMatchObject({
      subtitle: "TV · TMDB · 62 episodes",
    });
  });

  it("labels chapter kinds as chapters and skips the heal where no detail exists", async () => {
    const { ctx, detail } = fakeCtx();
    const out = await trackMediaTool.run(ctx, {
      provider: "openlibrary",
      externalId: "b1",
      kind: "book",
      title: "Dune",
      episodes: 48,
      confirm: true,
    });
    // Books have no detail source — the heal never probes.
    expect(detail).not.toHaveBeenCalled();
    expect(out.card).toMatchObject({
      subtitle: "Book · Open Library · 48 chapters",
    });
  });

  it("still tracks when the release sync hiccups", async () => {
    const { ctx, syncFor } = fakeCtx();
    syncFor.mockRejectedValueOnce(new Error("provider down"));
    const out = await trackMediaTool.run(ctx, { ...base, confirm: true });
    expect(out.result).toMatchObject({ ok: true, id: "m1" });
  });

  it("previews without touching any port when confirm is unset, counts on the card", async () => {
    const { ctx, track, detail, syncFor } = fakeCtx();
    const out = await trackMediaTool.run(ctx, { ...base, episodes: 28 });
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
    });
    expect(out.card).toMatchObject({ kind: "preview", anchor: "media" });
    expect((out.card as { fields: unknown[] }).fields).toContainEqual({
      label: "Episodes",
      value: "28",
    });
    expect(track).not.toHaveBeenCalled();
    expect(detail).not.toHaveBeenCalled();
    expect(syncFor).not.toHaveBeenCalled();
  });
});
