// `/compare` — the refusals, said as tests.
//
// Two of the three properties here are refusals rather than behaviours, and a
// refusal is the hardest thing to test honestly: it is easy to write a case that
// passes because the fixture never gave the code a chance to break the rule. So
// every fixture below is built to MAKE it break — the progress array arrives
// pre-sorted by position, the member with the biggest number joined last, the
// viewer is deliberately three parts in — and the assertion is that the output
// came out in join order with the number missing anyway.

import { describe, expect, it, vi } from "vitest";
import type {
  CardImageRef,
  CreateCardImageRequest,
  MediaComparison,
  MediaComparisonMember,
  MediaComparisonMemberProgress,
  MediaComparisonProgressResponse,
  TrackerComparison,
} from "@pendi/types";
import { DEFAULT_APPEARANCE } from "@pendi/types";
import { PendiApiError } from "@pendi/client";
import { pageCursorBudget } from "../actions/codec";
import type { WatchingCardSpec } from "../cards";
import { copy } from "../copy";
import type { Reply } from "../replies";
import { fakeClient, fakeCtx } from "../testing/fakes";
import { cursorFor, parseCompareCursor } from "./compare.command";
import { dispatchCommand } from "./index";

/** The id `fakeCtx` resolves this platform identity to. Matching it is what
 *  makes "you" and "somebody else" different people in these fixtures. */
const ME = "user:1";
const SAM = "user:sam";
const ALEX = "user:alex";

function member(
  id: string,
  name: string,
  joinedAt: string,
  over: Partial<MediaComparisonMember> = {},
): MediaComparisonMember {
  return {
    user: { id, name, email: `${id}@x.test` },
    status: "accepted",
    kind: "participant",
    role: "member",
    joinedAt,
    hasBound: true,
    ...over,
  } as MediaComparisonMember;
}

/**
 * A comparison whose members joined in an order that is the OPPOSITE of their
 * positions, so join order and position order can never be confused for one
 * another by accident.
 *
 * Alex joined first and is on episode 2; Sam joined last and is on 14. Anything
 * sorting by position puts Sam first, and anything honouring the server's order
 * puts Alex first.
 */
const TITLE: MediaComparison = {
  id: "mc:1",
  scope: "friend",
  owner: ME,
  mediaKind: "anime",
  provider: "anilist",
  externalId: "42",
  title: "Frieren",
  createdAt: "2026-08-01T00:00:00.000Z",
  members: [
    member(ALEX, "Alex Doyle", "2026-08-01T00:00:00.000Z"),
    member(ME, "Me Myself", "2026-08-02T00:00:00.000Z"),
    member(SAM, "Sam Rivers", "2026-08-03T00:00:00.000Z"),
  ],
} as MediaComparison;

/** Handed over pre-sorted by position, descending — the exact shape a client
 *  that had built the leaderboard would produce, so an implementation that
 *  simply passes the array through fails the order assertions below. */
const PROGRESS: MediaComparisonMemberProgress[] = [
  { userId: SAM, watched: 14, furthest: 14, total: 28 },
  { userId: ME, watched: 3, furthest: 3 },
  { userId: ALEX, watched: 2, furthest: 2, lastWatchedDay: "2026-08-09" },
];

const METRIC: TrackerComparison = {
  id: "tc:1",
  scope: "friend",
  owner: ME,
  name: "Water",
  unit: "cups",
  target: 8,
  createdAt: "2026-08-01T00:00:00.000Z",
  members: [
    {
      user: { id: ME, name: "Me Myself", email: "m@x.test" },
      status: "accepted",
      kind: "participant",
      role: "owner",
      joinedAt: "2026-08-01T00:00:00.000Z",
      hasBound: true,
    },
    {
      user: { id: SAM, name: "Sam Rivers", email: "s@x.test" },
      status: "accepted",
      kind: "participant",
      role: "member",
      joinedAt: "2026-08-02T00:00:00.000Z",
      hasBound: true,
    },
  ],
} as TrackerComparison;

const REF: CardImageRef = {
  id: "card1",
  url: "https://pendi.test/api/cards/card1.png",
  alt: "Frieren — where everybody is.",
  expiresAt: "2099-01-01T00:00:00.000Z",
};

interface Stubs {
  mint?: ReturnType<typeof vi.fn>;
  playlist?: () => Promise<unknown>;
  progress?: MediaComparisonProgressResponse;
}

