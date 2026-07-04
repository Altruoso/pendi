import { describe, expect, it, vi } from "vitest";
import type {
  ExamPlan,
  MediaSearchResponse,
  Pursuit,
  Rhythm,
  Todo,
  TrackedMedia,
} from "@pendi/types";
import type { ToolCtx } from "./types";
import { removePursuitTool } from "./remove-pursuit.llm.tool";
import { removeExamPlanTool } from "./remove-exam-plan.llm.tool";
import { untrackMediaTool } from "./untrack-media.llm.tool";
import { removeRhythmTool } from "./remove-rhythm.llm.tool";
import { removeTodoTool } from "./remove-todo.llm.tool";
import { searchMediaTool } from "./search-media.llm.tool";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A ctx with vi.fn ports for every delete/search surface these tools touch.
 * Only the fields each tool reads are populated on the fake entities — the
 * whole thing is cast `as unknown as ToolCtx`, matching the life-tools style.
 */
function fakeCtx(
  over: {
    pursuits?: Partial<Pursuit>[];
    exams?: Partial<ExamPlan>[];
    trackedMedia?: Partial<TrackedMedia>[];
    rhythms?: Partial<Rhythm>[];
    todos?: Partial<Todo>[];
    search?: MediaSearchResponse;
  } = {},
) {
  const pursuitsRemove = vi.fn(async (_u: string, _id: string) => {});
  const examsRemove = vi.fn(async (_u: string, _id: string) => {});
  const untrack = vi.fn(async (_u: string, _id: string) => {});
  const rhythmsRemove = vi.fn(async (_u: string, _id: string) => {});
  const todosRemove = vi.fn(async (_u: string, _id: string) => {});
  const mediaSearch = vi.fn(
    async (_q: string, _k?: string): Promise<MediaSearchResponse> =>
      over.search ?? { results: [], providers: [] },
  );

  const ctx = {
    userId: "u1",
    profile: { name: "Sam" },
    pursuits: {
      list: vi.fn(async () => over.pursuits ?? []),
      remove: pursuitsRemove,
    },
    exams: {
      list: vi.fn(async () => over.exams ?? []),
      remove: examsRemove,
    },
    trackedMedia: {
      listByUser: vi.fn(async () => over.trackedMedia ?? []),
      untrack,
    },
    rhythms: {
      listByUser: vi.fn(async () => over.rhythms ?? []),
      remove: rhythmsRemove,
    },
    todos: {
      listByUser: vi.fn(async () => over.todos ?? []),
      remove: todosRemove,
    },
    mediaSearch: { search: mediaSearch },
  } as unknown as ToolCtx;

  return {
    ctx,
    pursuitsRemove,
    examsRemove,
    untrack,
    rhythmsRemove,
    todosRemove,
    mediaSearch,
  };
}

const pursuit = (over: Partial<Pursuit>): Partial<Pursuit> => ({
  id: "p1",
  title: "Silksong",
  kind: "finish-game",
  progress: { current: 2, total: 10, unit: "hours" },
  ...over,
});

