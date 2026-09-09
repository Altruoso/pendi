import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { ToolCtx } from "./types";
import { logTrackerTool } from "./log-tracker.llm.tool";
import { logCycleActualsTool } from "./log-cycle-actuals.llm.tool";
import { markWatchedTool } from "./mark-watched.llm.tool";
import { removeCommitmentTool } from "./remove-commitment.llm.tool";
import { removeRecurringBlockTool } from "./remove-recurring-block.llm.tool";
import { updateRecurringBlockTool } from "./update-recurring-block.llm.tool";

/**
 * Every day a tool stamps is the user's, not the container's. The API runs UTC,
 * and Asia/Kolkata is UTC+5:30, so the hours after local midnight are the ones
 * UTC still calls yesterday — the arrangement that made a schedule version
 * valid from a day the person had already lived.
 */

const IST_PAST_MIDNIGHT = {
  localTime: "2026-08-11 00:30",
  weekday: "Tuesday",
  timezone: "Asia/Kolkata",
} as const;
const IST_DAY = "2026-08-11";
const UTC_DAY = "2026-08-10";

/** 2026-08-11 00:30 IST = 2026-08-10 19:00 UTC. */
const UTC_INSTANT = Date.UTC(2026, 7, 10, 19, 0, 0);

function ctxWith(over: Partial<ToolCtx> = {}): ToolCtx {
  return {
    userId: "u1",
    profile: { name: "Sam", goals: [] },
    clock: IST_PAST_MIDNIGHT,
    ...over,
  } as unknown as ToolCtx;
}

describe("no tool reads an ambient date", () => {
  it("leaves today/todayInTz to the engine", () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    const offenders = readdirSync(dir)
      .filter((f) => f.endsWith(".ts"))
      .filter((f) =>
        /import\s*\{[^}]*\b(today|todayInTz)\b[^}]*\}\s*from\s*"@pendi\/engine"/.test(
          readFileSync(join(dir, f), "utf8"),
        ),
      );
    expect(
      offenders,
      `these import an ambient date: ${offenders.join(", ")}. Use localDay(ctx) from "../clock.js" — today() is UTC and todayInTz() with no zone is the container's, which is a day behind for anyone east of it.`,
    ).toEqual([]);
  });
});

describe("an evening in Asia/Kolkata against a UTC process", () => {
  it("stamps a schedule update from the day the user is living", async () => {
    const appendVersion = vi.fn(
      async (_userId: string, _version: { validFrom: string }) => ({}),
    );
    const ctx = ctxWith({
      plans: {
        getSchedule: async () => ({
          blocks: [
            {
              uid: "b1",
              title: "Gym",
              startLocal: "07:00",
              durationMin: 60,
              rrule: "FREQ=DAILY",
            },
          ],
        }),
        appendVersion,
      },
      profiles: { get: async () => null, save: async () => {} },
    } as unknown as Partial<ToolCtx>);

    const out = await updateRecurringBlockTool.run(ctx, {
      uid: "b1",
      startLocal: "08:00",
      confirm: true,
    });

    expect(appendVersion.mock.calls[0][1].validFrom).toBe(IST_DAY);
    expect(out.mutatedDate).toBe(IST_DAY);
  });

  it("stamps a schedule removal from that same day", async () => {
    const appendVersion = vi.fn(
      async (_userId: string, _version: { validFrom: string }) => ({}),
    );
    const ctx = ctxWith({
      plans: {
        getSchedule: async () => ({
          blocks: [
            { uid: "b1", title: "Gym", startLocal: "07:00", durationMin: 60 },
          ],
        }),
        appendVersion,
      },
    } as unknown as Partial<ToolCtx>);

    const out = await removeRecurringBlockTool.run(ctx, {
      uid: "b1",
      confirm: true,
    });

    expect(appendVersion.mock.calls[0][1].validFrom).toBe(IST_DAY);
    expect(out.mutatedDate).toBe(IST_DAY);
  });

  it("files a cycle log under tonight", async () => {
    const logCycleActuals = vi.fn(
      async (_u: string, req: { date: string }) => ({
        date: req.date,
        socialMin: 120,
      }),
    );
    const ctx = ctxWith({
      plans: { logCycleActuals },
    } as unknown as Partial<ToolCtx>);

    await logCycleActualsTool.run(ctx, { socialMin: 120, confirm: true });

    expect(logCycleActuals.mock.calls[0][1].date).toBe(IST_DAY);
  });

  it("falls back to the profile's zone when the turn shipped no clock", async () => {
    const logCycleActuals = vi.fn(
      async (_u: string, req: { date: string }) => ({
        date: req.date,
      }),
    );
    vi.useFakeTimers();
    vi.setSystemTime(UTC_INSTANT);
    try {
      const ctx = ctxWith({
        clock: undefined,
        profile: {
          name: "Sam",
          location: { timezone: "Asia/Kolkata" },
        },
        plans: { logCycleActuals },
      } as unknown as Partial<ToolCtx>);
      await logCycleActualsTool.run(ctx, { youTimeMin: 30, confirm: true });
    } finally {
      vi.useRealTimers();
    }
    expect(logCycleActuals.mock.calls[0][1].date).toBe(IST_DAY);
    expect(logCycleActuals.mock.calls[0][1].date).not.toBe(UTC_DAY);
  });
});