function ctxFor(s: Stubs = {}) {
  return fakeCtx({
    api: fakeClient({
      listTrackerComparisons: async () => [],
      listMediaComparisons: async () => [TITLE],
      getMediaComparisonProgress: async () =>
        s.progress ?? { comparison: TITLE, progress: PROGRESS },
      getTrackedMedia: s.playlist ?? (async () => []),
      mintCardImage: s.mint ?? vi.fn(async () => REF),
    } as never),
  });
}

const run = (sub: string, args: Record<string, unknown>, s: Stubs = {}) =>
  dispatchCommand(ctxFor(s), "compare", sub, args);

/** The order names appear in a reply's words. */
function nameOrder(reply: Reply): string[] {
  const out: string[] = [];
  for (const line of reply.text.split("\n")) {
    for (const n of ["Alex", "Sam", "You"]) {
      if (line.includes(n)) out.push(n);
    }
  }
  return out;
}

function specOf(mint: ReturnType<typeof vi.fn>): WatchingCardSpec {
  return mint.mock.calls[0][0].spec as WatchingCardSpec;
}

/** The whole mint request, for the assertions about what was SENT rather than
 *  about what came back. */
function sentOf(mint: ReturnType<typeof vi.fn>): CreateCardImageRequest {
  return mint.mock.calls[0][0] as CreateCardImageRequest;
}

describe("nobody is ranked", () => {
  it("draws members in the server's join order, not by position", async () => {
    // The fixture's progress array is sorted by position and the fixture's
    // members are sorted the other way, so this assertion distinguishes the two
    // rather than passing on a coincidence.
    const reply = await run("open", { what: "Frieren" });
    expect(nameOrder(reply)).toEqual(["Alex", "You", "Sam"]);
  });

  it("puts the card's people in join order too", async () => {
    const mint = vi.fn(async () => REF);
    await run("card", { what: "Frieren" }, { mint });
    const spec = specOf(mint);
    expect(spec.people.map((p) => p.name)).toEqual(["Alex", "Me", "Sam"]);
    // And carries `joinedAt` on every one, which is what lets the renderer
    // re-impose the order itself rather than trusting this caller.
    expect(spec.people.every((p) => p.joinedAt)).toBe(true);
  });

  it("says nothing relative about anybody, in any reading", async () => {
    // A sweep rather than a spot check: the words that would express a ranking
    // are asserted absent from every branch this command can produce, so a
    // sentence that grew one anywhere fails here.
    const replies = await Promise.all([
      run("open", { what: "Frieren" }),
      run("open", { what: "Frieren", reveal: true }),
      run("card", { what: "Frieren" }),
      run("list", {}),
    ]);
    for (const r of replies) {
      const t = r.text.toLowerCase();
      for (const word of [
        "ahead",
        "behind",
        "first to",
        "leading",
        "winning",
        "fastest",
        "catch up",
        "1st",
        "%",
      ]) {
        expect(t, `"${word}" in: ${r.text}`).not.toContain(word);
      }
    }
  });
});

