import { describe, expect, it, vi } from "vitest";
import { ChatCard } from "@pendi/types";
import type { OnboardingProfile, Rhythm } from "@pendi/types";
import type { ToolCtx } from "./types";
import { upsertCommitmentTool } from "./upsert-commitment.llm.tool";
import { removeCommitmentTool } from "./remove-commitment.llm.tool";
import { upsertPracticeTool } from "./upsert-practice.llm.tool";
import { upsertAmenityTool } from "./upsert-amenity.llm.tool";
import { createPursuitTool } from "./create-pursuit.llm.tool";
import { trackRhythmTool } from "./track-rhythm.llm.tool";
import { updateTodoTool } from "./update-todo.llm.tool";
import { updatePursuitTool } from "./update-pursuit.llm.tool";
import { updateExamPlanTool } from "./update-exam-plan.llm.tool";

const PROFILE: OnboardingProfile = {
  places: [],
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

const RHYTHM: Rhythm = {
  id: "rh1",
  label: "Nintendo Switch",
  category: "play",
  lastDoneAt: "2026-06-01",
  tags: [],
  archived: false,
  createdAt: "2026-06-01T00:00:00.000Z",
};

function fakeCtx(
  profileOver: Partial<OnboardingProfile> = {},
  rhythmSeed: Rhythm[] = [],
) {
  const profile = { ...PROFILE, ...profileOver };
  const save = vi.fn(async (_u: string, p: OnboardingProfile) => p);
  const appendVersion = vi.fn(
    async (_u: string, req: { priority?: number; blocks: { uid: string }[] }) =>
      req,
  );
  const todosPatch = vi.fn(async (_u: string, id: string, p: object) => ({
    id,
    title: "Pay the bill",
    status: "done",
    ...p,
  }));
  const pursuitsUpdate = vi.fn(async (_u: string, id: string, p: object) => ({
    id,
    title: "Silksong",
    kind: "finish-game",
    progress: { unit: "hours", current: 0 },
    status: "shelved",
    nature: ["personal"],
    log: [],
    createdAt: "2026-06-01T00:00:00.000Z",
    ...p,
  }));
  const pursuitsCreate = vi.fn(
    async (
      _u: string,
      req: {
        title: string;
        kind: string;
        progress: { unit: string; current: number; total?: number };
        nature?: string[];
        targetDate?: string;
        appeal?: string;
        linkedGoalLabel?: string;
        imageUrl?: string;
        mediaId?: string;
      },
    ) => ({
      id: "p-new",
      title: req.title,
      kind: req.kind,
      progress: req.progress,
      nature: req.nature ?? ["personal"],
      targetDate: req.targetDate,
      appeal: req.appeal,
      linkedGoalLabel: req.linkedGoalLabel,
      imageUrl: req.imageUrl,
      mediaId: req.mediaId,
      status: "active",
      log: [],
      createdAt: "2026-07-04T00:00:00.000Z",
    }),
  );
  const rhythms = [...rhythmSeed];
  const rhythmsList = vi.fn(async () => rhythms);
  const rhythmsCreate = vi.fn(async (_u: string, r: Omit<Rhythm, "id">) => ({
    id: "rh-new",
    ...r,
  }));
  const rhythmsPatch = vi.fn(async (_u: string, id: string, p: object) => {
    const found = rhythms.find((r) => r.id === id);
    return { ...(found ?? { id, label: "?" }), ...p };
  });
  const examsList = vi.fn(async () => [{ id: "e1", label: "CAT" }]);
  const examsUpdate = vi.fn(async () => ({ id: "e1", label: "CAT" }));
  const examsConfirm = vi.fn(async () => ({ id: "e1", label: "CAT" }));
  // The gated update tools READ the entity first to build their preview: the
  // list mocks return the same fake rows the assertions expect to patch.
  const todosList = vi.fn(async () => [
    { id: "t1", title: "Pay the bill", status: "open" },
  ]);
  const pursuitsListRow = {
    id: "p1",
    title: "Silksong",
    kind: "finish-game",
    progress: { unit: "hours", current: 0 },
    status: "active",
    nature: ["personal"],
    log: [],
    createdAt: "2026-06-01T00:00:00.000Z",
  };
  const pursuitsList = vi.fn(async () => [pursuitsListRow]);
  const ctx = {
    userId: "u1",
    profile,
    profiles: { get: vi.fn(async () => profile), save },
    plans: { appendVersion },
    todos: { patch: todosPatch, listByUser: todosList },
    pursuits: {
      update: pursuitsUpdate,
      create: pursuitsCreate,
      list: pursuitsList,
    },
    rhythms: {
      listByUser: rhythmsList,
      createFor: rhythmsCreate,
      patch: rhythmsPatch,
    },
    exams: { list: examsList, update: examsUpdate, confirm: examsConfirm },
  } as unknown as ToolCtx;
  return {
    ctx,
    save,
    appendVersion,
    todosPatch,
    pursuitsUpdate,
    pursuitsCreate,
    rhythmsList,
    rhythmsCreate,
    rhythmsPatch,
    examsUpdate,
    examsConfirm,
  };
}

describe("upsert_commitment", () => {
  it("label-only NEW refuses with needs_fields; a full create files an anchor card", async () => {
    const { ctx, save, appendVersion } = fakeCtx();

    const refused = await upsertCommitmentTool.run(ctx, { label: "Work" });
    expect(refused.result).toMatchObject({
      ok: false,
      status: "needs_fields",
    });
    // days/start/end are life facts — the missing set is exactly these three.
    const refusedMissing = (
      refused.result as { missing: { required: string[]; optional: string[] } }
    ).missing;
    expect(refusedMissing.required).toEqual(["days", "start", "end"]);
    expect(refusedMissing.optional).toEqual([
      "type",
      "location",
      "commuteMin",
      "natures",
      "appeal",
    ]);
    expect(refused.card).toBeUndefined();
    expect(save).not.toHaveBeenCalled();

    // useDefaults never bypasses the days/start/end ask.
    const stillRefused = await upsertCommitmentTool.run(ctx, {
      label: "Work",
      useDefaults: true,
    });
    expect(stillRefused.result).toMatchObject({
      ok: false,
      status: "needs_fields",
    });
    expect(
      (stillRefused.result as { missing: { required: string[] } }).missing
        .required,
    ).toEqual(["days", "start", "end"]);
    expect(save).not.toHaveBeenCalled();

    const out = await upsertCommitmentTool.run(ctx, {
      label: "Work",
      type: "work",
      days: ["MO", "TU", "WE", "TH", "FR"],
      start: "09:00",
      end: "17:00",
      commuteMin: 20,
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: true });
    // The optionals left unset are echoed back for the confirmation line.
    expect(
      (out.result as { unfilledOptional: string[] }).unfilledOptional,
    ).toEqual(["location", "natures", "appeal"]);

    const savedProfile = save.mock.calls[0][1];
    expect(savedProfile.commitments).toHaveLength(1);
    expect(savedProfile.commitments[0]).toMatchObject({
      label: "Work",
      start: "09:00",
      commuteMin: 20,
    });
    expect(savedProfile.commitments[0].id).toBeTruthy();
    // The rebuild: a fresh base version carrying the new commitment's blocks.
    const version = appendVersion.mock.calls[0][1];
    expect(version.priority).toBe(0);
    expect(
      version.blocks.some((b: { uid: string }) => b.uid.startsWith("commit-")),
    ).toBe(true);

    // A well-formed anchor card that reads like the filled-out editor.
    const card = ChatCard.parse(out.card);
    expect(card).toMatchObject({
      kind: "anchor",
      anchor: "commitment",
      verb: "created",
      title: "Work",
    });
    const labels = (card as { fields: { label: string }[] }).fields.map(
      (f) => f.label,
    );
    expect(labels).toContain("Days");
    expect(labels).toContain("Time");
  });

  it("editing merges only the passed fields, matched case-insensitively", async () => {
    const { ctx, save } = fakeCtx({
      commitments: [
        {
          id: "c1",
          type: "class",
          label: "Coaching",
          days: ["TU"],
          start: "18:00",
          end: "20:00",
          commuteMin: 15,
          appeal: "dread",
        },
      ],
    });
    const out = await upsertCommitmentTool.run(ctx, {
      label: "coaching",
      start: "19:00",
      confirm: true,
    });
    const saved = save.mock.calls[0][1].commitments[0];
    expect(saved).toMatchObject({
      id: "c1",
      start: "19:00",
      end: "20:00",
      commuteMin: 15,
      appeal: "dread",
    });
    // Editing is one-shot — no needs_fields, and the card verb reads "updated".
    expect(out.result).toMatchObject({ ok: true });
    expect(ChatCard.parse(out.card)).toMatchObject({
      kind: "anchor",
      anchor: "commitment",
      verb: "updated",
    });
  });
});

describe("remove_commitment", () => {
  it("a bare label previews without deleting; confirm removes and cards it", async () => {
    const { ctx, save, appendVersion } = fakeCtx({
      commitments: [
        {
          id: "c1",
          type: "work",
          label: "Work",
          days: ["MO"],
          start: "09:00",
          end: "17:00",
          commuteMin: 0,
        },
      ],
    });

    // An honest miss changes nothing.
    const miss = await removeCommitmentTool.run(ctx, { label: "Gym" });
    expect(miss.result).toMatchObject({ ok: false, reason: "not-found" });
    expect(save).not.toHaveBeenCalled();

    // A bare {label} on a real match asks first — nothing is deleted yet, but
    // a preview card of the target rides back for the user to confirm.
    const preview = await removeCommitmentTool.run(ctx, { label: "work" });
    expect(preview.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
      target: { label: "Work" },
    });
    expect(preview.card).toMatchObject({
      kind: "preview",
      anchor: "commitment",
      action: "remove",
      title: "Work",
    });
    expect(save).not.toHaveBeenCalled();

    // Only confirm:true deletes + rebuilds, carrying a removed card.
    const done = await removeCommitmentTool.run(ctx, {
      label: "work",
      confirm: true,
    });
    expect(done.result).toMatchObject({ ok: true });
    expect(save.mock.calls[0][1].commitments).toHaveLength(0);
    expect(appendVersion).toHaveBeenCalled();
    const card = ChatCard.parse(done.card);
    expect(card).toMatchObject({
      kind: "removed",
      anchor: "commitment",
      title: "Work",
    });
  });
});

