import { describe, expect, it, vi } from "vitest";
import type { TrackedMedia } from "@pendi/types";
import type { ToolCtx } from "./types";
import { markWatchedTool } from "./mark-watched.llm.tool";

/**
 * The library's watched-state twin: preview writes nothing, commit patches the
 * merged episode set through the port (mirrors the confirm-gate suite's
 * fakeCtx style — only the ports the tool touches, cast to ToolCtx).
 */

const frieren = (over: Partial<TrackedMedia> = {}): TrackedMedia =>
  ({
    id: "m1",
    kind: "anime",
    provider: "anilist",
    externalId: "x1",
    title: "Frieren",
    watchedEpisodes: [1, 2],
    meta: { episodes: 28 },
    addedAt: "2026-07-01T00:00:00.000Z",
    ...over,
  }) as TrackedMedia;

function fakeCtx(tracked: TrackedMedia[], pursuits: unknown[] = []) {
  const updateProgress = vi.fn(
    async (
      _u: string,
      id: string,
      patch: { watchedEpisodes?: number[]; completedAt?: string | null },
    ) => {
      const row = tracked.find((t) => t.id === id);
      if (!row) return null;
      return {
        ...row,
        watchedEpisodes: patch.watchedEpisodes ?? row.watchedEpisodes,
        completedAt: patch.completedAt ?? undefined,
      };
    },
  );
  const updatePursuit = vi.fn(async (_u: string, id: string, req: unknown) => ({
    id,
    ...(req as object),
  }));
  const ctx = {
    userId: "u1",
    clock: {
      localTime: "2026-07-16 21:30",
      weekday: "Thursday",
      timezone: "Asia/Kolkata",
    },
    trackedMedia: {
      listByUser: vi.fn(async () => tracked),
      updateProgress,
    },
    pursuits: { list: vi.fn(async () => pursuits), update: updatePursuit },
  } as unknown as ToolCtx;
  return { ctx, updateProgress, updatePursuit };
}

