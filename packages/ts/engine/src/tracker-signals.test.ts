import { describe, expect, it } from "vitest";
import type { BalanceDay } from "@pendi/types";
import {
  balanceToCounts,
  bucketByDay,
  bucketDistinctByDay,
  foldSeries,
  localDayOf,
} from "./tracker-signals.js";

// The single highest bug-risk detail (per the plan): a UTC timestamp belongs to
// the user's LOCAL calendar day, decided by their getTimezoneOffset() (minutes
// UTC is AHEAD of local — -330 for UTC+5:30 IST, +480 for UTC-8 PST).
describe("localDayOf — timezone-boundary bucketing", () => {
  it("keeps a mid-day UTC instant on the same day everywhere", () => {
    expect(localDayOf("2026-07-15T12:00:00.000Z", -330)).toBe("2026-07-15");
    expect(localDayOf("2026-07-15T12:00:00.000Z", 480)).toBe("2026-07-15");
  });

  it("rolls a late-UTC instant FORWARD into the next local day for a +offset tz", () => {
    // 20:00Z on the 15th is 01:30 on the 16th in IST (UTC+5:30).
    expect(localDayOf("2026-07-15T20:00:00.000Z", -330)).toBe("2026-07-16");
  });

  it("rolls an early-UTC instant BACK into the previous local day for a -offset tz", () => {
    // 04:00Z on the 15th is 20:00 on the 14th in PST (UTC-8).
    expect(localDayOf("2026-07-15T04:00:00.000Z", 480)).toBe("2026-07-14");
  });

  it("tz=0 is a plain UTC-date slice", () => {
    expect(localDayOf("2026-07-15T23:59:59.000Z", 0)).toBe("2026-07-15");
  });
});

describe("bucketByDay", () => {
  it("sums occurrences into the correct local day across a boundary", () => {
    const out = bucketByDay(
      [
        { at: "2026-07-15T20:00:00.000Z" }, // → 07-16 in IST
        { at: "2026-07-15T21:00:00.000Z" }, // → 07-16 in IST
        { at: "2026-07-15T10:00:00.000Z" }, // → 07-15 in IST
      ],
      -330,
    );
    expect(out).toEqual({ "2026-07-15": 1, "2026-07-16": 2 });
  });

  it("honours an explicit value (minutes/episodes), defaulting to 1", () => {
    const out = bucketByDay(
      [
        { at: "2026-07-15T10:00:00.000Z", value: 30 },
        { at: "2026-07-15T11:00:00.000Z", value: 15 },
      ],
      0,
    );
    expect(out).toEqual({ "2026-07-15": 45 });
  });
});

describe("bucketDistinctByDay", () => {
  it("counts distinct keys per day (people talked to)", () => {
    const out = bucketDistinctByDay(
      [
        { at: "2026-07-15T09:00:00.000Z", key: "dm:a" },
        { at: "2026-07-15T10:00:00.000Z", key: "dm:a" }, // dup same person
        { at: "2026-07-15T11:00:00.000Z", key: "dm:b" },
      ],
      0,
    );
    expect(out).toEqual({ "2026-07-15": 2 });
  });
});

describe("foldSeries — composite/group aggregates", () => {
  const a = { "2026-07-14": 2, "2026-07-15": 0 };
  const b = { "2026-07-15": 3 };

  it("sum adds across sources and drops zeros (sparse)", () => {
    expect(foldSeries([a, b], "sum")).toEqual({
      "2026-07-14": 2,
      "2026-07-15": 3,
    });
  });

  it("single-source sum fast-path still drops zero days", () => {
    expect(foldSeries([a], "sum")).toEqual({ "2026-07-14": 2 });
  });

  it("any → presence: 1 when any source is positive that day", () => {
    expect(foldSeries([a, b], "any")).toEqual({
      "2026-07-14": 1,
      "2026-07-15": 1,
    });
  });

  it("distinct → how many sources were active that day", () => {
    expect(
      foldSeries([{ "2026-07-15": 5 }, { "2026-07-15": 1 }], "distinct"),
    ).toEqual({ "2026-07-15": 2 });
  });

  it("distinct ignores a source that was zero that day", () => {
    expect(foldSeries([a, b], "distinct")).toEqual({
      "2026-07-14": 1,
      "2026-07-15": 1,
    });
  });

  it("max → the peak source value that day", () => {
    expect(
      foldSeries([{ "2026-07-15": 5 }, { "2026-07-15": 9 }], "max"),
    ).toEqual({ "2026-07-15": 9 });
  });
});

describe("balanceToCounts — plan-signal mirror", () => {
  const day = (over: Partial<BalanceDay>): BalanceDay =>
    ({ date: "2026-07-15", ...over }) as BalanceDay;

  it("rounds a minute metric and drops non-positive days", () => {
    const out = balanceToCounts(
      [
        day({ balance: { movementMin: 42.6 } as BalanceDay["balance"] }),
        day({
          date: "2026-07-16",
          balance: { movementMin: 0 } as BalanceDay["balance"],
        }),
      ],
      "movementMin",
    );
    expect(out).toEqual({ "2026-07-15": 43 });
  });

  it("adherence scores ok/high quotas across the four tracked needs", () => {
    const out = balanceToCounts(
      [
        day({
          quota: {
            sleep: { state: "ok" },
            youTime: { state: "high" },
            social: { state: "low" },
            movement: { state: "ok" },
          } as unknown as BalanceDay["quota"],
        }),
      ],
      "adherence",
    );
    expect(out).toEqual({ "2026-07-15": 3 });
  });
});