describe("the spoiler rule, through the command", () => {
  it("withholds a companion's number at rest and prints the near one", async () => {
    // The viewer is on 3. Sam is on 14 and must not be readable; Alex is on 2
    // and there is nothing to protect, so their number shows.
    const reply = await run("open", { what: "Frieren" });
    const sam = reply.text.split("\n").find((l) => l.includes("Sam")) ?? "";
    expect(sam).not.toContain("14");
    expect(sam).toContain("past your spot");
    const alex = reply.text.split("\n").find((l) => l.includes("Alex")) ?? "";
    expect(alex).toContain("2");
  });

  it("keeps the last-watched day on a covered row", async () => {
    // Covering a position must not cover the one thing that says whether two
    // people are both still going.
    const progress = {
      comparison: TITLE,
      progress: [
        { userId: ME, watched: 3, furthest: 3 },
        {
          userId: SAM,
          watched: 14,
          furthest: 14,
          lastWatchedDay: "2026-08-09",
        },
      ],
    } as MediaComparisonProgressResponse;
    const reply = await run("open", { what: "Frieren" }, { progress });
    const sam = reply.text.split("\n").find((l) => l.includes("Sam")) ?? "";
    expect(sam).toContain("past your spot");
    expect(sam).toContain("last on");
    expect(sam).not.toContain("14");
  });

  it("offers exactly one deliberate tap, and only where something is held", async () => {
    const held = await run("open", { what: "Frieren" });
    expect(held.actions?.[0].action).toEqual({
      kind: "compare.reveal",
      comparisonId: "mc:1",
    });
    // The typed door behind the button, so the ask exists on a surface with no
    // buttons at all.
    expect(held.actions?.[0].textFallback).toBe(
      "/compare open what:Frieren reveal:true",
    );

    // Nothing covered, no button — a control that reveals nothing teaches
    // people their taps do nothing.
    const nothingHeld = await run(
      "open",
      { what: "Frieren" },
      {
        progress: {
          comparison: TITLE,
          progress: [
            { userId: ME, watched: 20, furthest: 20 },
            { userId: SAM, watched: 14, furthest: 14 },
          ],
        } as MediaComparisonProgressResponse,
      },
    );
    expect(nothingHeld.actions ?? []).toHaveLength(0);
  });

  it("shows the number once asked", async () => {
    const reply = await run("open", { what: "Frieren", reveal: true });
    const sam = reply.text.split("\n").find((l) => l.includes("Sam")) ?? "";
    expect(sam).toContain("14");
    expect(sam).not.toContain("past your spot");
  });

  it("NEVER reveals into a card, because a card gets published", async () => {
    // There is deliberately no argument that could ask for this, so the
    // assertion is over the spec the card was built from: the covered point
    // carries no position at all, and the stored spec therefore cannot hold one.
    const mint = vi.fn(async () => REF);
    await run("card", { what: "Frieren" }, { mint });
    const spec = specOf(mint);
    const sam = spec.people.find((p) => p.name === "Sam");
    expect(sam?.point.kind).toBe("covered");
    expect(Object.keys(sam?.point ?? {})).not.toContain("furthest");
    // The whole serialised spec is checked too, since it is what gets STORED —
    // a spoiler smuggled into any field would persist in a database for a
    // picture that never draws it.
    expect(JSON.stringify(spec)).not.toContain("14");
  });

  it("carries no completedAt and no per-member total into the card at all", async () => {
    const mint = vi.fn(async () => REF);
    await run("card", { what: "Frieren" }, { mint });
    const raw = JSON.stringify(specOf(mint));
    expect(raw).not.toContain("completedAt");
    expect(raw).not.toContain("total");
  });
});

describe("the picture, and the sentence beside it", () => {
  it("says the chat keeps a copy, on the reply that carries one", async () => {
    const reply = await run("card", { what: "Frieren" });
    expect(reply.text).toContain(copy.card.publishes());
    expect(reply.card?.image?.url).toBe(REF.url);
    // The renderer's own words for its own picture — one author for the drawing
    // and the alternative text.
    expect(reply.card?.image?.alt).toBe(REF.alt);
  });

  it("says the picture is drawn to the asker's own spot", async () => {
    // Ruling: only a member may mint, and it is drawn to the minter's frontier.
    // A reader in the channel is looking at numbers gated to somebody else's
    // place, and the copy has to say so or the lid looks like a fact about the
    // story.
    const reply = await run("card", { what: "Frieren" });
    expect(reply.text).toContain(copy.compare.cardScope());
  });

  it("degrades to complete words when the mint does not answer", async () => {
    // The route is served now, so this is no longer the ordinary case — but it
    // stays the case this command is built around. An older or self-hosted API
    // 404s, the renderer can be down, and the mint route refuses a spec it
    // cannot check; all three arrive here looking exactly like this.
    const mint = vi.fn(async () => {
      throw new PendiApiError(404, "not found");
    });
    const reply = await run("card", { what: "Frieren" }, { mint });

    expect(reply.card?.image).toBeUndefined();
    expect(reply.accent).toBeUndefined();
    expect(reply.text).toContain(copy.card.noPicture());
    // And NOT the warning: there is no picture for a chat to keep a copy of,
    // and a notice about nothing is how people learn to read past them.
    expect(reply.text).not.toContain(copy.card.publishes());
    // The answer itself survives whole — every member is still named, with the
    // same lid Sam's row had.
    expect(nameOrder(reply)).toEqual(["Alex", "You", "Sam"]);
    expect(reply.text).toContain("past your spot");
  });

  it("lets a lapsed session through rather than swallowing it as 'no picture'", async () => {
    // A 401 arriving only on the mint means the session died mid-handler, which
    // the pipeline has a warm line for. Catching it here would answer with a
    // card-less reply and hide the reason.
    const mint = vi.fn(async () => {
      throw new PendiApiError(401, "session lapsed");
    });
    await expect(run("card", { what: "Frieren" }, { mint })).rejects.toThrow();
  });

  it("draws the edge in the accent the picture was drawn in — one value, twice", async () => {
    // The property is agreement, not a particular colour: whatever appearance
    // the mint was given, the reply's edge names that same appearance's accent.
    // A test pinning "clementine" would pass on a build that read the accent
    // from somewhere else entirely and happened to agree.
    const mint = vi.fn(async () => REF);
    const reply = await run("card", { what: "Frieren" }, { mint });
    const sent = sentOf(mint);
    expect(reply.accent).toBe(sent.appearance.accent);
    // And it is the documented fallback for a caller with no appearance in
    // hand, which is what a bot is until `PendiClient` grows a reader for the
    // record that already exists. The agreement above is the property; this
    // line records which value it currently agrees ON, so the day a real
    // preference arrives, this is the assertion that notices.
    expect(sent.appearance).toEqual(DEFAULT_APPEARANCE);
  });
});

