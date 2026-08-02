import { describe, expect, it } from "vitest";
import {
  AvailabilityMark,
  type ClockWindow,
  ClearAvailabilityMarksRequest,
  DeleteAvailabilityMarkRequest,
  isOrderedClockWindow,
  mergeClockWindows,
  SaveAvailabilityMarkRequest,
  SavedAvailabilityMark,
} from "./index.js";

/**
 * The merge rule is the whole contract of multi-window availability, and it is
 * enforced in two places that must never disagree: the server (canonical, on
 * every write) and the graph (optimistic, so a drag paints the merged shape
 * before the round trip). They share ONE implementation — this file is what
 * makes that implementation safe to share.
 *
 * So this does not check a handful of hand-picked pairs. It states the
 * PROPERTIES the result must have for ANY input, and hammers them with
 * pseudo-random days: sorted, pairwise disjoint AND non-touching, idempotent,
 * order-independent, and covering exactly the minutes the input covered — no
 * minute invented, none lost. A hand-picked case proves a merge; a property
 * proves the merge.
 */

// ── Minute-level ground truth (the tests' own model, not the code's) ─────────

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const toClock = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Every minute a set of half-open windows covers. This is the invariant the
 *  merge must preserve; it is computed independently of the implementation. */
function coveredMinutes(windows: readonly ClockWindow[]): Set<number> {
  const out = new Set<number>();
  for (const w of windows) {
    for (let m = toMin(w.start); m < toMin(w.end); m++) out.add(m);
  }
  return out;
}

/** A deterministic LCG — random enough to find edges, reproducible enough to
 *  debug. Seeded per test so a failure is the same failure tomorrow. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/** A day of windows, biased hard towards collisions: a small minute vocabulary
 *  and short spans, so touching/nested/identical cases turn up constantly
 *  rather than once in a thousand draws. */
function randomDay(next: () => number): ClockWindow[] {
  const n = Math.floor(next() * 6); // 0–5 windows, including the empty day
  const out: ClockWindow[] = [];
  for (let i = 0; i < n; i++) {
    // 15-minute grid over a 6-hour band: plenty of exact-touch collisions.
    const start = Math.floor(next() * 24) * 15 + 540;
    const span = Math.floor(next() * 5) * 15; // includes 0 — a covered-nothing window
    out.push({ start: toClock(start), end: toClock(start + span) });
  }
  return out;
}