describe("upsert_practice", () => {
  it("a NEW practice with no cadence/duration refuses; useDefaults fills them", async () => {
    const { ctx, save } = fakeCtx();

    // The old silent 3×/45min default is gone — a bare label asks first.
    const refused = await upsertPracticeTool.run(ctx, { label: "Piano" });
    expect(refused.result).toMatchObject({
      ok: false,
      status: "needs_fields",
    });
    expect(
      (refused.result as { missing: { required: string[] } }).missing.required,
    ).toEqual(["category", "cadencePerWeek or byDays", "durationMin"]);
    expect(save).not.toHaveBeenCalled();

    // Explicit delegation unlocks the category/cadence/duration defaults.
    const out = await upsertPracticeTool.run(ctx, {
      label: "Piano",
      useDefaults: true,
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: true });
    expect(save.mock.calls[0][1].goals[0]).toMatchObject({
      label: "Piano",
      category: "other",
      cadencePerWeek: 3,
      durationMin: 45,
    });
    expect(ChatCard.parse(out.card)).toMatchObject({
      kind: "anchor",
      anchor: "practice",
      verb: "created",
      title: "Piano",
    });
  });

  it("byDays pins the cadence to their count on create", async () => {
    const { ctx, save } = fakeCtx();
    await upsertPracticeTool.run(ctx, {
      label: "Piano",
      category: "practice",
      byDays: ["MO", "WE", "FR"],
      durationMin: 45,
      confirm: true,
    });
    expect(save.mock.calls[0][1].goals[0]).toMatchObject({
      label: "Piano",
      byDays: ["MO", "WE", "FR"],
      cadencePerWeek: 3,
    });
  });

  it("an existing label edits one-shot: a new cadence outranks stale day pins", async () => {
    const { ctx, save } = fakeCtx({
      goals: [
        {
          label: "Piano",
          category: "practice",
          cadencePerWeek: 3,
          byDays: ["MO", "WE", "FR"],
          durationMin: 45,
          preferredWindow: "evening",
          commuteMin: 0,
        },
      ],
    });
    // No category/duration passed, yet the edit does NOT refuse (one-shot).
    const out = await upsertPracticeTool.run(ctx, {
      label: "Piano",
      cadencePerWeek: 5,
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: true });
    const saved = save.mock.calls[0][1].goals[0];
    expect(saved.cadencePerWeek).toBe(5);
    expect(saved.byDays).toBeUndefined();
    expect(ChatCard.parse(out.card)).toMatchObject({
      anchor: "practice",
      verb: "updated",
    });
  });
});

