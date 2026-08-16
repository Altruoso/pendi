// The gate, clause by clause.
//
// This file exists because spoiler.ts is a SECOND implementation of a rule that
// already lives in app-core, and the only thing standing between two copies and
// a silent divergence is a test that enumerates what the rule actually says
// rather than what this copy happens to do.
//
// So every clause gets its own case, INCLUDING the one an earlier revision of
// the app's own docstring dropped. A test written as "covered when theirs is
// bigger" would pass against that broken version too, which is the whole point:
// the assertions below are the specification, and each one fails if you delete
// the line of `pastViewer` it is about.

import { describe, expect, it } from "vitest";
import type {
  MediaComparison,
  MediaComparisonMember,
  MediaComparisonMemberProgress,
  TrackedMedia,
} from "@pendi/types";
import { anyCovered, gatePositions, type Viewer } from "./spoiler";

const ME = "user:me";
const THEM = "user:them";

function member(over: Partial<MediaComparisonMember> = {}) {
  return {
    user: { id: THEM, name: "Sam Rivers", email: "s@x.test" },
    status: "accepted",
    kind: "participant",
    role: "member",
    joinedAt: "2026-08-01T00:00:00.000Z",
    hasBound: true,
    ...over,
  } as MediaComparisonMember;
}

function comparison(members: MediaComparisonMember[]): MediaComparison {
  return {
    id: "mc:1",
    scope: "friend",
    owner: ME,
    mediaKind: "anime",
    provider: "anilist",
    externalId: "1",
    title: "Frieren",
    createdAt: "2026-08-01T00:00:00.000Z",
    members,
  } as MediaComparison;
}

function progress(
  userId: string,
  over: Partial<MediaComparisonMemberProgress> = {},
): MediaComparisonMemberProgress {
  return { userId, watched: 3, furthest: 3, ...over };
}

/** The ordinary arrangement: me and one other person, both bound and accepted. */
function pair(
  mine: Partial<MediaComparisonMemberProgress>,
  theirs: Partial<MediaComparisonMemberProgress>,
  viewer: Partial<Viewer> = {},
) {
  const c = comparison([
    member({ user: { id: ME, name: "Me", email: "m@x.test" } }),
    member(),
  ]);
  const rows = [progress(ME, mine), progress(THEM, theirs)];
  return gatePositions(c, rows, {
    userId: ME,
    ownKnown: true,
    ...viewer,
  });
}

describe("pastViewer, one clause at a time", () => {
  it("covers somebody who FINISHED even when their frontier is behind yours", () => {
    // Clause 1, and the one a summary of this rule keeps losing. Their
    // `furthest` is 2 against the viewer's 9 — comfortably behind — so any
    // implementation that only compares the two numbers leaves this open. What
    // it would publish is not a number but the SHAPE of the story: that it is
    // over, and that it has an ending, to somebody nine parts in who does not
    // know either.
    const gated = pair(
      { furthest: 9, watched: 9 },
      { furthest: 2, watched: 2, completedAt: "2026-08-10T00:00:00.000Z" },
    );
    expect(gated.get(THEM)?.covered).toBe(true);
  });

  it("does not cover a finisher from somebody who has also finished", () => {
    // The clause is asymmetric on purpose: there is nothing left to spoil for
    // somebody who has seen the ending themselves, and covering them would be a
    // lid over a fact they already hold.
    const gated = pair(
      { furthest: 9, watched: 9, completedAt: "2026-08-09T00:00:00.000Z" },
      { furthest: 2, watched: 2, completedAt: "2026-08-10T00:00:00.000Z" },
    );
    expect(gated.get(THEM)?.covered).toBe(false);
  });

  it("leaves somebody who has marked NOTHING open — they spoil nobody", () => {
    // Clause 2. An absent `furthest` on THEIR side is "no position", and a
    // position that does not exist cannot be past anybody's.
    const gated = pair({ furthest: 3 }, { furthest: undefined, watched: 0 });
    const p = gated.get(THEM);
    expect(p?.covered).toBe(false);
    expect(p?.covered === false && p.furthest).toBeUndefined();
  });

  it("covers everybody from a viewer who has marked nothing", () => {
    // Clause 3. The same absent field on the OTHER side means the opposite
    // thing, which is why these are two clauses rather than one comparison of
    // two possibly-undefined numbers — collapse them and one of the two cases
    // comes out backwards.
    const gated = pair({ furthest: undefined, watched: 0 }, { furthest: 1 });
    expect(gated.get(THEM)?.covered).toBe(true);
  });

  it("is strictly beyond, so an equal position is not a spoiler", () => {
    // Clause 4, and the boundary is the interesting half: two people on the
    // same episode have nothing to hide from each other, and a `>=` here would
    // put a lid on the commonest state two people watching together are in.
    expect(pair({ furthest: 5 }, { furthest: 5 }).get(THEM)?.covered).toBe(
      false,
    );
    expect(pair({ furthest: 5 }, { furthest: 6 }).get(THEM)?.covered).toBe(
      true,
    );
    expect(pair({ furthest: 5 }, { furthest: 4 }).get(THEM)?.covered).toBe(
      false,
    );
  });
});