describe("remove_pursuit", () => {
  it("no-confirm previews the target and deletes nothing", async () => {
    const { ctx, pursuitsRemove } = fakeCtx({ pursuits: [pursuit({})] });
    const out = await removePursuitTool.run(ctx, { title: "Silksong" });
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
      target: {
        id: "p1",
        title: "Silksong",
        kind: "finish-game",
        progress: "2/10 hours",
      },
    });
    // The no-confirm return now previews the target — still deletes nothing.
    expect(out.card).toMatchObject({
      kind: "preview",
      anchor: "pursuit",
      action: "remove",
      title: "Silksong",
    });
    expect(pursuitsRemove).not.toHaveBeenCalled();
  });

  it("confirm:true removes the resolved id and emits a removed/pursuit card", async () => {
    const { ctx, pursuitsRemove } = fakeCtx({ pursuits: [pursuit({})] });
    const out = await removePursuitTool.run(ctx, {
      title: "silksong",
      confirm: true,
    });
    expect(pursuitsRemove).toHaveBeenCalledWith("u1", "p1");
    expect(out.result).toMatchObject({ ok: true, id: "p1", title: "Silksong" });
    expect(out.card).toEqual({
      kind: "removed",
      anchor: "pursuit",
      title: "Silksong",
    });
    expect(out.mutatedDate).toMatch(DATE);
  });

  it("an unknown handle misses honestly and deletes nothing", async () => {
    const { ctx, pursuitsRemove } = fakeCtx({ pursuits: [pursuit({})] });
    const out = await removePursuitTool.run(ctx, {
      title: "Hollow Knight",
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: false, reason: "not-found" });
    expect(pursuitsRemove).not.toHaveBeenCalled();
  });

  it("two same-titled pursuits are ambiguous, listing both ids, deleting nothing", async () => {
    const { ctx, pursuitsRemove } = fakeCtx({
      pursuits: [
        pursuit({ id: "p1", title: "Zelda" }),
        pursuit({ id: "p2", title: "Zelda" }),
      ],
    });
    const out = await removePursuitTool.run(ctx, {
      title: "Zelda",
      confirm: true,
    });
    expect(out.result).toMatchObject({
      ok: false,
      status: "ambiguous",
      matches: [
        { id: "p1", title: "Zelda" },
        { id: "p2", title: "Zelda" },
      ],
    });
    expect(pursuitsRemove).not.toHaveBeenCalled();
  });

  it("an exam-linked pursuit refuses and points at remove_exam_plan", async () => {
    const { ctx, pursuitsRemove } = fakeCtx({
      pursuits: [
        pursuit({
          id: "p9",
          title: "CAT prep",
          exam: { obligation: true } as never,
        }),
      ],
      exams: [{ id: "e9", label: "CAT", pursuitId: "p9" }],
    });
    const out = await removePursuitTool.run(ctx, {
      title: "CAT prep",
      confirm: true,
    });
    expect(out.result).toMatchObject({
      ok: false,
      reason: "exam-linked",
      examPlanId: "e9",
      examLabel: "CAT",
    });
    expect(out.summary).toContain("remove_exam_plan");
    expect(pursuitsRemove).not.toHaveBeenCalled();
  });
});

describe("remove_exam_plan", () => {
  const exams: Partial<ExamPlan>[] = [
    { id: "e1", label: "CAT", examDate: "2026-12-01", pursuitId: "p1" },
  ];

  it("no-confirm previews the plan and deletes nothing", async () => {
    const { ctx, examsRemove } = fakeCtx({ exams });
    const out = await removeExamPlanTool.run(ctx, { label: "CAT" });
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
      target: { id: "e1", label: "CAT", examDate: "2026-12-01" },
    });
    expect(examsRemove).not.toHaveBeenCalled();
  });

  it("confirm:true removes the resolved id and emits a removed/exam card", async () => {
    const { ctx, examsRemove } = fakeCtx({ exams });
    const out = await removeExamPlanTool.run(ctx, {
      label: "cat",
      confirm: true,
    });
    expect(examsRemove).toHaveBeenCalledWith("u1", "e1");
    expect(out.card).toEqual({ kind: "removed", anchor: "exam", title: "CAT" });
    expect(out.mutatedDate).toMatch(DATE);
  });

  it("an unknown label misses honestly and deletes nothing", async () => {
    const { ctx, examsRemove } = fakeCtx({ exams });
    const out = await removeExamPlanTool.run(ctx, {
      label: "GRE",
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: false, reason: "not-found" });
    expect(examsRemove).not.toHaveBeenCalled();
  });

  it("two same-labeled plans are ambiguous, listing both ids, deleting nothing", async () => {
    const { ctx, examsRemove } = fakeCtx({
      exams: [
        { id: "e1", label: "CAT", examDate: "2026-12-01" },
        { id: "e2", label: "CAT", examDate: "2027-01-01" },
      ],
    });
    const out = await removeExamPlanTool.run(ctx, {
      label: "CAT",
      confirm: true,
    });
    expect(out.result).toMatchObject({
      ok: false,
      status: "ambiguous",
      matches: [
        { id: "e1", label: "CAT" },
        { id: "e2", label: "CAT" },
      ],
    });
    expect(examsRemove).not.toHaveBeenCalled();
  });
});