describe("a confirmation held across midnight", () => {
  it("commits log_tracker on the day its card showed", async () => {
    const log = vi.fn(
      async (
        _userId: string,
        _trackerId: string,
        _entry: { date: string },
      ) => ({
        date: IST_DAY,
        value: 4,
      }),
    );
    const ctx = ctxWith({
      trackers: {
        list: async () => [
          {
            id: "t-water",
            name: "Water",
            unit: "glasses",
            source: "manual",
            data: { counts: {} },
          },
        ],
        log,
      },
    } as unknown as Partial<ToolCtx>);

    const preview = await logTrackerTool.run(ctx, { name: "Water", delta: 1 });
    expect(preview.commitInput).toEqual({ date: IST_DAY });

    // The commit endpoint replays the frozen input, on a turn whose clock has
    // since rolled over.
    const nextDay = ctxWith({
      clock: { ...IST_PAST_MIDNIGHT, localTime: "2026-08-12 00:10" },
      trackers: (ctx as unknown as { trackers: unknown }).trackers,
    } as unknown as Partial<ToolCtx>);
    await logTrackerTool.run(nextDay, {
      ...(preview.commitInput as object),
      name: "Water",
      delta: 1,
      confirm: true,
    });

    expect(log.mock.calls[0][2].date).toBe(IST_DAY);
  });

  it("counts mark_watched towards the day its card showed", async () => {
    const updateProgress = vi.fn(
      async (
        _userId: string,
        _mediaId: string,
        _episodes: number[],
        _opts: { captureDay: string },
      ) => ({
        id: "m1",
        title: "Frieren",
        kind: "anime",
        meta: { episodes: 28 },
        watchedEpisodes: [5],
        completedAt: null,
      }),
    );
    const media = {
      id: "m1",
      title: "Frieren",
      kind: "anime",
      meta: { episodes: 28 },
      watchedEpisodes: [],
    };
    const ctx = ctxWith({
      trackedMedia: { listByUser: async () => [media], updateProgress },
      pursuits: { list: async () => [] },
      releaseSync: { syncFor: async () => {} },
    } as unknown as Partial<ToolCtx>);

    const preview = await markWatchedTool.run(ctx, {
      title: "Frieren",
      episodes: [5],
    });
    expect(preview.commitInput).toEqual({ captureDay: IST_DAY });

    const nextDay = ctxWith({
      clock: { ...IST_PAST_MIDNIGHT, localTime: "2026-08-12 00:10" },
      trackedMedia: { listByUser: async () => [media], updateProgress },
      pursuits: { list: async () => [] },
      releaseSync: { syncFor: async () => {} },
    } as unknown as Partial<ToolCtx>);
    await markWatchedTool.run(nextDay, {
      ...(preview.commitInput as object),
      title: "Frieren",
      episodes: [5],
      confirm: true,
    });

    expect(updateProgress.mock.calls[0][3]).toEqual({ captureDay: IST_DAY });
  });
});

describe("one operation decides the day once", () => {
  /**
   * The write and the refresh it announces have to name the same day. Reading
   * the clock again on the far side of the save is how they came apart: the
   * version lands on the day the save started and the app is sent to the day
   * it finished.
   */
  it("reports the day it wrote, even when the save crosses midnight", async () => {
    // 23:59 in Kolkata, with the save landing two minutes into the next day.
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 7, 10, 18, 29, 0));
    try {
      const appendVersion = vi.fn(
        async (_userId: string, _version: { validFrom: string }) => {
          vi.setSystemTime(Date.UTC(2026, 7, 10, 18, 31, 0));
          return {};
        },
      );
      const profile = {
        name: "Sam",
        location: { timezone: "Asia/Kolkata" },
        commitments: [
          {
            id: "c1",
            label: "Studio shift",
            type: "work",
            days: [1, 2, 3],
            start: "09:00",
            end: "17:00",
          },
        ],
        goals: [],
      };
      const ctx = ctxWith({
        clock: undefined,
        profile,
        profiles: {
          get: async () => profile,
          save: async (_userId: string, next: unknown) => next,
        },
        plans: { appendVersion },
      } as unknown as Partial<ToolCtx>);

      const out = await removeCommitmentTool.run(ctx, {
        label: "Studio shift",
        confirm: true,
      });

      expect(appendVersion.mock.calls[0]?.[1].validFrom).toBe("2026-08-10");
      expect(out.mutatedDate).toBe(appendVersion.mock.calls[0]?.[1].validFrom);
    } finally {
      vi.useRealTimers();
    }
  });
});
