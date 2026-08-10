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
 * The back-compat proof for comparison watchers.
 *
 * One claim carries this whole feature: **a member row written before watchers
 * existed reads as a `participant`, everywhere, forever.** It is asserted in
 * five doc comments and it is exactly the kind of claim its author cannot
 * audit — so it is pinned here instead, against the shapes themselves.
 *
 * The regression this guards is specific and reachable. `ComparisonMember.kind`
 * is DEFAULTED rather than optional, which is a deliberate departure from
 * AI.md's "use `.optional()` for a new field on an existing entity" — taken
 * because a default makes the compiler force every construction site to decide,
 * where an optional field lets the API omit `kind` entirely and every watcher
 * renders as a participant on every client, silently. Someone "correcting" it
 * back to `.optional()` is a realistic future edit, and without these tests
 * nothing at all would fail.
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
    // The output type is REQUIRED, which is the whole point of the default:
    // no consumer has an absent case, so no two surfaces can interpret one
    // differently.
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
    // Pending and accepted alike: `kind` is orthogonal to `status`, so nothing
    // may make the default conditional on where somebody stands.
    expect(parsed.members.map((m) => m.kind)).toEqual([
      "participant",
      "participant",
    ]);
  });
});

describe("isComparisonParticipant / isComparisonWatcher", () => {
  /**
   * How every declared kind should read, written out BY HAND.
   *
   * The hand-writing is the point. An earlier cut computed this as
   * `k !== "watcher"` — the implementation's own expression — which made the
   * table a tautology: it auto-blessed every future enum value as a participant
   * while looking exactly like coverage, and a third kind added to the enum
   * passed the whole suite untested. Restating the implementation proves
   * nothing about it.
   *
   * Typed as a TOTAL `Record`, which is the guard that replaced that: adding an
   * option to {@link ComparisonMemberKind} fails `tsc` right here until
   * somebody writes its row and decides which side of the series it falls on.
   * The runtime check below catches the same omission for anyone running the
   * suite without a typecheck, so the guard holds either way.
   */
  const EXPECTED_PARTICIPANT: Record<ComparisonMemberKind, boolean> = {
    participant: true,
    watcher: false,
  };

  /** Every branch a reader can actually hand these, including the two the
   *  STORED row produces (`undefined` from an absent column) and the database
   *  layer can produce (`null`). */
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
    // The runtime half of the guard above: a kind added to the enum and not to
    // the table fails HERE, by name, rather than slipping through as an
    // untested branch.
    expect(Object.keys(EXPECTED_PARTICIPANT).sort()).toEqual(
      [...ComparisonMemberKind.options].sort(),
    );
  });

  it("actually separates the options rather than returning a constant", () => {
    // Distinctness: without this a predicate hard-wired to `true` would satisfy
    // every expectation above that happens to expect a participant.
    expect(
      new Set(ComparisonMemberKind.options.map(isComparisonWatcher)).size,
    ).toBe(2);
  });

  it("treats an unrecognised kind as a participant, which is the safe side", () => {
    // Fail toward INCLUSION. An unknown value must never silently acquire
    // watch-only status, and must never drop somebody out of the series they
    // are contributing to; a future kind read by old code is counted, not lost.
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
    // The one direction `ComparisonMemberKind` closes: a participant may not
    // quietly stop contributing while carrying on watching. It is closed
    // STRUCTURALLY — there is no body that means "drop my tracker" — so this
    // is the shape, not a service rule that could be forgotten.
    expect(() => BindComparisonTrackerRequest.parse({})).toThrow();
  });

  it("leaves `inviteAs` absent rather than defaulting it", () => {
    // Optional, unlike the wire field, and deliberately: the service is the
    // only reader, so the absent case is handled in exactly one place instead
    // of being baked in here where no caller could tell it was applied.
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
 * The back-compat proof for per-member completion criteria, and the branch
 * table for the rule that resolves them.
 *
 * Two claims carry this wave, and neither is the sort an author can audit in
 * their own doc comment:
 *
 *  1. **Every payload written before criteria existed parses unchanged.** That
 *     is not automatic here. `ComparisonBand.axis` is DEFAULTED, and a default
 *     is the one addition that changes an inferred OUTPUT type — every reader
 *     gains a required field that no stored payload contains. The two new
 *     series fields are `.optional()` for the opposite reason: "the shared one"
 *     is a guess about a member's unit, and a default would have every legacy
 *     row asserting it.
 *  2. **`memberCriterion` never invents a denominator.** A goal only ever comes
 *     from a target somebody actually set, stated in a unit that number was
 *     actually stated in — which is the whole difference between "3 of 8 litres"
 *     and a lie.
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
    // Required on the output type, which is the point of the default: no reader
    // has an absent case, so no two surfaces can interpret one differently.
    expect(Object.hasOwn(parsed, "axis")).toBe(true);
    // …and nothing else about the band moved.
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
    // Distinctness: without this, an enum accidentally narrowed to one value
    // would satisfy every expectation above that happens to expect `value`.
    expect(new Set(ComparisonAxis.options).size).toBe(2);
  });
});

describe("ComparisonMemberSeries — the two new fields are additive", () => {
  it("parses a series written before criteria existed, gaining nothing", () => {
    const parsed = ComparisonMemberSeries.parse(legacySeriesJson);
    expect(parsed).toEqual(legacySeriesJson);
    // ABSENT, not filled in: "the shared unit" is a guess a reader must not
    // make on the server's behalf, which is why these are optional and `axis`
    // is not.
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
    // Zero is the case with a meaning: an abstinence goal is real, and it is
    // spelled ABSENT here rather than 0, so nothing downstream can divide by it.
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
    // The raw value on an outlier point is untouched in either mode — the
    // renderer divides, the label does not.
    expect(parsed.outlierPoints[0].value).toBe(40);
  });

  it("parses a fraction-mode payload with mixed units in one response", () => {
    // The whole reason this wave exists, as one payload: cups against twelve
    // beside litres against eight, on a band whose numbers are neither.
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
  /** Every branch a caller can reach, written out by hand rather than derived
   *  from the implementation's own expression. */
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
   * The rule, branch by branch. Hand-written expectations, because restating
   * the implementation would prove nothing about it — the failure this guards
   * is a fallback quietly applying where the units disagree, which reads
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
    // The strong form of the claim above: across every branch, a resolved goal
    // is always one of the two targets that went in.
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
    // "8 of 12 cups" beside "3 of 8 litres" — one comparison, one shared
    // default, two criteria that are each true in their own unit.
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
    // The two halves of this wave have to agree: whatever the rule resolves is
    // what `ComparisonMemberSeries` carries, including the absent cases, which
    // must leave the wire without the key at all rather than with a null.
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
