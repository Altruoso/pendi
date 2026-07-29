import { describe, expect, it } from "vitest";
import { PLAN_CONFLICT_UID_SEPARATOR, planConflictId } from "./index";

/**
 * `planConflictId` produces the PERSISTED `plan_conflict_decision.key`, so two
 * distinct clashes colliding on one id means one stored answer silently settles
 * both — the user stops being asked about a conflict they never resolved.
 *
 * Block uids are engine-generated slugs today, but `RecurringBlock.uid` and
 * `DayOverride.uid` are bare strings a client supplies, so the separator has to
 * survive a uid that contains it.
 */
describe("planConflictId", () => {
  it("is stable regardless of the order blocks were emitted in", () => {
    expect(planConflictId("double_booked", ["b", "a"])).toBe(
      planConflictId("double_booked", ["a", "b"]),
    );
  });

  it("distinguishes kinds over the same pair", () => {
    expect(planConflictId("double_booked", ["a", "b"])).not.toBe(
      planConflictId("suspected_duplicate", ["a", "b"]),
    );
  });

  it("cannot be collided by a uid containing the separator", () => {
    // The concrete attack: ["a|b", "c"] and ["a", "b|c"] both naively join to
    // "a|b|c". Escaping keeps them distinct.
    expect(planConflictId("double_booked", ["a|b", "c"])).not.toBe(
      planConflictId("double_booked", ["a", "b|c"]),
    );
  });

  it("cannot be collided through the escape character either", () => {
    // `%` must be escaped first, or "%7C" as a literal uid would decode into a
    // separator and reopen the same hole one level down.
    expect(planConflictId("double_booked", ["a%7Cb", "c"])).not.toBe(
      planConflictId("double_booked", ["a|b", "c"]),
    );
  });

  it("is deterministic across calls — it becomes a stored key", () => {
    const a = planConflictId("suspected_duplicate", ["extcal-9f", "extcal-1a"]);
    const b = planConflictId("suspected_duplicate", ["extcal-1a", "extcal-9f"]);
    expect(a).toBe(b);
    expect(a).toContain(PLAN_CONFLICT_UID_SEPARATOR);
  });

  it("reads legibly for ordinary slug uids", () => {
    expect(planConflictId("double_booked", ["goal-run", "commit-work-0"])).toBe(
      "double_booked:commit-work-0|goal-run",
    );
  });
});
