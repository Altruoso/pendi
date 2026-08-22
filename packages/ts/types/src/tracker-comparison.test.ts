import { describe, expect, it } from "vitest";
import {
  AcceptComparisonRequest,
  BindComparisonTrackerRequest,
  ComparisonAxis,
  ComparisonBand,
  ComparisonMember,
  ComparisonMemberKind,
  ComparisonMemberSeries,
  ComparisonSeriesResponse,
  CreateComparisonRequest,
  InviteToComparisonRequest,
  TrackerComparison,
  isComparisonParticipant,
  isComparisonWatcher,
  memberCriterion,
  sameUnit,
} from "./index";

/**
 * The back-compat proof for comparison watchers: a member row written before
 * watchers existed reads as a `participant`, everywhere, forever.
 *
 * `ComparisonMember.kind` is DEFAULTED rather than optional — a deliberate
 * departure from AI.md's "use `.optional()` for a new field on an existing
 * entity", because an optional field lets the API omit `kind` entirely and
 * every watcher renders as a participant on every client, silently.
 */

const legacyMemberJson = {
  user: { id: "u1", name: "Sam Lee", email: "sam@example.com" },
  status: "accepted",
  role: "member",
  joinedAt: "2026-08-01T00:00:00.000Z",
  hasBound: true,
} as const;

describe("ComparisonMemberKind — absent means participant", () => {
  it("fills in `participant` for a member payload that predates watchers", () => {
    const parsed = ComparisonMember.parse(legacyMemberJson);
    expect(parsed.kind).toBe("participant");
    // REQUIRED on the output type: no consumer has an absent case, so no two
    // surfaces can interpret one differently.
    expect(Object.hasOwn(parsed, "kind")).toBe(true);
  });

  it("keeps an explicit kind, both ways round", () => {
    expect(
      ComparisonMember.parse({ ...legacyMemberJson, kind: "watcher" }).kind,
    ).toBe("watcher");
    expect(
      ComparisonMember.parse({ ...legacyMemberJson, kind: "participant" }).kind,
    ).toBe("participant");
  });

  it("refuses a kind outside the enum rather than coercing it", () => {
    expect(() =>
      ComparisonMember.parse({ ...legacyMemberJson, kind: "lurker" }),
    ).toThrow();
  });

  it("defaults every member of a whole comparison a legacy API would send", () => {
    const parsed = TrackerComparison.parse({
      id: "c1",
      scope: "friend",
      owner: "u1",
      name: "Water",
      createdAt: "2026-08-01T00:00:00.000Z",
      members: [
        legacyMemberJson,
        {
          ...legacyMemberJson,
          user: { id: "u2", name: "Ada Lee", email: "ada@example.com" },
          status: "pending",
          hasBound: false,
        },
      ],
    });
    // `kind` is orthogonal to `status`, so nothing may make the default
    // conditional on where somebody stands.
    expect(parsed.members.map((m) => m.kind)).toEqual([
      "participant",
      "participant",
    ]);
  });
});

describe("isComparisonParticipant / isComparisonWatcher", () => {
  /**
   * Hand-written, never derived from the implementation's own expression: a
   * table computed as `k !== "watcher"` is a tautology that auto-blesses every
   * future enum value while looking exactly like coverage. Typed as a TOTAL
   * `Record`, so adding an option to {@link ComparisonMemberKind} fails `tsc`
   * here until somebody decides which side of the series it falls on.
   */
  const EXPECTED_PARTICIPANT: Record<ComparisonMemberKind, boolean> = {
    participant: true,
    watcher: false,
  };

  /** Includes the two a stored row reaches these with: `undefined` from an
   *  absent column, `null` from the database layer. */
  const cases: Array<[ComparisonMemberKind | undefined | null, boolean]> = [
    [undefined, true],
    [null, true],
    ...ComparisonMemberKind.options.map(
      (k): [ComparisonMemberKind, boolean] => [k, EXPECTED_PARTICIPANT[k]],
    ),
  ];

  it.each(cases)("reads %s as participant=%s", (kind, expected) => {
    expect(isComparisonParticipant(kind)).toBe(expected);
  });

  it("is total and exactly complementary — never both, never neither", () => {
    for (const [kind] of cases) {
      expect(isComparisonWatcher(kind)).toBe(!isComparisonParticipant(kind));
    }
  });

  it("has a decided row for every kind the enum declares", () => {
    expect(Object.keys(EXPECTED_PARTICIPANT).sort()).toEqual(
      [...ComparisonMemberKind.options].sort(),
    );
  });

  it("actually separates the options rather than returning a constant", () => {
    expect(
      new Set(ComparisonMemberKind.options.map(isComparisonWatcher)).size,
    ).toBe(2);
  });

  it("treats an unrecognised kind as a participant, which is the safe side", () => {
    // Fail toward INCLUSION: a future kind read by old code is counted, never
    // dropped from the series it is contributing to.
    const rogue = "lurker" as unknown as ComparisonMemberKind;
    expect(isComparisonParticipant(rogue)).toBe(true);
    expect(isComparisonWatcher(rogue)).toBe(false);
  });
});