describe("a covered position carries nothing to leak", () => {
  it("has no furthest, no watched and no total — the emptiness IS the guard", () => {
    const gated = pair(
      { furthest: 3 },
      { furthest: 14, watched: 14, total: 28 },
    );
    const p = gated.get(THEM);
    expect(p?.covered).toBe(true);
    // Asserted over the KEYS rather than by reading fields off the union,
    // because the property is that a caller holding this object has nothing to
    // print — not that the fields happen to be undefined today.
    expect(Object.keys(p ?? {}).sort()).toEqual(["covered", "reason"]);
  });

  it("keeps the last-watched day, which is not a position and cannot spoil one", () => {
    const gated = pair(
      { furthest: 3 },
      { furthest: 14, lastWatchedDay: "2026-08-09" },
    );
    const p = gated.get(THEM);
    expect(p?.covered).toBe(true);
    expect(p?.lastWatchedDay).toBe("2026-08-09");
  });
});

describe("what only the viewer may know", () => {
  it("never carries another member's completedAt, even uncovered", () => {
    // Nothing is paid out for finishing, and the surest way to keep that is for
    // a completed state about somebody else to be unrepresentable downstream.
    const gated = pair(
      { furthest: 9, completedAt: "2026-08-01T00:00:00.000Z" },
      { furthest: 2, completedAt: "2026-08-02T00:00:00.000Z" },
    );
    const theirs = gated.get(THEM);
    expect(theirs?.covered).toBe(false);
    expect(theirs?.covered === false && theirs.completedAt).toBeUndefined();
    const mine = gated.get(ME);
    expect(mine?.covered === false && mine.completedAt).toBe(
      "2026-08-01T00:00:00.000Z",
    );
  });

  it("withholds a run length the viewer does not already know", () => {
    // `total` publishes the shape of the story — that it runs to exactly
    // twenty-eight — and it arrives from somebody else's snapshot rather than
    // from the catalog.
    const blind = pair({ furthest: 3 }, { furthest: 2, total: 28 });
    const p = blind.get(THEM);
    expect(p?.covered === false && p.total).toBeUndefined();

    // A viewer whose own row already carries a total is told nothing new.
    const knowing = pair(
      { furthest: 3, total: 28 },
      { furthest: 2, total: 28 },
    );
    const q = knowing.get(THEM);
    expect(q?.covered === false && q.total).toBe(28);
  });
});

describe("failing closed", () => {
  it("covers everything from a reader it cannot identify", () => {
    // `LinkResolution` carries no `pendiUserId` on the device-authorization
    // broker. `/free` reads the same absence as "be generous"; a spoiler gate
    // cannot, because generous here means showing a stranger's frontier to
    // somebody we could not name.
    const gated = pair({ furthest: 9 }, { furthest: 1 }, { userId: undefined });
    expect(gated.get(THEM)?.covered).toBe(true);
    // Including the row that would have been the viewer's own — an
    // unidentified reader owns none.
    expect(gated.get(ME)?.covered).toBe(true);
  });

  it("covers a watcher whose playlist could not be read", () => {
    // A watcher is never in `progress`, so their own playlist row is the only
    // thing that can place them. "Could not look" is not "does not track it",
    // and treating the first as the second uncovers every frontier because an
    // unrelated request timed out.
    const c = comparison([
      member({
        user: { id: ME, name: "Me", email: "m@x.test" },
        kind: "watcher",
        hasBound: false,
      }),
      member(),
    ]);
    const rows = [progress(THEM, { furthest: 14 })];
    const failed = gatePositions(c, rows, { userId: ME, ownKnown: false });
    expect(failed.get(THEM)?.covered).toBe(true);

    // And a watcher who genuinely does not track the title is ungated: they
    // have no place in this story, so there is nothing here to spoil.
    const absent = gatePositions(c, rows, { userId: ME, ownKnown: true });
    expect(absent.get(THEM)?.covered).toBe(false);
  });

  it("places a watcher from their own playlist row", () => {
    const c = comparison([
      member({
        user: { id: ME, name: "Me", email: "m@x.test" },
        kind: "watcher",
        hasBound: false,
      }),
      member(),
    ]);
    const own = {
      provider: "anilist",
      externalId: "1",
      watchedEpisodes: [1, 2, 3],
    } as TrackedMedia;
    const gated = gatePositions(c, [progress(THEM, { furthest: 14 })], {
      userId: ME,
      own,
      ownKnown: true,
    });
    expect(gated.get(THEM)?.covered).toBe(true);
    // …and only past their real spot. Episode 2 is behind episode 3.
    const near = gatePositions(c, [progress(THEM, { furthest: 2 })], {
      userId: ME,
      own,
      ownKnown: true,
    });
    expect(near.get(THEM)?.covered).toBe(false);
  });

  it("covers an accepted participant the payload did not carry", () => {
    // The response is per-viewer and the series can be capped, so a bound
    // participant may simply be missing from `progress`. They still have a
    // place in the story, and assuming the very start covers everything.
    const c = comparison([
      member({ user: { id: ME, name: "Me", email: "m@x.test" } }),
      member(),
    ]);
    const gated = gatePositions(c, [progress(THEM, { furthest: 1 })], {
      userId: ME,
      ownKnown: true,
    });
    expect(gated.get(THEM)?.covered).toBe(true);
    expect(gated.get(THEM)?.covered === true && gated.get(THEM)).toMatchObject({
      reason: "unplaced",
    });
  });
});