// ── What the mint route will be asked to check ──────────────────────────────
//
// `apps/pendi/api/src/cards/card-mint-policy.ts` refuses a `watching` spec that
// cannot say which comparison it is of, whose view it was drawn to, or who it
// names — and `mintCard` swallows that refusal into "no picture", by design.
// The two together mean a spec missing them is not a loud failure but a command
// that silently never draws, which is why these are asserted on what is SENT
// rather than inferred from a reply that would look identical either way.
//
// The API's own suite proves the other half — that a spec of exactly this shape
// mints for an accepted, live member and is refused for a frontier that is not
// the caller's, a member who has not accepted, a lapsed consent and a named
// blocker (`cards.service.spec.ts` §"a watching card", which includes the
// bare `{ title }` shape these assertions exist to prevent). These pin that what
// the command builds IS that shape; those pin what the server does with it.
describe("the ids the picture is minted against", () => {
  it("takes all three from the comparison it just read", async () => {
    const mint = vi.fn(async () => REF);
    await run("card", { what: "Frieren" }, { mint });
    const spec = specOf(mint);

    expect(spec.comparisonId).toBe(TITLE.id);
    // The MINTER, not the subject of any row. The fixture is built so this
    // cannot pass by position: ME is neither first in join order (Alex is) nor
    // first in the progress array (Sam is), so an implementation reaching for
    // either end of either list produces somebody else's id and is refused.
    expect(spec.viewerId).toBe(ME);
    expect(spec.viewerId).not.toBe(ALEX);
    expect(spec.viewerId).not.toBe(SAM);
    // And it is the person the `you` row belongs to — the same identity said
    // twice in one spec, which is what the server compares against the caller.
    expect(spec.people.filter((p) => p.you)).toHaveLength(1);
  });

  it("declares exactly the people it draws, no more and no fewer", async () => {
    // The mint route reads the ids off the drawn rows themselves, so the set it
    // checks and the set it publishes are one set by construction rather than
    // two kept in step. What is left to assert here is that every drawn row
    // carries an id at all — a row without one is refused by the route, and
    // `mintCard` swallows that into a permanently picture-less command.
    // Asserted as a set, because the spec's own contract says order is
    // irrelevant.
    const mint = vi.fn(async () => REF);
    await run("card", { what: "Frieren" }, { mint });
    const spec = specOf(mint);

    expect(new Set(spec.people.map((p) => p.id))).toEqual(
      new Set([ALEX, ME, SAM]),
    );
    // One row per person and no duplicates: a set alone would not notice a row
    // drawn twice, and `every` alone is vacuously true of no rows at all.
    expect(spec.people).toHaveLength(3);
    expect(spec.people.every((p) => p.id.length > 0)).toBe(true);
  });

  it("leaves out somebody the picture does not draw", async () => {
    // A pending invitee has no gated position, so no row is drawn for them —
    // and naming them anyway would be refused, taking the whole picture down
    // with it. The declared set has to follow the drawn set, not the roster.
    const invited = "user:invited";
    const progress: MediaComparisonProgressResponse = {
      comparison: {
        ...TITLE,
        members: [
          ...TITLE.members,
          member(invited, "Ines Vale", "2026-08-04T00:00:00.000Z", {
            status: "pending",
            hasBound: false,
          }),
        ],
      } as MediaComparison,
      progress: PROGRESS,
    };
    const mint = vi.fn(async () => REF);
    await run("card", { what: "Frieren" }, { mint, progress });
    const spec = specOf(mint);

    expect(spec.people.map((p) => p.id)).not.toContain(invited);
    expect(new Set(spec.people.map((p) => p.id))).toEqual(
      new Set([ALEX, ME, SAM]),
    );
    expect(spec.people.map((p) => p.name)).not.toContain("Ines");
  });

  it("does not ask for a picture it has no id to claim", async () => {
    // `linked` does not imply a Pendi user id — a device grant is a plain
    // session with no link row. There is no honest `viewerId` to put in the
    // spec then, and the route would refuse it, so the round trip is skipped
    // and the command gives the answer it always had: the words.
    const mint = vi.fn(async () => REF);
    const ctx = fakeCtx({
      link: {
        linked: true,
        token: "t",
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
        timezone: "Asia/Kolkata",
      },
      api: fakeClient({
        listTrackerComparisons: async () => [],
        listMediaComparisons: async () => [TITLE],
        getMediaComparisonProgress: async () => ({
          comparison: TITLE,
          progress: PROGRESS,
        }),
        getTrackedMedia: async () => [],
        mintCardImage: mint,
      } as never),
    });
    const reply = await dispatchCommand(ctx, "compare", "card", {
      what: "Frieren",
    });

    expect(mint).not.toHaveBeenCalled();
    expect(reply.card?.image).toBeUndefined();
    expect(reply.accent).toBeUndefined();
    expect(reply.text).toContain(copy.card.noPicture());
    expect(reply.text).not.toContain(copy.card.publishes());
    // The whole answer still arrives in words: every member keeps their row, in
    // the server's join order. Nobody is "You" here — with no id to match, no
    // row is the viewer's — so they are named the way everyone else is.
    const rows = reply.text.split("\n").slice(1, 4);
    expect(rows[0]).toContain("Alex");
    expect(rows[1]).toContain("Me");
    expect(rows[2]).toContain("Sam");
  });
});