describe("upsert_amenity", () => {
  it("a NEW amenity without a category refuses; with one it creates + cards", async () => {
    const { ctx, save } = fakeCtx();

    const refused = await upsertAmenityTool.run(ctx, { label: "Home gym" });
    expect(refused.result).toMatchObject({
      ok: false,
      status: "needs_fields",
    });
    expect(
      (refused.result as { missing: { required: string[] } }).missing.required,
    ).toEqual(["category"]);
    expect(save).not.toHaveBeenCalled();

    const out = await upsertAmenityTool.run(ctx, {
      label: "Home gym",
      category: "fitness",
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: true, label: "Home gym" });
    expect(save.mock.calls[0][1].amenities).toHaveLength(1);
    expect(save.mock.calls[0][1].amenities[0]).toMatchObject({
      label: "Home gym",
      category: "fitness",
    });
    expect(ChatCard.parse(out.card)).toMatchObject({
      kind: "anchor",
      anchor: "amenity",
      verb: "created",
      title: "Home gym",
    });
  });
});

describe("track_rhythm", () => {
  it("a NEW rhythm without a category refuses instead of defaulting", async () => {
    const { ctx, rhythmsCreate } = fakeCtx();
    const refused = await trackRhythmTool.run(ctx, { label: "Clean my desk" });
    expect(refused.result).toMatchObject({
      ok: false,
      status: "needs_fields",
    });
    expect(
      (refused.result as { missing: { required: string[] } }).missing.required,
    ).toEqual(["category"]);
    expect(rhythmsCreate).not.toHaveBeenCalled();
  });

  it("an existing label refreshes lastDoneAt one-shot, never re-asking", async () => {
    const { ctx, rhythmsCreate, rhythmsPatch } = fakeCtx({}, [RHYTHM]);
    const out = await trackRhythmTool.run(ctx, {
      label: "nintendo switch",
      lastDoneAt: "2026-07-04",
      confirm: true,
    });
    // Update path: patched by id, category never touched, never needs_fields.
    expect(out.result).toMatchObject({ ok: true, id: "rh1", updated: true });
    expect(rhythmsCreate).not.toHaveBeenCalled();
    expect(rhythmsPatch).toHaveBeenCalledWith(
      "u1",
      "rh1",
      expect.objectContaining({ lastDoneAt: "2026-07-04" }),
    );
    expect(ChatCard.parse(out.card)).toMatchObject({
      kind: "anchor",
      anchor: "rhythm",
      verb: "updated",
      title: "Nintendo Switch",
    });
  });
});

