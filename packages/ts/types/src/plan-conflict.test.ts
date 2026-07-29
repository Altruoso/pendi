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

  it("is INJECTIVE over an alphabet of every metacharacter", () => {
    // The strong form, not hand-picked cases: this value is a persisted key, so
    // any collision at all means one stored decision silently settles two
    // different clashes. The alphabet is every character the escaping touches,
    // plus ordinary ones to build the `a|b` shapes that break a naive join.
    const alphabet = ["a", "b", "%", "|", "7", "C"];
    const words: string[] = [""];
    for (let len = 0; len < 3; len++) {
      for (const w of [...words]) {
        if (w.length === len) for (const c of alphabet) words.push(w + c);
      }
    }

    // UNORDERED pairs only: the id sorts its input, so [a,b] and [b,a] are the
    // same clash and are SUPPOSED to produce the same key. Any other collision
    // is the defect.
    const seen = new Map<string, string>();
    let collisions = 0;
    for (let i = 0; i < words.length; i++) {
      for (let j = i; j < words.length; j++) {
        const a = words[i] as string;
        const b = words[j] as string;
        const id = planConflictId("double_booked", [a, b]);
        const pair = `${a} ${b}`;
        const prior = seen.get(id);
        if (prior !== undefined && prior !== pair) collisions++;
        seen.set(id, pair);
      }
    }

    expect(collisions).toBe(0);
    // Guards the generator itself — a broken one would pass vacuously.
    expect(words).toHaveLength(259);
    expect(seen.size).toBe((words.length * (words.length + 1)) / 2);
  });

  it("orders the id the same way a caller sorts blockUids (raw)", () => {
    // `PlanConflict.blockUids` is documented as sorted, and callers sort raw.
    // Sorting the ESCAPED forms instead would order ["a|","ab"] differently, so
    // the array and the id would disagree about the canonical order and every
    // caller would have to re-derive it a second, different way.
    const uids = ["a|", "ab"];
    const escaped = [...uids]
      .sort()
      .map((u) => u.replaceAll("%", "%25").replaceAll("|", "%7C"));
    expect(planConflictId("double_booked", uids)).toBe(
      `double_booked:${escaped.join("|")}`,
    );
  });

  it("is deterministic across calls — it becomes a stored key", () => {
    const a = planConflictId("suspected_duplicate", ["extcal-9f", "extcal-1a"]);
    const b = planConflictId("suspected_duplicate", ["extcal-1a", "extcal-9f"]);
    expect(a).toBe(b);
    expect(a).toContain(PLAN_CONFLICT_UID_SEPARATOR);
  });

  it("reads legibly for ordinary slug uids", () => {
    // A golden test on a PERSISTED wire format: if this string ever changes,
    // every decision a user has already made stops matching.
    expect(planConflictId("double_booked", ["goal-run", "commit-work-0"])).toBe(
      "double_booked:commit-work-0|goal-run",
    );
  });
});