describe("untrack_media", () => {
  const tracked: Partial<TrackedMedia>[] = [
    { id: "m1", title: "One Piece", kind: "anime" },
  ];

  it("no-confirm previews the target and untracks nothing", async () => {
    const { ctx, untrack } = fakeCtx({ trackedMedia: tracked });
    const out = await untrackMediaTool.run(ctx, { title: "One Piece" });
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
      target: { id: "m1", title: "One Piece", kind: "anime" },
    });
    expect(untrack).not.toHaveBeenCalled();
  });

  it("confirm:true untracks the resolved id and emits a removed/media card", async () => {
    const { ctx, untrack } = fakeCtx({ trackedMedia: tracked });
    const out = await untrackMediaTool.run(ctx, {
      title: "one piece",
      confirm: true,
    });
    expect(untrack).toHaveBeenCalledWith("u1", "m1");
    expect(out.card).toEqual({
      kind: "removed",
      anchor: "media",
      title: "One Piece",
    });
  });

  it("an unknown title misses honestly and untracks nothing", async () => {
    const { ctx, untrack } = fakeCtx({ trackedMedia: tracked });
    const out = await untrackMediaTool.run(ctx, {
      title: "Naruto",
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: false, reason: "not-found" });
    expect(untrack).not.toHaveBeenCalled();
  });

  it("two same-titled tracked kinds are ambiguous, listing both ids, deleting nothing", async () => {
    const { ctx, untrack } = fakeCtx({
      trackedMedia: [
        { id: "m1", title: "Berserk", kind: "manga" },
        { id: "m2", title: "Berserk", kind: "anime" },
      ],
    });
    const out = await untrackMediaTool.run(ctx, {
      title: "Berserk",
      confirm: true,
    });
    expect(out.result).toMatchObject({
      ok: false,
      status: "ambiguous",
      matches: [
        { id: "m1", title: "Berserk", kind: "manga" },
        { id: "m2", title: "Berserk", kind: "anime" },
      ],
    });
    expect(untrack).not.toHaveBeenCalled();
  });

  it("kind narrows a shared title to a single confirmation target", async () => {
    const { ctx, untrack } = fakeCtx({
      trackedMedia: [
        { id: "m1", title: "Berserk", kind: "manga" },
        { id: "m2", title: "Berserk", kind: "anime" },
      ],
    });
    const out = await untrackMediaTool.run(ctx, {
      title: "Berserk",
      kind: "anime",
    });
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
      target: { id: "m2", title: "Berserk", kind: "anime" },
    });
    expect(untrack).not.toHaveBeenCalled();
  });
});

describe("remove_rhythm", () => {
  const rhythms: Partial<Rhythm>[] = [
    { id: "r1", label: "Switch", category: "play" },
  ];

  it("no-confirm previews the target and deletes nothing", async () => {
    const { ctx, rhythmsRemove } = fakeCtx({ rhythms });
    const out = await removeRhythmTool.run(ctx, { label: "Switch" });
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
      target: { label: "Switch", category: "play" },
    });
    expect(rhythmsRemove).not.toHaveBeenCalled();
  });

  it("confirm:true removes the resolved id and emits a removed/rhythm card", async () => {
    const { ctx, rhythmsRemove } = fakeCtx({ rhythms });
    const out = await removeRhythmTool.run(ctx, {
      label: "switch",
      confirm: true,
    });
    expect(rhythmsRemove).toHaveBeenCalledWith("u1", "r1");
    expect(out.card).toEqual({
      kind: "removed",
      anchor: "rhythm",
      title: "Switch",
    });
  });

  it("an unknown label misses honestly and deletes nothing", async () => {
    const { ctx, rhythmsRemove } = fakeCtx({ rhythms });
    const out = await removeRhythmTool.run(ctx, {
      label: "PS5",
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: false, reason: "not-found" });
    expect(rhythmsRemove).not.toHaveBeenCalled();
  });
});