describe("both kinds, one command", () => {
  it("reads a shared metric in each member's own unit, with no percentage", async () => {
    const ctx = fakeCtx({
      api: fakeClient({
        listTrackerComparisons: async () => [METRIC],
        listMediaComparisons: async () => [],
        getTrackerComparisonSeries: async () => ({
          comparison: METRIC,
          from: "2026-07-29",
          to: "2026-08-11",
          series: [
            // Deliberately in the opposite order to `members`, and with the
            // larger number first, so join-order and value-order differ.
            {
              userId: SAM,
              counts: {},
              typical: 12,
              total: 160,
              aboveAxis: true,
              unit: "cups",
              goal: 12,
            },
            {
              userId: ME,
              counts: {},
              typical: 6,
              total: 80,
              aboveAxis: false,
              unit: "cups",
              goal: 8,
            },
          ],
          band: {
            center: 8,
            low: 6,
            high: 12,
            axisMax: 13,
            hasOutliers: true,
            axis: "value",
          },
          outlierPoints: [],
        }),
      } as never),
    });
    const reply = await dispatchCommand(ctx, "compare", "open", {
      what: "Water",
    });

    // **The header is retrospective, and nothing else in the file said so.**
    // The window is built backwards from today (`from = to - 13`), so every
    // number under this heading has already happened. It first borrowed
    // `window()`, which is the LOOKAHEAD helper `/free` and `/hangout` use, and
    // printed "Water — the next 14 days:" over a fortnight of medians — beside
    // a row reading "nothing logged in this stretch". Asserted whole, because
    // the failure was one word inside an otherwise correct sentence.
    expect(reply.text.split("\n")[0]).toBe("Water — the last 14 days:");

    // The same header at its short bounds, which no command reaches: this is
    // `pastWindow`'s only caller and `WINDOW_DAYS` is fixed at 14, so its one-
    // and two-day branches are live code nothing exercises. They are where the
    // mirror is easiest to get backwards — the forward helper reads "today and
    // tomorrow" at two, and this one has to end today rather than start there.
    // Called directly, because the window is a constant and no argument reaches
    // them through the command.
    expect(copy.compare.metricHeader("Water", 1)).toBe("Water — today:");
    expect(copy.compare.metricHeader("Water", 2)).toBe(
      "Water — today and yesterday:",
    );

    expect(nameOrder(reply)).toEqual(["You", "Sam"]);
    // **Bound to the ROW, never to the message.** The fixture reverses `series`
    // against `members` and gives the two people different numbers precisely so
    // an index zip would swap them — but asserting `toContain` over the whole
    // text passes either way, because both numbers are present whoever they got
    // attached to. Asserting the line is what makes the fixture mean anything:
    // swap the join for `series[members.indexOf(m)]` and these two fail.
    const mine = reply.text.split("\n").find((l) => l.includes("You")) ?? "";
    const sam = reply.text.split("\n").find((l) => l.includes("Sam")) ?? "";
    expect(mine).toContain("typically 6 of 8 cups a day");
    expect(sam).toContain("typically 12 of 12 cups a day");
    // `aboveAxis` is chart geometry — a clamp — and Sam's is true here. Nothing
    // in a line of text may render it, because the only thing it could become
    // is a badge about one member.
    expect(reply.text.toLowerCase()).not.toContain("beyond");
    expect(reply.text.toLowerCase()).not.toContain("off the chart");
    expect(reply.text).not.toContain("%");
  });

  it("names both kinds on the shelf, under their own product names", async () => {
    const ctx = fakeCtx({
      api: fakeClient({
        listTrackerComparisons: async () => [METRIC],
        listMediaComparisons: async () => [TITLE],
      } as never),
    });
    const reply = await dispatchCommand(ctx, "compare", "list", {});
    const descriptions = (reply.choices?.options ?? []).map(
      (o) => o.description,
    );
    expect(descriptions).toEqual([
      "Tracking together · with Sam",
      "Watching together · with Alex and Sam",
    ]);
  });

  it("has no picture for a shared metric, and says which door does work", async () => {
    const ctx = fakeCtx({
      api: fakeClient({
        listTrackerComparisons: async () => [METRIC],
        listMediaComparisons: async () => [],
        mintCardImage: vi.fn(),
      } as never),
    });
    const reply = await dispatchCommand(ctx, "compare", "card", {
      what: "Water",
    });
    expect(reply.text).toBe(copy.compare.noMetricCard("Water"));
  });
});

