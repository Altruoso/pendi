import { describe, expect, it, vi } from "vitest";
import type { OnboardingProfile } from "@pendi/types";
import { COMMITTABLE_TOOLS } from "./index";
import type { ToolCtx } from "./types";
import { addEventTool } from "./add-event.llm.tool";
import { upsertCommitmentTool } from "./upsert-commitment.llm.tool";
import { createPursuitTool } from "./create-pursuit.llm.tool";
import { trackMediaTool } from "./track-media.llm.tool";
import { removePursuitTool } from "./remove-pursuit.llm.tool";
import { updateExamPlanTool } from "./update-exam-plan.llm.tool";

/**
 * The pre-commit CONFIRM GATE, one representative tool per domain. Every
 * mutating tool now runs in two passes:
 *   (a) called WITHOUT `confirm` (WITHOUT `apply` for update_exam_plan) — it
 *       resolves the target, builds a `kind:"preview"` card, and writes NOTHING;
 *   (b) called WITH `confirm:true` (`apply:true` for update_exam_plan) — the
 *       write port fires and a committed (non-preview) card comes back.
 * Mirrors the life-tools fakeCtx style: only the ports each tool touches are
 * populated, and the whole thing is cast `as unknown as ToolCtx`.
 */

const PROFILE: OnboardingProfile = {
  name: "Sam",
  age: 30,
  sex: "female",
  wake: "07:00",
  sleep: "23:00",
  amenities: [],
  commitments: [],
  goals: [],
  location: { label: "Berlin" },
  essentials: {},
};

function fakeCtx() {
  const profile = { ...PROFILE };
  // ── write ports (must NOT fire on a preview pass) ──
  const save = vi.fn(async (_u: string, p: OnboardingProfile) => p);
  const appendVersion = vi.fn(async () => undefined);
  const applyOverride = vi.fn(async () => undefined);
  const pursuitsCreate = vi.fn(
    async (_u: string, req: { title: string; kind: string }) => ({
      id: "p-new",
      title: req.title,
      kind: req.kind,
      progress: { unit: "hours", current: 0 },
      status: "active",
      log: [],
      createdAt: "2026-07-04T00:00:00.000Z",
    }),
  );
  const pursuitsRemove = vi.fn(async (_u: string, _id: string) => {});
  const track = vi.fn(
    async (_u: string, req: { title: string; kind: string }) => ({
      id: "m-new",
      title: req.title,
      kind: req.kind,
    }),
  );
  const setMeta = vi.fn(async () => undefined);
  const syncFor = vi.fn(async () => {});
  // track_media's count heal probes detail on a count-less commit; answering
  // null (a provider without a detail API) keeps the gate tests heal-neutral.
  const mediaDetail = vi.fn(async () => null);
  const examsUpdate = vi.fn(async () => ({
    id: "e1",
    label: "CAT",
    examDate: "2026-12-01",
    status: "active",
  }));
  const examsConfirm = vi.fn(async () => ({ id: "e1", label: "CAT" }));

  // ── read ports (used to resolve the preview target) ──
  const pursuitsList = vi.fn(async () => [
    {
      id: "p1",
      title: "Silksong",
      kind: "finish-game",
      progress: { current: 2, total: 10, unit: "hours" },
    },
  ]);
  const examsList = vi.fn(async () => [{ id: "e1", label: "CAT" }]);

  const ctx = {
    userId: "u1",
    profile,
    profiles: { get: vi.fn(async () => profile), save },
    plans: { appendVersion, applyOverride },
    pursuits: {
      create: pursuitsCreate,
      list: pursuitsList,
      remove: pursuitsRemove,
    },
    trackedMedia: { track, setMeta },
    releaseSync: { syncFor },
    mediaSearch: { detail: mediaDetail },
    exams: { list: examsList, update: examsUpdate, confirm: examsConfirm },
  } as unknown as ToolCtx;

  return {
    ctx,
    save,
    appendVersion,
    applyOverride,
    pursuitsCreate,
    pursuitsRemove,
    track,
    examsUpdate,
  };
}

describe("COMMITTABLE_TOOLS — the /chat/commit allowlist", () => {
  it("admits every preview-producing mutation tool", () => {
    for (const name of [
      "upsert_practice",
      "upsert_commitment",
      "upsert_amenity",
      "create_pursuit",
      "track_media",
      "add_event",
      "restore_block_for_day", // the undo of remove_block_for_day
      "update_exam_plan", // apply-gated, still committable
    ])
      expect(COMMITTABLE_TOOLS.has(name)).toBe(true);
  });

  it("excludes read / LLM / external tools and the confirm-exempt bio tool", () => {
    for (const name of [
      "get_day_plan",
      "search_media",
      "get_weather",
      "classify_game_amenity", // an LLM call — must not be reachable via commit
      "update_understanding", // confirm-exempt, never previews
    ])
      expect(COMMITTABLE_TOOLS.has(name)).toBe(false);
  });
});

