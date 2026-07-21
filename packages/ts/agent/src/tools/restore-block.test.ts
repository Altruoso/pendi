import { describe, expect, it, vi } from "vitest";
import type { ToolCtx } from "./types";
import { getDayPlanTool } from "./get-day-plan.llm.tool";
import { restoreBlockForDayTool } from "./restore-block-for-day.llm.tool";

/**
 * The bug these pin, in the user's words: "it refused to fetch relevant
 * information about me and hallucinated and placed shitty events and polluted
 * my calendar."
 *
 * They deleted four practices from today and asked for them back. There was no
 * tool that could put a removed block back, and the day plan didn't say
 * anything had been removed — so the model reached for add_event and invented
 * four blocks: made-up 30-minute lengths, made-up start times, one of them in a
 * morning that had already passed. The real practices, with the real lengths
 * the user chose, were sitting in their profile the whole time.
 */

const DATE = "2026-07-21";

function fakeCtx(
  over: {
    overrides?: { uid: string; op: string }[];
    scheduleBlocks?: {
      uid: string;
      title: string;
      startLocal: string;
      durationMin: number;
    }[];
    planBlocks?: { uid: string; title: string }[];
  } = {},
) {
  const removeOverride = vi.fn(
    async (_u: string, _d: string, _uid: string) => {},
  );
  const ctx = {
    userId: "u1",
    profile: { name: "Sam" },
    plans: {
      generateForDate: vi.fn(async () => ({
        date: DATE,
        balance: {},
        conflictNotes: [],
        blocks: (over.planBlocks ?? []).map((b) => ({
          ...b,
          start: `${DATE}T09:00:00`,
          end: `${DATE}T09:30:00`,
          kind: "personal",
          recurring: true,
        })),
      })),
      getSchedule: vi.fn(async () => ({ blocks: over.scheduleBlocks ?? [] })),
      removeOverride,
    },
    overrides: {
      byDate: vi.fn(async () => over.overrides ?? []),
    },
  } as unknown as ToolCtx;
  return { ctx, removeOverride };
}

const SCHEDULE = [
  { uid: "goal-cardio", title: "Cardio", startLocal: "18:50", durationMin: 45 },
  { uid: "goal-piano", title: "Piano", startLocal: "16:55", durationMin: 45 },
];

describe("get_day_plan tells the model what was taken off the day", () => {
  it("lists removed blocks with the time and length they actually had", async () => {
    const { ctx } = fakeCtx({
      overrides: [
        { uid: "goal-cardio", op: "exclude" },
        { uid: "goal-piano", op: "exclude" },
      ],
      scheduleBlocks: SCHEDULE,
    });
    const out = (await getDayPlanTool.run(ctx, { date: DATE })) as {
      result: {
        removed?: {
          uid: string;
          title: string;
          start: string;
          durationMin: number;
        }[];
      };
    };
    // Without this the day looks as though these never existed, and "put my
    // cardio back" has nothing to point at.
    expect(out.result.removed).toEqual([
      { uid: "goal-cardio", title: "Cardio", start: "18:50", durationMin: 45 },
      { uid: "goal-piano", title: "Piano", start: "16:55", durationMin: 45 },
    ]);
  });

  it("says nothing about removals on a day that had none", async () => {
    const { ctx } = fakeCtx({ scheduleBlocks: SCHEDULE });
    const out = (await getDayPlanTool.run(ctx, { date: DATE })) as {
      result: { removed?: unknown };
    };
    expect(out.result.removed).toBeUndefined();
  });

  it("still reports a removal whose block has left the schedule", async () => {
    // A one-off that was deleted outright has no schedule row to name it. The
    // uid alone is still restorable, so it must not be silently dropped.
    const { ctx } = fakeCtx({
      overrides: [{ uid: "coffee-with-sam", op: "exclude" }],
      scheduleBlocks: SCHEDULE,
    });
    const out = (await getDayPlanTool.run(ctx, { date: DATE })) as {
      result: { removed?: { uid: string; title?: string }[] };
    };
    expect(out.result.removed).toEqual([{ uid: "coffee-with-sam" }]);
  });

  it("ignores overrides that aren't removals", async () => {
    const { ctx } = fakeCtx({
      overrides: [
        { uid: "goal-cardio", op: "move" },
        { uid: "goal-piano", op: "exclude" },
      ],
      scheduleBlocks: SCHEDULE,
    });
    const out = (await getDayPlanTool.run(ctx, { date: DATE })) as {
      result: { removed?: { uid: string }[] };
    };
    expect(out.result.removed?.map((r) => r.uid)).toEqual(["goal-piano"]);
  });
});

describe("restore_block_for_day puts it back without deciding anything", () => {
  it("previews without writing when confirm is unset", async () => {
    const { ctx, removeOverride } = fakeCtx();
    const out = await restoreBlockForDayTool.run(ctx, {
      date: DATE,
      uid: "goal-cardio",
      title: "Cardio",
    });
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
    });
    expect(removeOverride).not.toHaveBeenCalled();
  });

  it("restores by dropping the day's exclude, choosing no time of its own", async () => {
    // The whole point: restoring is a DELETION. The engine re-places the block
    // at its own hour and length, so there is no start time or duration in
    // this call to get wrong.
    const { ctx, removeOverride } = fakeCtx();
    const out = await restoreBlockForDayTool.run(ctx, {
      date: DATE,
      uid: "goal-cardio",
      title: "Cardio",
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: true });
    expect(removeOverride).toHaveBeenCalledWith("u1", DATE, "goal-cardio");
    expect(out.mutatedDate).toBe(DATE);
    expect(JSON.stringify(out)).not.toMatch(/start|durationMin/);
  });
});
