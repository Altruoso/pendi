import { describe, expect, it, vi } from "vitest";
import type { ToolCtx } from "./types";
import { updateProjectStepTool } from "./update-project-step.llm.tool";
import { moveBlockTool } from "./move-block.llm.tool";
import { removeBlockForDayTool } from "./remove-block-for-day.llm.tool";

// Record ids carry dashes on purpose: the uid matcher must never split
// blindly (uid = `project-<projectId>-<stepId>`).
const PID = "proj-abc-123";
const SID = "step-9";
const UID = `project-${PID}-${SID}`;

function fakeCtx(stepOver: Record<string, unknown> = {}) {
  const step = {
    id: SID,
    projectId: PID,
    title: "Write the draft",
    order: 0,
    dependsOn: [],
    status: "todo",
    loggedMin: 0,
    createdAt: "2026-07-01T00:00:00Z",
    ...stepOver,
  };
  const updateStep = vi.fn(async () => step);
  const applyOverride = vi.fn(async () => undefined);
  const removeOverride = vi.fn(async () => undefined);
  const byDate = vi.fn(async () => [] as { uid: string; op: string }[]);
  const ctx = {
    userId: "u1",
    profile: {},
    projects: {
      list: vi.fn(async () => [{ project: { id: PID } }]),
      detail: vi.fn(async () => ({
        project: { id: PID },
        steps: [step],
        schedule: { steps: [] },
      })),
      updateStep,
    },
    plans: { applyOverride, removeOverride },
    overrides: { byDate },
  } as unknown as ToolCtx;
  return { ctx, step, updateStep, applyOverride, removeOverride, byDate };
}

describe("update_project_step", () => {
  it("merges pins per date: unmentioned dates keep theirs, null unpins one", async () => {
    const { ctx, updateStep } = fakeCtx({
      dayBudgets: { "2026-07-08": 30, "2026-07-09": 45 },
    });
    await updateProjectStepTool.run(ctx, {
      projectId: PID,
      stepId: SID,
      patch: { dayBudgets: { "2026-07-10": 60, "2026-07-08": null } },
      confirm: true,
    });
    expect(updateStep).toHaveBeenCalledWith("u1", PID, SID, {
      dayBudgets: { "2026-07-09": 45, "2026-07-10": 60 },
    });
  });

  it("dayBudgets: null clears every pin; 'neutral' appeal clears the mark", async () => {
    const { ctx, updateStep } = fakeCtx({ dayBudgets: { "2026-07-08": 30 } });
    await updateProjectStepTool.run(ctx, {
      projectId: PID,
      stepId: SID,
      patch: { dayBudgets: null, appeal: "neutral" },
      confirm: true,
    });
    expect(updateStep).toHaveBeenCalledWith("u1", PID, SID, {
      dayBudgets: null,
      appeal: null,
    });
  });

  it("passes breaks and notBefore through verbatim", async () => {
    const { ctx, updateStep } = fakeCtx();
    await updateProjectStepTool.run(ctx, {
      projectId: PID,
      stepId: SID,
      patch: {
        breaks: [{ from: "2026-07-10", to: "2026-07-14" }],
        notBefore: "2026-07-08",
      },
      confirm: true,
    });
    expect(updateStep).toHaveBeenCalledWith("u1", PID, SID, {
      breaks: [{ from: "2026-07-10", to: "2026-07-14" }],
      notBefore: "2026-07-08",
    });
  });
});

describe("move_block on a project session", () => {
  it("durationMin becomes the date's pin; the override carries position ONLY", async () => {
    const { ctx, updateStep, applyOverride } = fakeCtx();
    await moveBlockTool.run(ctx, {
      date: "2026-07-08",
      uid: UID,
      startLocal: "14:00",
      durationMin: 90,
      confirm: true,
    });
    expect(updateStep).toHaveBeenCalledWith("u1", PID, SID, {
      dayBudgets: { "2026-07-08": 90 },
    });
    expect(applyOverride).toHaveBeenCalledWith(
      "u1",
      {
        date: "2026-07-08",
        uid: UID,
        op: "modify",
        patch: { startLocal: "14:00" },
      },
      "llm",
    );
  });

  it("a plain block keeps the legacy patch path (startLocal + durationMin)", async () => {
    const { ctx, updateStep, applyOverride } = fakeCtx();
    await moveBlockTool.run(ctx, {
      date: "2026-07-08",
      uid: "evt-abc12345",
      startLocal: "09:00",
      durationMin: 45,
      confirm: true,
    });
    expect(updateStep).not.toHaveBeenCalled();
    expect(applyOverride).toHaveBeenCalledWith(
      "u1",
      {
        date: "2026-07-08",
        uid: "evt-abc12345",
        op: "modify",
        patch: { startLocal: "09:00", durationMin: 45 },
      },
      "llm",
    );
  });
});

describe("remove_block_for_day on a project session", () => {
  it("always excludes (even over a legacy add row) and pins the day to 0", async () => {
    const { ctx, updateStep, applyOverride, removeOverride, byDate } =
      fakeCtx();
    byDate.mockResolvedValue([{ uid: UID, op: "add" }]);
    await removeBlockForDayTool.run(ctx, {
      date: "2026-07-08",
      uid: UID,
      confirm: true,
    });
    expect(removeOverride).not.toHaveBeenCalled();
    expect(applyOverride).toHaveBeenCalledWith(
      "u1",
      { date: "2026-07-08", uid: UID, op: "exclude" },
      "llm",
    );
    expect(updateStep).toHaveBeenCalledWith("u1", PID, SID, {
      dayBudgets: { "2026-07-08": 0 },
    });
  });

  it("a one-off with an add row still deletes the override (legacy path)", async () => {
    const { ctx, applyOverride, removeOverride, byDate } = fakeCtx();
    byDate.mockResolvedValue([{ uid: "evt-abc12345", op: "add" }]);
    await removeBlockForDayTool.run(ctx, {
      date: "2026-07-08",
      uid: "evt-abc12345",
      confirm: true,
    });
    expect(removeOverride).toHaveBeenCalledWith(
      "u1",
      "2026-07-08",
      "evt-abc12345",
    );
    expect(applyOverride).not.toHaveBeenCalled();
  });
});
