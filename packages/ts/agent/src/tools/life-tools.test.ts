import { describe, expect, it, vi } from "vitest";
import type { OnboardingProfile } from "@pendi/types";
import type { ToolCtx } from "./types";
import { upsertCommitmentTool } from "./upsert-commitment.llm.tool";
import { removeCommitmentTool } from "./remove-commitment.llm.tool";
import { upsertPracticeTool } from "./upsert-practice.llm.tool";
import { updateTodoTool } from "./update-todo.llm.tool";
import { updatePursuitTool } from "./update-pursuit.llm.tool";
import { updateExamPlanTool } from "./update-exam-plan.llm.tool";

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

function fakeCtx(profileOver: Partial<OnboardingProfile> = {}) {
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
    status: "shelved",
    ...p,
  }));
  const examsList = vi.fn(async () => [{ id: "e1", label: "CAT" }]);
  const examsUpdate = vi.fn(async () => ({ id: "e1", label: "CAT" }));
  const examsConfirm = vi.fn(async () => ({ id: "e1", label: "CAT" }));
  const ctx = {
    userId: "u1",
    profile,
    profiles: { get: vi.fn(async () => profile), save },
    plans: { appendVersion },
    todos: { patch: todosPatch },
    pursuits: { update: pursuitsUpdate },
    exams: { list: examsList, update: examsUpdate, confirm: examsConfirm },
  } as unknown as ToolCtx;
  return {
    ctx,
    save,
    appendVersion,
    todosPatch,
    pursuitsUpdate,
    examsUpdate,
    examsConfirm,
  };
}

describe("upsert_commitment", () => {
  it("creating needs days/start/end; a full create rebuilds the base schedule", async () => {
    const { ctx, save, appendVersion } = fakeCtx();
    const refused = await upsertCommitmentTool.run(ctx, { label: "Work" });
    expect(refused.result).toMatchObject({ ok: false });
    expect(save).not.toHaveBeenCalled();

    const out = await upsertCommitmentTool.run(ctx, {
      label: "Work",
      type: "work",
      days: ["MO", "TU", "WE", "TH", "FR"],
      start: "09:00",
      end: "17:00",
      commuteMin: 20,
    });
    expect(out.result).toMatchObject({ ok: true });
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
    await upsertCommitmentTool.run(ctx, { label: "coaching", start: "19:00" });
    const saved = save.mock.calls[0][1].commitments[0];
    expect(saved).toMatchObject({
      id: "c1",
      start: "19:00",
      end: "20:00",
      commuteMin: 15,
      appeal: "dread",
    });
  });
});

describe("remove_commitment", () => {
  it("removes by label and rebuilds; a miss changes nothing", async () => {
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
    const miss = await removeCommitmentTool.run(ctx, { label: "Gym" });
    expect(miss.result).toMatchObject({ ok: false });
    expect(save).not.toHaveBeenCalled();

    await removeCommitmentTool.run(ctx, { label: "work" });
    expect(save.mock.calls[0][1].commitments).toHaveLength(0);
    expect(appendVersion).toHaveBeenCalled();
  });
});

describe("upsert_practice", () => {
  it("byDays pins the cadence to their count; clearing returns to a spread", async () => {
    const { ctx, save } = fakeCtx();
    await upsertPracticeTool.run(ctx, {
      label: "Piano",
      category: "practice",
      byDays: ["MO", "WE", "FR"],
    });
    expect(save.mock.calls[0][1].goals[0]).toMatchObject({
      label: "Piano",
      byDays: ["MO", "WE", "FR"],
      cadencePerWeek: 3,
    });
  });

  it("a new cadence outranks stale day pins", async () => {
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
    await upsertPracticeTool.run(ctx, { label: "Piano", cadencePerWeek: 5 });
    const saved = save.mock.calls[0][1].goals[0];
    expect(saved.cadencePerWeek).toBe(5);
    expect(saved.byDays).toBeUndefined();
  });
});

describe("update_todo / update_pursuit", () => {
  it("forwards the patch; done gets a check-off summary", async () => {
    const { ctx, todosPatch } = fakeCtx();
    const out = await updateTodoTool.run(ctx, {
      todoId: "t1",
      patch: { status: "done", priority: 1 },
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
      confirm: { examDate: "2026-12-01", slotLabel: "Morning" },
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