describe("the request shapes that make watchers reachable", () => {
  it("lets somebody accept with no tracker at all — the watcher's door", () => {
    expect(AcceptComparisonRequest.parse({})).toEqual({});
    expect(AcceptComparisonRequest.parse({ trackerId: "t1" }).trackerId).toBe(
      "t1",
    );
  });

  it("still cannot spell `unbind`", () => {
    // A participant may not quietly stop contributing while carrying on
    // watching, and it is closed STRUCTURALLY rather than by a service rule
    // somebody could forget.
    expect(() => BindComparisonTrackerRequest.parse({})).toThrow();
  });

  it("leaves `inviteAs` absent rather than defaulting it", () => {
    // Optional, unlike the wire field, and deliberately: the service is the
    // only reader, so the absent case is decided in exactly one place.
    expect(
      CreateComparisonRequest.parse({
        scope: "friend",
        audienceId: "u2",
        name: "Water",
        trackerId: "t1",
      }).inviteAs,
    ).toBeUndefined();
    expect(
      InviteToComparisonRequest.parse({ userIds: ["u2"] }).inviteAs,
    ).toBeUndefined();
    expect(
      InviteToComparisonRequest.parse({ userIds: ["u2"], inviteAs: "watcher" })
        .inviteAs,
    ).toBe("watcher");
  });
});

/**
 * The back-compat proof for per-member completion criteria.
 * `ComparisonBand.axis` is DEFAULTED — the one addition that changes an
 * inferred OUTPUT type — while the two new series fields are `.optional()` for
 * the opposite reason: "the shared one" is a guess about a member's unit, and a
 * default would have every legacy row asserting it. `memberCriterion` never
 * invents a denominator: a goal comes only from a target somebody set, in the
 * unit they set it in.
 */

const legacySeriesJson = {
  userId: "u1",
  counts: { "2026-08-01": 8, "2026-08-02": 12 },
  typical: 10,
  total: 20,
  aboveAxis: false,
} as const;

const legacyBandJson = {
  center: 12,
  low: 10,
  high: 14,
  axisMax: 15.4,
  hasOutliers: true,
} as const;

describe("ComparisonBand.axis — absent means value", () => {
  it("reads a band that predates fraction mode as exactly what it meant", () => {
    const parsed = ComparisonBand.parse(legacyBandJson);
    expect(parsed.axis).toBe("value");
    expect(Object.hasOwn(parsed, "axis")).toBe(true);
    expect(parsed).toEqual({ ...legacyBandJson, axis: "value" });
  });

  it("keeps an explicit axis, both ways round, and refuses a third", () => {
    for (const axis of ComparisonAxis.options) {
      expect(ComparisonBand.parse({ ...legacyBandJson, axis }).axis).toBe(axis);
    }
    expect(() =>
      ComparisonBand.parse({ ...legacyBandJson, axis: "percent" }),
    ).toThrow();
  });

  it("separates the two options rather than collapsing them", () => {
    expect(new Set(ComparisonAxis.options).size).toBe(2);
  });
});

