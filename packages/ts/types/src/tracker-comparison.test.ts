import { describe, expect, it } from "vitest";
import {
  AcceptComparisonRequest,
  BindComparisonTrackerRequest,
  ComparisonMember,
  ComparisonMemberKind,
  CreateComparisonRequest,
  InviteToComparisonRequest,
  TrackerComparison,
  isComparisonParticipant,
  isComparisonWatcher,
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