describe("the ask", () => {
  it("shows everything once, and says so", () => {
    const at = pair({ furthest: 3 }, { furthest: 14, watched: 14, total: 28 });
    expect(anyCovered(at)).toBe(true);

    const c = comparison([
      member({ user: { id: ME, name: "Me", email: "m@x.test" } }),
      member(),
    ]);
    const asked = gatePositions(
      c,
      [
        progress(ME, { furthest: 3 }),
        progress(THEM, { furthest: 14, watched: 14, total: 28 }),
      ],
      { userId: ME, ownKnown: true },
      true,
    );
    expect(anyCovered(asked)).toBe(false);
    const p = asked.get(THEM);
    expect(p?.covered === false && p.furthest).toBe(14);
    // Asking opens the run length too — it is the same disclosure, asked for.
    expect(p?.covered === false && p.total).toBe(28);
  });

  it("still answers a reader it cannot identify, because they asked", () => {
    // Worth stating, because the instinct is that fail-closed should win here
    // too and it should not. The two questions are different ones and the gate
    // is only about the second:
    //
    //  - **May this reader receive these numbers at all?** Settled once, at
    //    accept, and enforced by the API — a per-viewer `progress` only carries
    //    members this session is allowed to see. Nothing in this file relaxes
    //    that, and nothing in it could.
    //  - **Should they be shown AT REST?** Asked on every viewing, and that is
    //    the one this gate answers. Not knowing WHERE somebody is is a reason to
    //    keep a lid on by default; it is not a reason to refuse them a lid they
    //    have deliberately lifted.
    //
    // The asker is the session holder either way — a device-authorization
    // broker holds a real signed-in grant and simply cannot report a user id
    // without spending a request. Refusing them would make the ask stop working
    // for one class of connection while the data it reveals had already been
    // sent to them.
    const c = comparison([member()]);
    const gated = gatePositions(
      c,
      [progress(THEM, { furthest: 14 })],
      { ownKnown: true },
      true,
    );
    expect(gated.get(THEM)?.covered).toBe(false);

    // And at rest, the same reader is covered — so the ask is doing the work
    // rather than the missing id being ignored.
    const atRest = gatePositions(
      c,
      [progress(THEM, { furthest: 14 })],
      { ownKnown: true },
      false,
    );
    expect(atRest.get(THEM)?.covered).toBe(true);
  });
});

describe("the reason is a fact about the reader", () => {
  it("is identical on every covered row in one reading", () => {
    // If it varied per row it would itself be a disclosure — "this one is
    // covered for a different reason than that one" is information about the
    // members rather than about the viewer.
    const c = comparison([
      member({ user: { id: ME, name: "Me", email: "m@x.test" } }),
      member({ user: { id: "user:a", name: "A", email: "a@x.test" } }),
      member({ user: { id: "user:b", name: "B", email: "b@x.test" } }),
    ]);
    const gated = gatePositions(
      c,
      [
        progress(ME, { furthest: 1 }),
        progress("user:a", { furthest: 4 }),
        progress("user:b", {
          furthest: 40,
          completedAt: "2026-08-01T00:00:00.000Z",
        }),
      ],
      { userId: ME, ownKnown: true },
    );
    const reasons = new Set(
      [...gated.values()].filter((p) => p.covered).map((p) => p.reason),
    );
    expect(reasons.size).toBe(1);
  });
});