describe("ComparisonMemberSeries — the two new fields are additive", () => {
  it("parses a series written before criteria existed, gaining nothing", () => {
    const parsed = ComparisonMemberSeries.parse(legacySeriesJson);
    expect(parsed).toEqual(legacySeriesJson);
    expect(Object.hasOwn(parsed, "unit")).toBe(false);
    expect(Object.hasOwn(parsed, "goal")).toBe(false);
  });

  it("carries a member's own criterion when the server resolved one", () => {
    const parsed = ComparisonMemberSeries.parse({
      ...legacySeriesJson,
      unit: "litres",
      goal: 8,
    });
    expect(parsed.unit).toBe("litres");
    expect(parsed.goal).toBe(8);
  });

  it("refuses a goal that cannot be a denominator", () => {
    // An abstinence goal is real and is spelled ABSENT rather than 0, so
    // nothing downstream can divide by it.
    for (const goal of [0, -1, -0.5]) {
      expect(() =>
        ComparisonMemberSeries.parse({ ...legacySeriesJson, goal }),
      ).toThrow();
    }
    expect(
      ComparisonMemberSeries.parse({ ...legacySeriesJson, goal: 0.5 }).goal,
    ).toBe(0.5);
  });

  it("holds a member's unit to the same budget as the tracker it came from", () => {
    expect(
      ComparisonMemberSeries.parse({
        ...legacySeriesJson,
        unit: "x".repeat(24),
      }).unit,
    ).toHaveLength(24);
    expect(() =>
      ComparisonMemberSeries.parse({
        ...legacySeriesJson,
        unit: "x".repeat(25),
      }),
    ).toThrow();
  });
});

describe("ComparisonSeriesResponse — a whole legacy payload still lands", () => {
  const legacyResponseJson = {
    comparison: {
      id: "c1",
      scope: "friend",
      owner: "u1",
      name: "Water",
      unit: "cups",
      target: 12,
      createdAt: "2026-08-01T00:00:00.000Z",
      members: [legacyMemberJson],
    },
    from: "2026-08-01",
    to: "2026-08-14",
    series: [legacySeriesJson],
    band: legacyBandJson,
    outlierPoints: [{ userId: "u1", day: "2026-08-03", value: 40 }],
  } as const;

  it("parses end to end, defaulting only what has an unambiguous meaning", () => {
    const parsed = ComparisonSeriesResponse.parse(legacyResponseJson);
    expect(parsed.band.axis).toBe("value");
    expect(parsed.comparison.members[0].kind).toBe("participant");
    expect(parsed.series[0].unit).toBeUndefined();
    expect(parsed.series[0].goal).toBeUndefined();
    // The renderer divides; the raw value on an outlier point is untouched in
    // either mode.
    expect(parsed.outlierPoints[0].value).toBe(40);
  });

  it("parses a fraction-mode payload with mixed units in one response", () => {
    const parsed = ComparisonSeriesResponse.parse({
      ...legacyResponseJson,
      series: [
        { ...legacySeriesJson, unit: "cups", goal: 12 },
        {
          ...legacySeriesJson,
          userId: "u2",
          unit: "litres",
          goal: 8,
        },
      ],
      band: {
        ...legacyBandJson,
        center: 1,
        low: 0.8,
        high: 1.1,
        axisMax: 1.25,
        axis: "fraction",
      },
    });
    expect(parsed.band.axis).toBe("fraction");
    expect(parsed.series.map((s) => [s.unit, s.goal])).toEqual([
      ["cups", 12],
      ["litres", 8],
    ]);
  });
});

describe("sameUnit", () => {
  /** Hand-written rather than derived from the implementation's own
   *  expression. */
  const cases: Array<[string | undefined, string | undefined, boolean]> = [
    ["cups", "cups", true],
    ["Cups", "cups", true],
    [" cups ", "CUPS", true],
    ["cups", "litres", false],
    ["l", "litres", false], // no abbreviation table, and guessing is worse
    [undefined, "cups", true], // never said, so never contradicted
    ["cups", undefined, true],
    [undefined, undefined, true],
    ["", "cups", true], // blank names nothing, so it is absent
    ["   ", "cups", true],
    ["cups", "", true],
  ];

  it.each(cases)("reads %s against %s as %s", (a, b, expected) => {
    expect(sameUnit(a, b)).toBe(expected);
  });

  it("is symmetric, which the fallback rule depends on", () => {
    for (const [a, b] of cases) {
      expect(sameUnit(a, b)).toBe(sameUnit(b, a));
    }
  });

  it("actually separates units rather than returning a constant", () => {
    expect(new Set(cases.map(([a, b]) => sameUnit(a, b))).size).toBe(2);
  });
});