function shuffle(windows: ClockWindow[], next: () => number): ClockWindow[] {
  const a = [...windows];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ── The properties ───────────────────────────────────────────────────────────

const CASES = 2000;

describe("mergeClockWindows holds its properties over random days", () => {
  it("returns windows sorted by start", () => {
    const next = rng(1);
    for (let i = 0; i < CASES; i++) {
      const merged = mergeClockWindows(randomDay(next));
      for (let k = 1; k < merged.length; k++) {
        expect(merged[k - 1].start < merged[k].start).toBe(true);
      }
    }
  });

  it("returns windows that neither overlap nor touch", () => {
    const next = rng(2);
    for (let i = 0; i < CASES; i++) {
      const merged = mergeClockWindows(randomDay(next));
      for (let k = 1; k < merged.length; k++) {
        // Strictly greater: equal would be two bars sharing a seam, which the
        // product decision says is one bar.
        expect(merged[k].start > merged[k - 1].end).toBe(true);
      }
    }
  });

  it("returns only windows that cover time", () => {
    const next = rng(3);
    for (let i = 0; i < CASES; i++) {
      for (const w of mergeClockWindows(randomDay(next))) {
        expect(isOrderedClockWindow(w)).toBe(true);
      }
    }
  });

  it("preserves the covered minutes exactly — none gained, none lost", () => {
    const next = rng(4);
    for (let i = 0; i < CASES; i++) {
      const day = randomDay(next);
      const before = coveredMinutes(day);
      const after = coveredMinutes(mergeClockWindows(day));
      expect([...after].sort((a, b) => a - b)).toEqual(
        [...before].sort((a, b) => a - b),
      );
    }
  });

  it("is idempotent — merging the merge changes nothing", () => {
    const next = rng(5);
    for (let i = 0; i < CASES; i++) {
      const once = mergeClockWindows(randomDay(next));
      expect(mergeClockWindows(once)).toEqual(once);
    }
  });

  it("does not depend on the order the windows arrive in", () => {
    const next = rng(6);
    for (let i = 0; i < CASES; i++) {
      const day = randomDay(next);
      expect(mergeClockWindows(shuffle(day, next))).toEqual(
        mergeClockWindows(day),
      );
    }
  });

  it("invents no times — every bound came from the input", () => {
    const next = rng(7);
    for (let i = 0; i < CASES; i++) {
      const day = randomDay(next);
      const starts = new Set(day.map((w) => w.start));
      const ends = new Set(day.map((w) => w.end));
      for (const w of mergeClockWindows(day)) {
        expect(starts.has(w.start)).toBe(true);
        expect(ends.has(w.end)).toBe(true);
      }
    }
  });

  it("never mutates its input", () => {
    const day = [
      { start: "09:00", end: "12:00" },
      { start: "11:00", end: "14:00" },
    ];
    const copy = day.map((w) => ({ ...w }));
    mergeClockWindows(day);
    expect(day).toEqual(copy);
  });
});

describe("mergeClockWindows: the boundaries, named", () => {
  it("merges overlapping windows into one", () => {
    expect(
      mergeClockWindows([
        { start: "09:00", end: "12:00" },
        { start: "11:00", end: "14:00" },
      ]),
    ).toEqual([{ start: "09:00", end: "14:00" }]);
  });

  it("merges exactly touching windows — no seam survives", () => {
    expect(
      mergeClockWindows([
        { start: "09:00", end: "12:00" },
        { start: "12:00", end: "14:00" },
      ]),
    ).toEqual([{ start: "09:00", end: "14:00" }]);
  });

  it("keeps a one-minute gap as two windows", () => {
    expect(
      mergeClockWindows([
        { start: "09:00", end: "12:00" },
        { start: "12:01", end: "14:00" },
      ]),
    ).toEqual([
      { start: "09:00", end: "12:00" },
      { start: "12:01", end: "14:00" },
    ]);
  });

  it("swallows a window entirely inside another", () => {
    expect(
      mergeClockWindows([
        { start: "09:00", end: "18:00" },
        { start: "11:00", end: "12:00" },
      ]),
    ).toEqual([{ start: "09:00", end: "18:00" }]);
  });

  it("collapses identical windows", () => {
    expect(
      mergeClockWindows([
        { start: "09:00", end: "12:00" },
        { start: "09:00", end: "12:00" },
        { start: "09:00", end: "12:00" },
      ]),
    ).toEqual([{ start: "09:00", end: "12:00" }]);
  });

  it("keeps a single-minute window", () => {
    expect(mergeClockWindows([{ start: "09:00", end: "09:01" }])).toEqual([
      { start: "09:00", end: "09:01" },
    ]);
  });

  it("merges a single-minute window into its neighbour when they touch", () => {
    expect(
      mergeClockWindows([
        { start: "09:00", end: "09:01" },
        { start: "09:01", end: "09:02" },
      ]),
    ).toEqual([{ start: "09:00", end: "09:02" }]);
  });

  it("drops windows that cover nothing, backwards or empty", () => {
    expect(
      mergeClockWindows([
        { start: "12:00", end: "12:00" },
        { start: "14:00", end: "09:00" },
      ]),
    ).toEqual([]);
    // …and a covers-nothing window cannot bridge a real gap either.
    expect(
      mergeClockWindows([
        { start: "09:00", end: "10:00" },
        { start: "10:30", end: "10:30" },
        { start: "11:00", end: "12:00" },
      ]),
    ).toEqual([
      { start: "09:00", end: "10:00" },
      { start: "11:00", end: "12:00" },
    ]);
  });

  it("handles the empty day", () => {
    expect(mergeClockWindows([])).toEqual([]);
  });

  it("spans midnight-to-midnight without special-casing", () => {
    expect(
      mergeClockWindows([
        { start: "00:00", end: "12:00" },
        { start: "12:00", end: "23:59" },
      ]),
    ).toEqual([{ start: "00:00", end: "23:59" }]);
  });
});

// ── The shapes ───────────────────────────────────────────────────────────────

describe("the availability-mark schemas", () => {
  it("keeps `id` optional on AvailabilityMark, so computed segments still parse", () => {
    // The computed free-time layer reuses this shape for segments nobody drew.
    // If `id` were required, every one of those construction sites would break.
    expect(
      AvailabilityMark.parse({
        user: "u1",
        date: "2026-08-01",
        start: "09:00",
        end: "12:00",
      }).id,
    ).toBeUndefined();
  });

  it("requires `id` on a mark the server persisted", () => {
    expect(() =>
      SavedAvailabilityMark.parse({
        user: "u1",
        date: "2026-08-01",
        start: "09:00",
        end: "12:00",
      }),
    ).toThrow();
    expect(
      SavedAvailabilityMark.parse({
        id: "abc",
        user: "u1",
        date: "2026-08-01",
        start: "09:00",
        end: "12:00",
      }).id,
    ).toBe("abc");
  });

  it("treats a legacy composite id as an ordinary opaque string", () => {
    // Rows written before multi-window support hand back "<user>:<date>".
    // Nothing about the shape may object to that.
    expect(
      SavedAvailabilityMark.parse({
        id: "u1:2026-08-01",
        user: "u1",
        date: "2026-08-01",
        start: "09:00",
        end: "12:00",
      }).id,
    ).toBe("u1:2026-08-01");
  });

  it("accepts a save with or without an id", () => {
    expect(
      SaveAvailabilityMarkRequest.parse({
        date: "2026-08-01",
        start: "09:00",
        end: "12:00",
      }).id,
    ).toBeUndefined();
    expect(
      SaveAvailabilityMarkRequest.parse({
        id: "w1",
        date: "2026-08-01",
        start: "09:00",
        end: "12:00",
      }).id,
    ).toBe("w1");
  });

  it("refuses the empty id in EVERY schema that carries one", () => {
    // No half of one contract may disagree about what an id is. While save
    // accepted `""`, a server had to choose for itself whether that meant
    // "create" or "edit the window called ''" — and the repository chose both,
    // in adjacent lines. The response schema is the same hazard pointing the
    // other way: an `id: ""` row that parsed would render a bar the delete DTO
    // then refuses to address — visible, and undeletable.
    //
    // Enumerated rather than sampled: these are every schema in the file with
    // an `id`, so adding a fourth without deciding this fails here.
    const emptyId: Array<[string, () => unknown]> = [
      [
        "SaveAvailabilityMarkRequest",
        () =>
          SaveAvailabilityMarkRequest.parse({
            id: "",
            date: "2026-08-01",
            start: "09:00",
            end: "12:00",
          }),
      ],
      [
        "DeleteAvailabilityMarkRequest",
        () => DeleteAvailabilityMarkRequest.parse({ id: "" }),
      ],
      [
        "SavedAvailabilityMark",
        () =>
          SavedAvailabilityMark.parse({
            id: "",
            user: "u1",
            date: "2026-08-01",
            start: "09:00",
            end: "12:00",
          }),
      ],
    ];
    for (const [name, parse] of emptyId) {
      expect(parse, `${name} must refuse an empty id`).toThrow();
    }
    // …and the one schema whose id is genuinely optional says ABSENT, never "".
    expect(() =>
      AvailabilityMark.parse({
        id: "",
        user: "u1",
        date: "2026-08-01",
        start: "09:00",
        end: "12:00",
      }),
    ).toThrow();
  });

  it("still refuses a save whose end is not after its start", () => {
    for (const [start, end] of [
      ["12:00", "09:00"],
      ["12:00", "12:00"],
    ]) {
      expect(() =>
        SaveAvailabilityMarkRequest.parse({ date: "2026-08-01", start, end }),
      ).toThrow();
    }
  });

  it("validates the delete DTOs", () => {
    expect(DeleteAvailabilityMarkRequest.parse({ id: "w1" }).id).toBe("w1");
    expect(() => DeleteAvailabilityMarkRequest.parse({ id: "" })).toThrow();
    expect(
      ClearAvailabilityMarksRequest.parse({ date: "2026-08-01" }).date,
    ).toBe("2026-08-01");
    expect(() =>
      ClearAvailabilityMarksRequest.parse({ date: "nope" }),
    ).toThrow();
  });
});