describe("a metric's rows", () => {
  /** One member of a tracker comparison, accepted and bound unless said
   *  otherwise — the settled state, so a fixture only spells what differs. */
  function tcMember(
    id: string,
    name: string,
    joinedAt: string,
    over: Record<string, unknown> = {},
  ) {
    return {
      user: { id, name, email: `${id}@x.test` },
      status: "accepted",
      kind: "participant",
      role: id === ME ? "owner" : "member",
      joinedAt,
      hasBound: true,
      ...over,
    };
  }

  function metricCtx(
    members: unknown[],
    series: unknown[],
    comparison: Record<string, unknown> = {},
  ) {
    const c = { ...METRIC, members, ...comparison } as TrackerComparison;
    return fakeCtx({
      api: fakeClient({
        listTrackerComparisons: async () => [c],
        listMediaComparisons: async () => [],
        getTrackerComparisonSeries: async () => ({
          comparison: c,
          from: "2026-07-29",
          to: "2026-08-11",
          series,
          band: {
            center: 8,
            low: 6,
            high: 12,
            axisMax: 13,
            hasOutliers: false,
            axis: "value",
          },
          outlierPoints: [],
        }),
      } as never),
    });
  }

  it("does not call a pending invitee nobody", async () => {
    // **The one state where "how many are in" and "how many rows are there"
    // disagree, and both comparison docs name it as the state a comparison is
    // BORN in**: one accepted creator, one pending invitee.
    //
    // Counting ACCEPTANCES calls that alone, and the reply then printed
    // `• Sam — not in yet` with `Nobody else is in yet.` directly beneath it —
    // the summary contradicting the row above it and calling a named person
    // nobody. Counting MEMBERS is the fix, and nothing held it: reverting to
    // the accepted-count left the whole suite green, because no fixture
    // anywhere rendered a pending row.
    const ctx = metricCtx(
      [
        tcMember(ME, "Me Myself", "2026-08-01T00:00:00.000Z"),
        tcMember(SAM, "Sam Rivers", "2026-08-02T00:00:00.000Z", {
          status: "pending",
          hasBound: false,
        }),
      ],
      [
        {
          userId: ME,
          counts: {},
          typical: 6,
          total: 80,
          aboveAxis: false,
          unit: "cups",
          goal: 8,
        },
      ],
    );
    const reply = await dispatchCommand(ctx, "compare", "open", {
      what: "Water",
    });
    expect(reply.text).toContain(copy.compare.notInYet("Sam"));
    expect(reply.text).not.toContain(copy.compare.aloneSoFar());
  });

  it("names an empty row's stretch the way the header above it names it", async () => {
    // `typical: 0` with `total: 0` is absence across the window rather than a
    // logged zero, and the row says so. That row and the header three lines up
    // describe ONE stretch, and the header is retrospective — so a row pointing
    // forward would contradict it inside a single reply, which is the same
    // two-sided disagreement that put "the next 14 days" over a fortnight of
    // medians in the first place.
    //
    // Worth rendering rather than trusting: this line existed in the file only
    // inside the comment recounting that bug, and nothing ever drew it.
    const ctx = metricCtx(
      [
        tcMember(ME, "Me Myself", "2026-08-01T00:00:00.000Z"),
        tcMember(SAM, "Sam Rivers", "2026-08-02T00:00:00.000Z"),
      ],
      [
        {
          userId: ME,
          counts: {},
          typical: 6,
          total: 80,
          aboveAxis: false,
          unit: "cups",
          goal: 8,
        },
        {
          userId: SAM,
          counts: {},
          typical: 0,
          total: 0,
          aboveAxis: false,
          unit: "cups",
          goal: 8,
        },
      ],
    );
    const reply = await dispatchCommand(ctx, "compare", "open", {
      what: "Water",
    });
    const sam = reply.text.split("\n").find((l) => l.includes("Sam")) ?? "";
    expect(sam).toBe("• Sam — nothing logged in this stretch");
    // The header it sits beneath, in the same reply, still points back.
    expect(reply.text.split("\n")[0]).toBe("Water — the last 14 days:");
  });

  it("still says so when there is genuinely nobody else", async () => {
    // The other side of the same predicate, so the fix cannot be "delete the
    // line". A comparison of one is first-class and says so.
    const ctx = metricCtx(
      [tcMember(ME, "Me Myself", "2026-08-01T00:00:00.000Z")],
      [
        {
          userId: ME,
          counts: {},
          typical: 6,
          total: 80,
          aboveAxis: false,
          unit: "cups",
          goal: 8,
        },
      ],
    );
    const reply = await dispatchCommand(ctx, "compare", "open", {
      what: "Water",
    });
    expect(reply.text).toContain(copy.compare.aloneSoFar());
  });

  it("gives each member their own numbers, in any arrival order", async () => {
    // **Three members, and a series ordered so that NO index arithmetic can
    // reproduce the right answer.** The two-member fixture elsewhere in this
    // file has its series exactly reversed, which kills a forward index zip —
    // and lets a REVERSE index zip through, because on two rows reversing twice
    // is the identity.
    //
    // Three rows in a ROTATION would not be enough either, and it is worth
    // naming why, because it looks like it should be: a rotation is defeated by
    // its own inverse, so a zip of `series[(i - 1 + n) % n]` — an implementation
    // that never looks at `userId` at all — would pair every row correctly and
    // pass. So the series below is a TRANSPOSITION of the member order (Sam and
    // You swapped, Alex fixed), which is neither the identity, nor the reversal,
    // nor any cyclic shift of it. Nothing but a join on `userId` gets all three.
    //
    // The numbers are distinct per person for the same reason: equal values
    // would make every wrong pairing indistinguishable from the right one.
    const ctx = metricCtx(
      [
        tcMember(ME, "Me Myself", "2026-08-01T00:00:00.000Z"),
        tcMember(SAM, "Sam Rivers", "2026-08-02T00:00:00.000Z"),
        tcMember(ALEX, "Alex Doyle", "2026-08-03T00:00:00.000Z"),
      ],
      [
        { userId: SAM, counts: {}, typical: 12, total: 160, unit: "cups" },
        { userId: ME, counts: {}, typical: 6, total: 80, unit: "cups" },
        { userId: ALEX, counts: {}, typical: 9, total: 120, unit: "cups" },
      ],
    );
    const reply = await dispatchCommand(ctx, "compare", "open", {
      what: "Water",
    });
    const lineFor = (who: string) =>
      reply.text.split("\n").find((l) => l.includes(who)) ?? "";
    expect(lineFor("You")).toContain("typically 6");
    expect(lineFor("Sam")).toContain("typically 12");
    expect(lineFor("Alex")).toContain("typically 9");
  });
});

