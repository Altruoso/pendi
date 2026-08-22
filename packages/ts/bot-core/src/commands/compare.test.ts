// `/compare` — the refusals, said as tests. A refusal is the hardest thing to
// test honestly, because a case passes easily when the fixture never gave the
// code a chance to break the rule. So **every fixture here is built to MAKE it
// break**: the progress array arrives pre-sorted by position, the member with
// the biggest number joined last, the viewer is deliberately three parts in.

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

/** Members joined in the OPPOSITE order to their positions, so the two can
 *  never be confused by accident: Alex joined first on episode 2, Sam last on
 *  14. Sorting by position puts Sam first; honouring the server's order puts
 *  Alex first. */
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
    expect(reply.card?.image?.alt).toBe(REF.alt);
  });

  it("says the picture is drawn to the asker's own spot", async () => {
    // A reader in the channel is looking at numbers gated to somebody else's
    // place, so the copy has to say so or the lid reads as a fact about the
    // story.
    const reply = await run("card", { what: "Frieren" });
    expect(reply.text).toContain(copy.compare.cardScope());
  });

  it("degrades to complete words when the mint does not answer", async () => {
    // An older or self-hosted API 404s, the renderer can be down, and the mint
    // route refuses a spec it cannot check — all three arrive looking like
    // this.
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
    // The property is AGREEMENT, not a particular colour: a test pinning
    // "clementine" passes on a build that read the accent from somewhere else
    // entirely and happened to agree.
    const mint = vi.fn(async () => REF);
    const reply = await run("card", { what: "Frieren" }, { mint });
    const sent = sentOf(mint);
    expect(reply.accent).toBe(sent.appearance.accent);
    // The agreement above is the property; this records which value it
    // currently agrees ON, so the day a real preference arrives this is the
    // assertion that notices.
    expect(sent.appearance).toEqual(DEFAULT_APPEARANCE);
  });
});

// The mint route refuses a `watching` spec that cannot say which comparison it
// is of, whose view it was drawn to, or who it names — and `mintCard` swallows
// that refusal into "no picture", by design. So a spec missing them is not a
// loud failure but a command that SILENTLY never draws, which is why these are
// asserted on what is SENT rather than inferred from a reply that would look
// identical either way. The API's `cards.service.spec.ts` pins the other half.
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
    expect(spec.people.filter((p) => p.you)).toHaveLength(1);
  });

  it("declares exactly the people it draws, no more and no fewer", async () => {
    // The route reads ids off the drawn rows, so the set it checks and the set
    // it publishes are one by construction. What is left to assert is that
    // every drawn row carries an id AT ALL — a row without one is refused, and
    // `mintCard` swallows that into a permanently picture-less command.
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
    // session with no link row — so there is no honest `viewerId` and the round
    // trip is skipped.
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
    // Nobody is "You" here: with no id to match, no row is the viewer's.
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

    // **The header is RETROSPECTIVE**: the window is built backwards from
    // today, so every number under it has already happened. Asserted whole,
    // because the failure it guards is one word inside an otherwise correct
    // sentence — the lookahead helper printing "the next 14 days" over a
    // fortnight of medians.
    expect(reply.text.split("\n")[0]).toBe("Water — the last 14 days:");

    // The short bounds, which no command reaches: `WINDOW_DAYS` is fixed at 14,
    // so `pastWindow`'s one- and two-day branches are live code nothing
    // exercises — and they are where the mirror is easiest to get backwards,
    // since the forward helper reads "today and tomorrow" at two.
    expect(copy.compare.metricHeader("Water", 1)).toBe("Water — today:");
    expect(copy.compare.metricHeader("Water", 2)).toBe(
      "Water — today and yesterday:",
    );

    expect(nameOrder(reply)).toEqual(["You", "Sam"]);
    // **Bound to the ROW, never to the message.** The fixture reverses `series`
    // against `members` so an index zip would swap them — but `toContain` over
    // the whole text passes either way, both numbers being present whoever they
    // got attached to. Asserting the LINE is what makes the fixture mean
    // anything.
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
    // disagree** — one accepted creator, one pending invitee, which is how a
    // comparison is BORN. Counting acceptances calls that alone and prints
    // `• Sam — not in yet` with `Nobody else is in yet.` beneath it. Nothing
    // else in the suite renders a pending row, so this is the only guard.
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
    // `typical: 0` with `total: 0` is ABSENCE across the window rather than a
    // logged zero. This row and the header three lines up describe one stretch,
    // so a row pointing forward would contradict the retrospective header
    // inside a single reply.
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
    expect(reply.text.split("\n")[0]).toBe("Water — the last 14 days:");
  });

  it("still says so when there is genuinely nobody else", async () => {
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
    // **A series ordered so NO index arithmetic can reproduce the right
    // answer.** The two-member fixture's exact reversal kills a forward zip and
    // lets a reverse one through, since on two rows reversing twice is the
    // identity. A three-row ROTATION is no better: it is defeated by its own
    // inverse, so `series[(i - 1 + n) % n]` — which never reads `userId` —
    // pairs every row correctly. So this is a TRANSPOSITION (Sam and You
    // swapped, Alex fixed): neither the identity, nor the reversal, nor any
    // cyclic shift. Numbers are distinct per person for the same reason.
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
    // **The door, not just the sentence.** This is a blocked ACTION, not an
    // empty state, and asserting `text` alone leaves the whole `actions` array
    // deletable with the suite still green.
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
    const longest = cursorFor("mc", "01hqz9x8k7m6n5p4r3s2t1v0w9");
    expect(longest.length).toBeLessThanOrEqual(pageCursorBudget());
  });
});