describe("confirm gate — add_event", () => {
  const base = {
    date: "2026-07-08",
    title: "Dentist",
    startLocal: "10:00",
    durationMin: 45,
  };

  it("previews without writing when confirm is unset", async () => {
    const { ctx, applyOverride } = fakeCtx();
    const out = await addEventTool.run(ctx, base);
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
    });
    expect(out.card).toMatchObject({ kind: "preview", action: "create" });
    expect(applyOverride).not.toHaveBeenCalled();
  });

  it("commits and cards when confirm:true", async () => {
    const { ctx, applyOverride } = fakeCtx();
    const out = await addEventTool.run(ctx, { ...base, confirm: true });
    expect(out.result).toMatchObject({ ok: true });
    expect(applyOverride).toHaveBeenCalledTimes(1);
    expect(out.card).toMatchObject({ kind: "anchor", verb: "created" });
  });
});

describe("confirm gate — upsert_commitment", () => {
  const base = {
    label: "Work",
    type: "work" as const,
    days: ["MO", "TU"] as const,
    start: "09:00",
    end: "17:00",
  };

  it("previews without saving when confirm is unset", async () => {
    const { ctx, save, appendVersion } = fakeCtx();
    const out = await upsertCommitmentTool.run(ctx, base);
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
    });
    expect(out.card).toMatchObject({ kind: "preview", anchor: "commitment" });
    expect(save).not.toHaveBeenCalled();
    expect(appendVersion).not.toHaveBeenCalled();
  });

  it("commits and cards when confirm:true", async () => {
    const { ctx, save } = fakeCtx();
    const out = await upsertCommitmentTool.run(ctx, { ...base, confirm: true });
    expect(out.result).toMatchObject({ ok: true });
    expect(save).toHaveBeenCalledTimes(1);
    expect(out.card).toMatchObject({ kind: "anchor", anchor: "commitment" });
  });
});

describe("confirm gate — create_pursuit", () => {
  const base = { title: "Learn guitar", kind: "eternal" as const };

  it("previews without creating when confirm is unset", async () => {
    const { ctx, pursuitsCreate } = fakeCtx();
    const out = await createPursuitTool.run(ctx, base);
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
    });
    expect(out.card).toMatchObject({ kind: "preview", anchor: "pursuit" });
    expect(pursuitsCreate).not.toHaveBeenCalled();
  });

  it("commits and cards when confirm:true", async () => {
    const { ctx, pursuitsCreate } = fakeCtx();
    const out = await createPursuitTool.run(ctx, { ...base, confirm: true });
    expect(out.result).toMatchObject({ ok: true, id: "p-new" });
    expect(pursuitsCreate).toHaveBeenCalledTimes(1);
    expect(out.card).toMatchObject({ kind: "anchor", verb: "created" });
  });
});

describe("confirm gate — track_media", () => {
  const base = {
    provider: "tmdb",
    externalId: "x1",
    kind: "movie" as const,
    title: "Dune",
  };

  it("previews without tracking when confirm is unset", async () => {
    const { ctx, track } = fakeCtx();
    const out = await trackMediaTool.run(ctx, base);
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
    });
    expect(out.card).toMatchObject({ kind: "preview", anchor: "media" });
    expect(track).not.toHaveBeenCalled();
  });

  it("commits and cards when confirm:true", async () => {
    const { ctx, track } = fakeCtx();
    const out = await trackMediaTool.run(ctx, { ...base, confirm: true });
    expect(out.result).toMatchObject({ ok: true, id: "m-new" });
    expect(track).toHaveBeenCalledTimes(1);
    // The committed media poster card — not a preview.
    expect(out.card).toMatchObject({ kind: "media", title: "Dune" });
  });
});

describe("confirm gate — remove_pursuit (delete)", () => {
  it("previews the target and deletes nothing when confirm is unset", async () => {
    const { ctx, pursuitsRemove } = fakeCtx();
    const out = await removePursuitTool.run(ctx, { title: "Silksong" });
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
    });
    expect(out.card).toMatchObject({
      kind: "preview",
      anchor: "pursuit",
      action: "remove",
    });
    expect(pursuitsRemove).not.toHaveBeenCalled();
  });

  it("removes and cards when confirm:true", async () => {
    const { ctx, pursuitsRemove } = fakeCtx();
    const out = await removePursuitTool.run(ctx, {
      title: "Silksong",
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: true, id: "p1" });
    expect(pursuitsRemove).toHaveBeenCalledWith("u1", "p1");
    expect(out.card).toMatchObject({ kind: "removed", anchor: "pursuit" });
  });
});

describe("confirm gate — update_exam_plan (apply flag)", () => {
  const base = { label: "CAT", patch: { examDate: "2026-12-01" } };

  it("previews without updating when apply is unset", async () => {
    const { ctx, examsUpdate } = fakeCtx();
    const out = await updateExamPlanTool.run(ctx, base);
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
    });
    expect(out.card).toMatchObject({ kind: "preview", anchor: "exam" });
    expect(examsUpdate).not.toHaveBeenCalled();
  });

  it("commits and cards when apply:true", async () => {
    const { ctx, examsUpdate } = fakeCtx();
    const out = await updateExamPlanTool.run(ctx, { ...base, apply: true });
    expect(out.result).toMatchObject({ ok: true, id: "e1" });
    expect(examsUpdate).toHaveBeenCalledWith("u1", "e1", {
      examDate: "2026-12-01",
    });
    expect(out.card).toMatchObject({ kind: "anchor", anchor: "exam" });
  });
});