describe("an invitation is shown and not answered", () => {
  it("does not read somebody's numbers before they have said yes", async () => {
    const pending = {
      ...TITLE,
      members: TITLE.members.map((m) =>
        m.user.id === ME ? { ...m, status: "pending" as const } : m,
      ),
    };
    const getMediaComparisonProgress = vi.fn();
    const ctx = fakeCtx({
      api: fakeClient({
        listTrackerComparisons: async () => [],
        listMediaComparisons: async () => [pending],
        getMediaComparisonProgress,
      } as never),
    });
    const reply = await dispatchCommand(ctx, "compare", "open", {
      what: "Frieren",
    });
    expect(getMediaComparisonProgress).not.toHaveBeenCalled();
    expect(reply.text).toBe(copy.compare.answerInApp("Frieren"));
    // **The door, not just the sentence.** The reply names a place to go, and
    // the whole point of naming it is that there is a way of getting there —
    // this is a blocked ACTION, not an empty state. Asserting `text` alone left
    // the entire `actions` array deletable with the suite still green, which is
    // the same shape of gap as a card title nothing reads: the property lives
    // somewhere no assertion was looking.
    expect(reply.actions).toEqual([
      {
        label: copy.compare.openButton,
        style: "primary",
        url: ctx.links.appUrl,
        textFallback: `Answer it in Pendi: ${ctx.links.appUrl}`,
      },
    ]);
  });

  it("draws the same door from the card entrance", async () => {
    // Both entrances route through `answerInApp`; asserting only the one would
    // let them drift, and `/compare card` is the one that would then apologise
    // for a missing picture with no way forward.
    const pending = {
      ...TITLE,
      members: TITLE.members.map((m) =>
        m.user.id === ME ? { ...m, status: "pending" as const } : m,
      ),
    };
    const ctx = fakeCtx({
      api: fakeClient({
        listTrackerComparisons: async () => [],
        listMediaComparisons: async () => [pending],
      } as never),
    });
    const reply = await dispatchCommand(ctx, "compare", "card", {
      what: "Frieren",
    });
    expect(reply.text).toBe(copy.compare.answerInApp("Frieren"));
    expect(reply.actions?.[0]?.url).toBe(ctx.links.appUrl);
    expect(reply.actions?.[0]?.label).toBe(copy.compare.openButton);
  });

  it("marks it on the shelf so nobody has to go looking", async () => {
    const pending = {
      ...TITLE,
      members: TITLE.members.map((m) =>
        m.user.id === ME ? { ...m, status: "pending" as const } : m,
      ),
    };
    const ctx = fakeCtx({
      api: fakeClient({
        listTrackerComparisons: async () => [],
        listMediaComparisons: async () => [pending],
      } as never),
    });
    const reply = await dispatchCommand(ctx, "compare", "list", {});
    expect(reply.text).toContain("waiting on you");
  });
});

describe("cursors", () => {
  it("round-trips both kinds and refuses anything else", () => {
    expect(parseCompareCursor("tc:abc")).toEqual({ kind: "tc", id: "abc" });
    expect(parseCompareCursor("mc:abc")).toEqual({ kind: "mc", id: "abc" });
    // An id with a colon in it survives whole — ids are bare keys today, and
    // this is the property that keeps the parser right if that changes.
    expect(parseCompareCursor("mc:media_comparison:abc")).toEqual({
      kind: "mc",
      id: "media_comparison:abc",
    });
    expect(parseCompareCursor("xx:abc")).toBeNull();
    expect(parseCompareCursor("mc:")).toBeNull();
    expect(parseCompareCursor("abc")).toBeNull();
  });

  it("fits inline, so a shelf row never spills to a store with a TTL", () => {
    // Measured against the real budget rather than a number copied into prose.
    const longest = cursorFor("mc", "01hqz9x8k7m6n5p4r3s2t1v0w9");
    expect(longest.length).toBeLessThanOrEqual(pageCursorBudget());
  });
});