describe("remove_todo", () => {
  const todos: Partial<Todo>[] = [
    { id: "t1", title: "Pay the bill", deadline: "2026-07-10" },
  ];

  it("no-confirm previews the target and deletes nothing", async () => {
    const { ctx, todosRemove } = fakeCtx({ todos });
    const out = await removeTodoTool.run(ctx, { title: "Pay the bill" });
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
      target: { id: "t1", title: "Pay the bill", deadline: "2026-07-10" },
    });
    expect(todosRemove).not.toHaveBeenCalled();
  });

  it("confirm:true removes the resolved id and emits a removed/todo card", async () => {
    const { ctx, todosRemove } = fakeCtx({ todos });
    const out = await removeTodoTool.run(ctx, {
      title: "pay the bill",
      confirm: true,
    });
    expect(todosRemove).toHaveBeenCalledWith("u1", "t1");
    expect(out.card).toEqual({
      kind: "removed",
      anchor: "todo",
      title: "Pay the bill",
    });
  });

  it("an unknown title misses honestly and deletes nothing", async () => {
    const { ctx, todosRemove } = fakeCtx({ todos });
    const out = await removeTodoTool.run(ctx, {
      title: "Wash car",
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: false, reason: "not-found" });
    expect(todosRemove).not.toHaveBeenCalled();
  });

  it("two same-titled to-dos are ambiguous, listing both ids, deleting nothing", async () => {
    const { ctx, todosRemove } = fakeCtx({
      todos: [
        { id: "t1", title: "Call mom", deadline: "2026-07-10" },
        { id: "t2", title: "Call mom", deadline: "2026-07-11" },
      ],
    });
    const out = await removeTodoTool.run(ctx, {
      title: "Call mom",
      confirm: true,
    });
    expect(out.result).toMatchObject({
      ok: false,
      status: "ambiguous",
      matches: [
        { id: "t1", title: "Call mom" },
        { id: "t2", title: "Call mom" },
      ],
    });
    expect(todosRemove).not.toHaveBeenCalled();
  });
});

describe("search_media", () => {
  it("trims to the 8-result cap, each carrying provider/externalId/title (+imageUrl when present)", async () => {
    const results = Array.from({ length: 10 }, (_, i) => ({
      provider: "tmdb",
      externalId: `x${i}`,
      kind: "movie" as const,
      title: `Result ${i}`,
      // First result has no art → its match must omit imageUrl entirely.
      ...(i === 0 ? {} : { imageUrl: `https://img/${i}.jpg` }),
    }));
    const { ctx, mediaSearch } = fakeCtx({
      search: { providers: ["tmdb"], results },
    });
    const out = await searchMediaTool.run(ctx, { query: "Dune" });
    expect(mediaSearch).toHaveBeenCalledWith("Dune", undefined);
    const res = out.result as {
      ok: boolean;
      providers: string[];
      matches: Array<Record<string, unknown>>;
    };
    expect(res.ok).toBe(true);
    expect(res.matches).toHaveLength(8);
    for (const m of res.matches) {
      expect(m).toMatchObject({
        provider: "tmdb",
        externalId: expect.any(String),
        title: expect.any(String),
      });
    }
    expect(res.matches[0]).not.toHaveProperty("imageUrl");
    expect(res.matches[1]).toMatchObject({ imageUrl: "https://img/1.jpg" });
  });

  it("no answering providers degrades to an empty result naming the missing keys", async () => {
    const { ctx } = fakeCtx({
      search: {
        providers: [],
        results: [
          {
            provider: "tmdb",
            externalId: "x",
            kind: "movie",
            title: "Ghost",
          },
        ],
      },
    });
    const out = await searchMediaTool.run(ctx, { query: "Dune" });
    expect(out.result).toMatchObject({ ok: false, providers: [], matches: [] });
    expect(out.summary).toMatch(/provider/i);
    expect(out.summary).toMatch(/key/i);
  });

  it("a sub-2-char query refuses without hitting the search port", async () => {
    const { ctx, mediaSearch } = fakeCtx({
      search: { providers: ["tmdb"], results: [] },
    });
    const out = await searchMediaTool.run(ctx, { query: " a " });
    expect(out.result).toMatchObject({ ok: false, error: "query too short" });
    expect(mediaSearch).not.toHaveBeenCalled();
  });
});