describe("create_pursuit", () => {
  it("a finish-kind without total/unit refuses; nothing is created", async () => {
    const { ctx, pursuitsCreate } = fakeCtx();
    const refused = await createPursuitTool.run(ctx, {
      title: "Dune",
      kind: "finish-book",
    });
    expect(refused.result).toMatchObject({
      ok: false,
      status: "needs_fields",
    });
    expect(
      (refused.result as { missing: { required: string[] } }).missing.required,
    ).toEqual(["unit", "total"]);
    expect(pursuitsCreate).not.toHaveBeenCalled();
  });

  it("an eternal pursuit needs no total; it creates + cards", async () => {
    const { ctx, pursuitsCreate } = fakeCtx();
    const out = await createPursuitTool.run(ctx, {
      title: "Learn guitar",
      kind: "eternal",
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: true, id: "p-new" });
    expect(pursuitsCreate).toHaveBeenCalled();
    // An eternal practice carries no finish line.
    const createReq = pursuitsCreate.mock.calls[0][1] as {
      progress: { total?: number };
      targetDate?: string;
    };
    expect(createReq.progress.total).toBeUndefined();
    expect(createReq.targetDate).toBeUndefined();
    expect(ChatCard.parse(out.card)).toMatchObject({
      kind: "anchor",
      anchor: "pursuit",
      verb: "created",
      title: "Learn guitar",
    });
  });
});

describe("update_todo / update_pursuit", () => {
  it("forwards the patch; done gets a check-off summary", async () => {
    const { ctx, todosPatch } = fakeCtx();
    const out = await updateTodoTool.run(ctx, {
      todoId: "t1",
      patch: { status: "done", priority: 1 },
      confirm: true,
    });
    expect(todosPatch).toHaveBeenCalledWith("u1", "t1", {
      status: "done",
      priority: 1,
    });
    expect(out.summary).toContain("Checked off");
  });

  it("pursuit 'neutral' appeal clears; frame fields pass through", async () => {
    const { ctx, pursuitsUpdate } = fakeCtx();
    await updatePursuitTool.run(ctx, {
      pursuitId: "p1",
      patch: { status: "shelved", appeal: "neutral" },
      confirm: true,
    });
    expect(pursuitsUpdate).toHaveBeenCalledWith("u1", "p1", {
      status: "shelved",
      appeal: undefined,
    });
  });
});

describe("update_exam_plan", () => {
  it("resolves by label, then patches and confirms", async () => {
    const { ctx, examsUpdate, examsConfirm } = fakeCtx();
    await updateExamPlanTool.run(ctx, {
      label: "cat",
      patch: { examDate: "2026-12-01" },
      // `confirm` here is the exam's slot-lock OBJECT; `apply:true` is the
      // separate write gate that actually commits the update.
      confirm: { examDate: "2026-12-01", slotLabel: "Morning" },
      apply: true,
    });
    expect(examsUpdate).toHaveBeenCalledWith("u1", "e1", {
      examDate: "2026-12-01",
    });
    expect(examsConfirm).toHaveBeenCalledWith("u1", "e1", {
      examDate: "2026-12-01",
      slotLabel: "Morning",
    });
  });

  it("an unknown label reports honestly instead of guessing", async () => {
    const { ctx, examsUpdate } = fakeCtx();
    const out = await updateExamPlanTool.run(ctx, {
      label: "GRE",
      patch: { examDate: "2026-12-01" },
    });
    expect(out.result).toMatchObject({ ok: false });
    expect(examsUpdate).not.toHaveBeenCalled();
  });
});