describe("mark_watched", () => {
  it("previews without writing when confirm is unset", async () => {
    const { ctx, updateProgress } = fakeCtx([frieren()]);
    const out = await markWatchedTool.run(ctx, {
      title: "frieren",
      episodes: [5, 6],
    });
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
    });
    expect(out.card).toMatchObject({ kind: "preview", anchor: "media" });
    expect(updateProgress).not.toHaveBeenCalled();
  });

  it("commits the merged, sorted set with the user's local capture day", async () => {
    const { ctx, updateProgress } = fakeCtx([frieren()]);
    const out = await markWatchedTool.run(ctx, {
      mediaId: "m1",
      episodes: [6, 5],
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: true, watched: 4, total: 28 });
    expect(updateProgress).toHaveBeenCalledWith(
      "u1",
      "m1",
      { watchedEpisodes: [1, 2, 5, 6], completedAt: null },
      { captureDay: "2026-07-16" },
    );
    expect(out.card).toMatchObject({ kind: "media", title: "Frieren" });
  });

  it("upTo marks 1..N and clamps to the known episode count", async () => {
    const { ctx, updateProgress } = fakeCtx([
      frieren({ watchedEpisodes: [], meta: { episodes: 4 } }),
    ]);
    await markWatchedTool.run(ctx, { mediaId: "m1", upTo: 99, confirm: true });
    const patch = updateProgress.mock.calls[0][2];
    expect(patch.watchedEpisodes).toEqual([1, 2, 3, 4]);
    // full coverage auto-completes
    expect(patch.completedAt).not.toBeNull();
  });

  it("ignores marks beyond the known episode count", async () => {
    const { ctx, updateProgress } = fakeCtx([
      frieren({ watchedEpisodes: [], meta: { episodes: 4 } }),
    ]);
    await markWatchedTool.run(ctx, {
      mediaId: "m1",
      episodes: [3, 9],
      confirm: true,
    });
    expect(updateProgress.mock.calls[0][2].watchedEpisodes).toEqual([3]);
  });

  it("unwatch after auto-complete reopens the title", async () => {
    const { ctx, updateProgress } = fakeCtx([
      frieren({
        watchedEpisodes: [1, 2, 3, 4],
        meta: { episodes: 4 },
        completedAt: "2026-07-10T00:00:00.000Z",
      }),
    ]);
    const out = await markWatchedTool.run(ctx, {
      mediaId: "m1",
      unwatch: [4],
      confirm: true,
    });
    expect(updateProgress.mock.calls[0][2]).toMatchObject({
      watchedEpisodes: [1, 2, 3],
      completedAt: null,
    });
    expect(out.result).toMatchObject({ ok: true, completed: false });
  });

  it("full coverage of a still-airing series is caught up, never completed", async () => {
    const { ctx, updateProgress } = fakeCtx([
      frieren({
        watchedEpisodes: [1, 2, 3],
        meta: { episodes: 4, releaseStatus: "ongoing" },
      }),
    ]);
    const out = await markWatchedTool.run(ctx, {
      mediaId: "m1",
      upTo: 4,
      confirm: true,
    });
    expect(updateProgress.mock.calls[0][2]).toMatchObject({
      watchedEpisodes: [1, 2, 3, 4],
      completedAt: null,
    });
    expect(out.result).toMatchObject({ ok: true, completed: false });
    expect(out.summary).toContain("caught up");
  });

  it("explicit completed:true still force-finishes a still-airing series", async () => {
    const { ctx, updateProgress } = fakeCtx([
      frieren({ meta: { episodes: 28, releaseStatus: "ongoing" } }),
    ]);
    await markWatchedTool.run(ctx, {
      mediaId: "m1",
      completed: true,
      confirm: true,
    });
    expect(updateProgress.mock.calls[0][2].completedAt).not.toBeNull();
  });

  it("a completed title closes its linked pursuit instead of stranding it", async () => {
    const { ctx, updatePursuit } = fakeCtx(
      [frieren({ meta: { episodes: 28, releaseStatus: "ongoing" } })],
      [{ id: "p1", title: "Frieren", mediaId: "m1", status: "active" }],
    );
    const out = await markWatchedTool.run(ctx, {
      mediaId: "m1",
      completed: true,
      confirm: true,
    });
    expect(updatePursuit).toHaveBeenCalledWith("u1", "p1", { status: "done" });
    // Nothing left for the model to keep in step.
    expect(out.result).not.toHaveProperty("linkedPursuit");
  });

  it("explicit completed:false reactivates the linked done pursuit", async () => {
    const { ctx, updatePursuit } = fakeCtx(
      [
        frieren({
          watchedEpisodes: [1, 2, 3, 4],
          meta: { episodes: 4 },
          completedAt: "2026-07-10T00:00:00.000Z",
        }),
      ],
      [{ id: "p1", title: "Frieren", mediaId: "m1", status: "done" }],
    );
    const out = await markWatchedTool.run(ctx, {
      mediaId: "m1",
      completed: false,
      confirm: true,
    });
    expect(updatePursuit).toHaveBeenCalledWith("u1", "p1", {
      status: "active",
    });
    // The reopened pursuit is surfaced so the model keeps it in step.
    expect(out.result).toMatchObject({
      linkedPursuit: { id: "p1", title: "Frieren" },
    });
  });

  it("never describes a settled run as still airing", async () => {
    // A finished show reopened at full coverage is just fully watched.
    const { ctx } = fakeCtx([
      frieren({
        watchedEpisodes: [1, 2, 3, 4],
        meta: { episodes: 4, releaseStatus: "finished" },
        completedAt: "2026-07-10T00:00:00.000Z",
      }),
    ]);
    const out = await markWatchedTool.run(ctx, {
      mediaId: "m1",
      completed: false,
      confirm: true,
    });
    expect(out.summary).not.toContain("airing");
    expect(out.summary).not.toContain("caught up");
  });

  it("lists matches when a title is ambiguous", async () => {
    const { ctx, updateProgress } = fakeCtx([
      frieren(),
      frieren({ id: "m2", kind: "manga" }),
    ]);
    const out = await markWatchedTool.run(ctx, {
      title: "Frieren",
      upTo: 3,
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: false, status: "ambiguous" });
    expect(updateProgress).not.toHaveBeenCalled();
  });

  it("surfaces a linked active pursuit so the model can keep it in step", async () => {
    const { ctx } = fakeCtx(
      [frieren()],
      [{ id: "p1", title: "Frieren", mediaId: "m1", status: "active" }],
    );
    const out = await markWatchedTool.run(ctx, {
      mediaId: "m1",
      episodes: [3],
      confirm: true,
    });
    expect(out.result).toMatchObject({
      ok: true,
      linkedPursuit: { id: "p1", title: "Frieren" },
    });
  });
});
