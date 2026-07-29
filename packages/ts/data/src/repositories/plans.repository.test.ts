import { describe, expect, it } from "vitest";
import {
  OverrideRepository,
  PlanConflictDecisionRepository,
  ScheduleRepository,
} from "./plans.repository";

/**
 * The completeness proof for feed-cache invalidation.
 *
 * The outbound calendar feed is rendered from `schedule` + `override` and
 * nothing else, so every write to either table must advance the user's calendar
 * revision — that is what busts the render cache (on every replica, not just the
 * one that took the write) and moves DTSTAMP / LAST-MODIFIED / SEQUENCE forward.
 *
 * The bump lives at the REPOSITORY layer precisely because the service layer is
 * not the chokepoint: `profile.controller.ts` appends a base version on every
 * profile save, and the exam planner appends through a ports object — neither
 * goes anywhere near `PlansService`. So this file enumerates the five mutating
 * methods and asserts each one bumps.
 *
 * If a sixth mutator is ever added without a bump, the symptom is a user editing
 * their day and their subscribed calendar quietly not changing for five minutes.
 * That is invisible in review and miserable to debug, which is why it is pinned
 * here rather than left to discipline.
 */

interface Call {
  sql: string;
  params: Record<string, unknown>;
}

function recording() {
  const calls: Call[] = [];
  const db = {
    query: async (sql: string, params: Record<string, unknown> = {}) => {
      calls.push({ sql, params });
      return [[]];
    },
  };
  return { calls, handle: { getDb: () => db as never } };
}

/** Did this method advance the calendar revision? */
const bumped = (calls: Call[]) =>
  calls.some(
    (c) =>
      c.sql.includes("calendar_feed") &&
      c.sql.includes("revision = (revision ?? 0) + 1"),
  );

const version = {
  id: "v1",
  priority: 0,
  validFrom: "2026-07-01",
  validUntil: null,
  blocks: [],
  source: "user" as const,
  createdAt: "2026-07-01T00:00:00.000Z",
};

const override = {
  id: "o1",
  date: "2026-07-20",
  uid: "b1",
  op: "modify" as const,
  source: "user" as const,
  createdAt: "2026-07-20T00:00:00.000Z",
};

describe("every schedule/override write bumps the calendar revision", () => {
  it("ScheduleRepository.append", async () => {
    const { calls, handle } = recording();
    await new ScheduleRepository(handle as never).append("u1", version);
    expect(bumped(calls)).toBe(true);
  });

  it("ScheduleRepository.clearByUser", async () => {
    const { calls, handle } = recording();
    await new ScheduleRepository(handle as never).clearByUser("u1");
    expect(bumped(calls)).toBe(true);
  });

  it("OverrideRepository.upsert", async () => {
    const { calls, handle } = recording();
    await new OverrideRepository(handle as never).upsert("u1", override);
    expect(bumped(calls)).toBe(true);
  });

  it("OverrideRepository.remove", async () => {
    const { calls, handle } = recording();
    await new OverrideRepository(handle as never).remove(
      "u1",
      "2026-07-20",
      "b1",
    );
    expect(bumped(calls)).toBe(true);
  });

  it("OverrideRepository.clearFrom", async () => {
    const { calls, handle } = recording();
    await new OverrideRepository(handle as never).clearFrom("u1", "2026-07-20");
    expect(bumped(calls)).toBe(true);
  });

  it("the bump is charged to the WRITING user, not a stray id", async () => {
    const { calls, handle } = recording();
    await new OverrideRepository(handle as never).upsert("u42", override);
    const bump = calls.find((c) => c.sql.includes("calendar_feed"));
    expect(bump?.params.uid).toBe("u42");
  });

  it("reads do NOT bump — a fetch is not a change", async () => {
    const { calls, handle } = recording();
    await new OverrideRepository(handle as never).byDate("u1", "2026-07-20");
    expect(bumped(calls)).toBe(false);
  });
});

describe("a failed bump never fails the plan edit", () => {
  it("swallows the bump error and still completes the write", async () => {
    const calls: Call[] = [];
    const db = {
      query: async (sql: string, params: Record<string, unknown> = {}) => {
        calls.push({ sql, params });
        // Only the bump explodes; the override write itself succeeds.
        if (sql.includes("calendar_feed")) throw new Error("surreal down");
        return [[]];
      },
    };
    const handle = { getDb: () => db as never };
    await expect(
      new OverrideRepository(handle as never).upsert("u1", override),
    ).resolves.toBeUndefined();
    // It genuinely attempted the bump — the swallow is not hiding a missing call.
    expect(calls.some((c) => c.sql.includes("calendar_feed"))).toBe(true);
  });
});

describe("PlanConflictDecisionRepository", () => {
  it("upserts on the natural [user, key] id so answering twice replaces", async () => {
    const { calls, handle } = recording();
    await new PlanConflictDecisionRepository(handle as never).upsert("u1", {
      id: "k",
      key: "double_booked:a|b",
      resolution: "accepted",
      createdAt: "2026-07-20T00:00:00.000Z",
    });
    expect(calls[0]?.sql).toContain("UPSERT");
    expect(calls[0]?.sql).toContain(
      "type::record('plan_conflict_decision', [$uid, $key])",
    );
    expect(calls[0]?.params.key).toBe("double_booked:a|b");
  });

  it("scopes reads to the user", async () => {
    const { calls, handle } = recording();
    await new PlanConflictDecisionRepository(handle as never).byUser("u1");
    expect(calls[0]?.sql).toContain("user = $uid");
    expect(calls[0]?.params.uid).toBe("u1");
  });

  it("removes by the same natural id, so undo actually finds the row", async () => {
    const { calls, handle } = recording();
    await new PlanConflictDecisionRepository(handle as never).remove(
      "u1",
      "k1",
    );
    expect(calls[0]?.sql).toContain("DELETE");
    expect(calls[0]?.sql).toContain(
      "type::record('plan_conflict_decision', [$uid, $key])",
    );
  });
});
