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

describe("no sixth mutator can land without a bump", () => {
  // The hand-written cases above enumerate what exists TODAY; they cannot fail
  // for a method nobody has written yet. This reflects over the prototypes and
  // holds every FUTURE writer to the rule — the same instinct purge.test.ts
  // applies to the schema template literal, for the same reason: a second list
  // maintained by discipline drifts from the first.
  const methods = (ctor: { prototype: object }) =>
    Object.getOwnPropertyNames(ctor.prototype)
      .filter((n) => n !== "constructor")
      .map((name) => {
        const d = Object.getOwnPropertyDescriptor(ctor.prototype, name);
        return { name, body: String(d?.value ?? "") };
      })
      .filter(
        (m) => m.body.startsWith("function") || /^\w|^async/.test(m.body),
      );

  const all = () => [
    ...methods(ScheduleRepository).map((m) => ({ ...m, on: "Schedule" })),
    ...methods(OverrideRepository).map((m) => ({ ...m, on: "Override" })),
  ];

  /** Writes against the two tables the outbound feed is rendered from. Both
   *  addressing styles count: `DELETE override WHERE …` and the composite
   *  `DELETE type::record('override', …)`. */
  const writesPlanTables = (body: string) =>
    /(CREATE|UPSERT|DELETE)[\s\S]{0,160}?['(\s](schedule|override)\b/.test(
      body,
    );

  it("finds the methods (guards the reflection itself)", () => {
    const names = all().map((m) => m.name);
    expect(names).toContain("append");
    expect(names).toContain("upsert");
    expect(names).toContain("clearFrom");
    expect(names).toContain("byDate");
  });

  it("every method that writes schedule/override also bumps", () => {
    const offenders = all()
      .filter((m) => writesPlanTables(m.body))
      .filter((m) => !m.body.includes("bumped("))
      .map((m) => `${m.on}.${m.name}`);
    expect(offenders).toEqual([]);
  });

  it("finds all five known bumpers, so the filter is not vacuously passing", () => {
    expect(all().filter((m) => writesPlanTables(m.body))).toHaveLength(5);
  });

  it("reads do NOT bump — the rule is about writes, not traffic", () => {
    const reads = all().filter((m) => ["byDate", "byRange"].includes(m.name));
    expect(reads).toHaveLength(2);
    for (const r of reads) expect(r.body).not.toContain("bumped(");
  });
});

describe("resolve-time provenance never reaches a stored row", () => {
  // `origin` carries a DENORMALIZED calendar name. Persisting it pins a label
  // that outlives the source being renamed or deleted — and neither the source
  // delete nor the purge list reaches inside `schedule.blocks` or
  // `override.patch` to clean it up. It is also client-supplied on both
  // `ScheduleUpdateRequest` and `SaveOverrideRequest`, so without stripping, a
  // client could POST fabricated provenance and have Pendi render it as fact.
  const origin = { sources: [{ id: "cs_abc", name: "Work" }] };

  it("ScheduleRepository.append strips origin from every block", async () => {
    const { calls, handle } = recording();
    await new ScheduleRepository(handle as never).append("u1", {
      ...version,
      blocks: [
        {
          uid: "b1",
          title: "Standup",
          kind: "work",
          activityType: "other",
          rrule: "FREQ=DAILY",
          startLocal: "09:00",
          durationMin: 15,
          energyRequirement: 0.3,
          value: 0.5,
          recommendation: "",
          origin,
        },
      ],
    });
    expect(JSON.stringify(calls[0]?.params)).not.toContain("cs_abc");
    expect(JSON.stringify(calls[0]?.params)).not.toContain("Work");
  });

  it("OverrideRepository.upsert strips origin from the patch", async () => {
    const { calls, handle } = recording();
    await new OverrideRepository(handle as never).upsert("u1", {
      ...override,
      patch: { title: "Standup", origin },
    });
    expect(JSON.stringify(calls[0]?.params)).not.toContain("cs_abc");
    // The rest of the patch survives — this strips one field, not the payload.
    expect(JSON.stringify(calls[0]?.params)).toContain("Standup");
  });

  it("an override with no patch still writes null, not a crash", async () => {
    const { calls, handle } = recording();
    await new OverrideRepository(handle as never).upsert("u1", {
      ...override,
      op: "exclude",
    });
    expect(calls[0]?.params).toBeTruthy();
  });
});

describe("PlanConflictDecisionRepository", () => {
  it("upserts on the natural [user, key] id so answering twice replaces", async () => {
    const { calls, handle } = recording();
    await new PlanConflictDecisionRepository(handle as never).upsert("u1", {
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

describe("an imported uid can never reach a stored schedule version", () => {
  // The whole "Pendi never moves what it does not own" invariant rests on an
  // imported block being `recurring: false` — that is what makes `isFixedBlock`
  // true and `resolveDayConflicts` emit it verbatim. A `RecurringBlock` is
  // materialised with `recurring: true` by definition, so an `extcal-` uid in a
  // stored version comes back out MOBILE and the day resolver may relocate,
  // shrink or drop it. `applyOverride` and `removeOverride` both guard external
  // uids; this write boundary did not, and its input is client-supplied.
  const block = (uid: string) => ({
    uid,
    title: "Standup",
    kind: "work" as const,
    activityType: "other" as const,
    rrule: "FREQ=DAILY",
    startLocal: "09:00",
    durationMin: 15,
    energyRequirement: 0.3,
    value: 0.5,
    recommendation: "",
  });

  it("strips an imported block, keeping Pendi's own", async () => {
    const { calls, handle } = recording();
    await new ScheduleRepository(handle as never).append("u1", {
      ...version,
      blocks: [block("extcal-9f2a"), block("goal-run")],
    });
    const written = JSON.stringify(calls[0]?.params);
    expect(written).not.toContain("extcal-9f2a");
    expect(written).toContain("goal-run");
  });

  it("does not mistake a uid that merely mentions the prefix mid-string", async () => {
    const { calls, handle } = recording();
    await new ScheduleRepository(handle as never).append("u1", {
      ...version,
      blocks: [block("goal-extcal-reading")],
    });
    expect(JSON.stringify(calls[0]?.params)).toContain("goal-extcal-reading");
  });
});