describe("memberCriterion", () => {
  /**
   * Hand-written rather than restated from the implementation: the failure this
   * guards is a fallback applying where the units disagree, which reads
   * correctly in code and prints "3 of 12 litres" on somebody's row.
   */
  const cases: Array<
    [
      string,
      { unit?: string; target?: number } | null,
      { unit?: string; target?: number },
      { unit?: string; goal?: number },
    ]
  > = [
    [
      "a member's own target wins outright, in their own unit",
      { unit: "litres", target: 8 },
      { unit: "cups", target: 12 },
      { unit: "litres", goal: 8 },
    ],
    [
      "…and wins even where the units DO agree",
      { unit: "cups", target: 20 },
      { unit: "cups", target: 12 },
      { unit: "cups", goal: 20 },
    ],
    [
      "a target of zero is a real goal and NOT a denominator",
      { unit: "cigarettes", target: 0 },
      { unit: "cigarettes", target: 12 },
      { unit: "cigarettes" },
    ],
    [
      "the shared default applies where the units agree",
      { unit: "cups" },
      { unit: "cups", target: 12 },
      { unit: "cups", goal: 12 },
    ],
    [
      "…case and whitespace do not stand between somebody and it",
      { unit: " Cups " },
      { unit: "cups", target: 12 },
      { unit: " Cups ", goal: 12 },
    ],
    [
      "…and it does NOT apply where the tracker names a different unit",
      { unit: "litres" },
      { unit: "cups", target: 12 },
      { unit: "litres" },
    ],
    [
      "a tracker that names no unit takes the shared label and the shared goal",
      {},
      { unit: "cups", target: 12 },
      { unit: "cups", goal: 12 },
    ],
    [
      "a blank unit names nothing, so it is absent rather than different",
      { unit: "  " },
      { unit: "cups", target: 12 },
      { unit: "cups", goal: 12 },
    ],
    [
      "a comparison that names no unit contradicts nobody",
      { unit: "litres" },
      { target: 12 },
      { unit: "litres", goal: 12 },
    ],
    [
      "a DELETED tracker is a member with nothing of their own",
      null,
      { unit: "cups", target: 12 },
      { unit: "cups", goal: 12 },
    ],
    [
      "a shared target of zero is no denominator either",
      { unit: "cups" },
      { unit: "cups", target: 0 },
      { unit: "cups" },
    ],
    ["nothing anywhere resolves to nothing, not to a made-up one", {}, {}, {}],
    [
      "a unit with no target on either side is still a unit",
      { unit: "visits" },
      {},
      { unit: "visits" },
    ],
  ];

  it.each(cases)("%s", (_name, tracker, comparison, expected) => {
    expect(memberCriterion(tracker, comparison)).toEqual(expected);
  });

  it("never invents a goal nobody set", () => {
    for (const [, tracker, comparison, expected] of cases) {
      if (expected.goal === undefined) continue;
      expect([tracker?.target, comparison.target]).toContain(expected.goal);
    }
  });

  it("never invents a unit nobody typed", () => {
    for (const [, tracker, comparison, expected] of cases) {
      if (expected.unit === undefined) continue;
      expect([tracker?.unit, comparison.unit]).toContain(expected.unit);
    }
  });

  it("resolves the developer's own two rows to two different true readings", () => {
    // "8 of 12 cups" beside "3 of 8 litres", off one shared default.
    const shared = { unit: "cups", target: 12 };
    expect(memberCriterion({ unit: "cups" }, shared)).toEqual({
      unit: "cups",
      goal: 12,
    });
    expect(memberCriterion({ unit: "litres", target: 8 }, shared)).toEqual({
      unit: "litres",
      goal: 8,
    });
  });

  it("produces exactly what the wire field accepts, on every branch", () => {
    // The absent cases have to leave the wire without the key at all, rather
    // than with a null.
    for (const [, tracker, comparison] of cases) {
      const criterion = memberCriterion(tracker, comparison);
      const parsed = ComparisonMemberSeries.parse({
        ...legacySeriesJson,
        ...criterion,
      });
      expect(parsed.unit).toBe(criterion.unit);
      expect(parsed.goal).toBe(criterion.goal);
      const wire = JSON.parse(JSON.stringify(parsed));
      expect(Object.hasOwn(wire, "goal")).toBe(criterion.goal !== undefined);
      expect(Object.hasOwn(wire, "unit")).toBe(criterion.unit !== undefined);
    }
  });

  it("is pure — it reads its inputs and mutates neither", () => {
    const tracker = { unit: "cups", target: 12 };
    const comparison = { unit: "litres", target: 8 };
    memberCriterion(tracker, comparison);
    expect(tracker).toEqual({ unit: "cups", target: 12 });
    expect(comparison).toEqual({ unit: "litres", target: 8 });
  });
});
