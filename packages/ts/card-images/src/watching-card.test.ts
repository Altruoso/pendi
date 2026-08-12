// The watching-together card, held to the two rules that shaped it.
//
// Both are product rules with a history, so both are tested as behaviour rather
// than trusted to a docblock: nobody is ranked
// (`MediaComparisonMemberProgress`), and a place past the viewer's own is not
// said at rest (docs/WATCHING-TOGETHER.md). `media-comparison.test.ts` in
// @pendi/types already makes the first one executable for the WIRE shape; this
// is the same refusal, made executable for the PICTURE.
//
// Text renders as glyph paths, not `<text>`, so every claim about WORDS is made
// against `alt` — which is also the surface a screen reader and a text-only
// platform actually get, and therefore the one that must not leak what the
// drawing withheld.

import { DEFAULT_APPEARANCE } from "@pendi/types";
import { describe, expect, it } from "vitest";
import { watchingCard, type WatchingCardSpec } from "./cards/index.js";
import { renderCard } from "./render.js";

/** Sam joined first and is further along; Alex joined last and is behind. So
 *  join order and position order DISAGREE, which is what makes the ordering
 *  test mean something. */
const SPEC: WatchingCardSpec = {
  title: "Dungeon Meshi",
  unit: "episodes",
  people: [
    {
      name: "Sam",
      joinedAt: "2026-07-01T10:00:00.000Z",
      point: { kind: "covered" },
    },
    {
      name: "Robin",
      joinedAt: "2026-07-02T10:00:00.000Z",
      point: { kind: "open", furthest: 14 },
      you: true,
    },
    {
      name: "Alex",
      joinedAt: "2026-07-03T10:00:00.000Z",
      point: { kind: "open", furthest: 6 },
    },
    {
      name: "Jo",
      joinedAt: "2026-07-04T10:00:00.000Z",
      point: { kind: "unmarked" },
    },
  ],
  note: "You are all somewhere in the same story, which is the whole point.",
};

function pngSize(png: Buffer): { width: number; height: number } {
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

describe("the watching card", () => {
  // ── Nobody is ranked ──────────────────────────────────────────────────────

  // The refusal is structural: the card sorts by `joinedAt` itself, so handing
  // it a leaderboard cannot produce one. Position order here is the exact
  // reverse of join order, so a card that honoured the input would differ.
  it("draws join order however the caller sorted the array", async () => {
    const byPosition: WatchingCardSpec = {
      ...SPEC,
      // Descending by position — the leaderboard a careless caller would build.
      people: [SPEC.people[1], SPEC.people[2], SPEC.people[3], SPEC.people[0]],
    };
    const a = await renderCard(watchingCard, SPEC, DEFAULT_APPEARANCE);
    const b = await renderCard(watchingCard, byPosition, DEFAULT_APPEARANCE);
    expect(b.svg).toBe(a.svg);
    expect(b.alt).toBe(a.alt);
    // And the order really is join order, not the array's.
    expect(a.alt.indexOf("Sam")).toBeLessThan(a.alt.indexOf("you"));
    expect(a.alt.indexOf("you")).toBeLessThan(a.alt.indexOf("Alex"));
    expect(a.alt.indexOf("Alex")).toBeLessThan(a.alt.indexOf("Jo"));
  });

  // The same sweep `media-comparison.test.ts` runs over the wire shape, run
  // over the words this card actually emits. A name list only catches the
  // spellings somebody thought of, so the regex is the real guard.
  it("says nothing that ranks anybody", () => {
    const alt = watchingCard.alt(SPEC);
    expect(alt).not.toMatch(
      /rank|place\s*\d|standing|score|ahead|behind|lead|percent|%|winner|fastest|streak|versus|\bvs\b|first to|finished|complete/i,
    );
  });

  // ── A place past the viewer is not said ───────────────────────────────────

  it("prints no number for somebody past the viewer", () => {
    const alt = watchingCard.alt(SPEC);
    expect(alt).toContain("Sam further along");
    // The only numbers in the sentence are the two places at or behind the
    // viewer's own. Sam's is not among them because it was never in the spec.
    expect(alt.match(/\d+/g)).toEqual(["14", "6"]);
  });

  // Fail closed. A viewer with no place of their own is past nothing, so
  // everything is past them — which is exactly what `pastViewer` concludes from
  // an absent `mine.furthest`, and a caller who forgot to gate gets a covered
  // card rather than a leak.
  it("covers every place when the viewer has none of their own", () => {
    const spec: WatchingCardSpec = {
      ...SPEC,
      people: SPEC.people.map((p) =>
        p.you ? { ...p, point: { kind: "unmarked" as const } } : p,
      ),
    };
    const alt = watchingCard.alt(spec);
    expect(alt).toContain("Alex further along");
    expect(alt).toContain("you have marked nothing yet");
    expect(alt).toContain("the others' places are not shown");
    // Alex's 6 was an `open` point in the spec and is still not printed.
    expect(alt).not.toMatch(/\d/);
  });

  it("says in words what the picture says", () => {
    expect(watchingCard.alt(SPEC)).toBe(
      "Dungeon Meshi, in episodes — Sam further along, you on 14, Alex on 6, Jo has marked nothing yet.",
    );
  });

  // ── Drawing ───────────────────────────────────────────────────────────────

  // A dash is a claim about pixels only the vector can settle: satori drops the
  // `borderStyle` shorthand and draws solid without complaining, which is how a
  // previous round shipped solid lines under a comment explaining why dashed
  // was right.
  it("actually dashes the threads and the boundary", async () => {
    const card = await renderCard(watchingCard, SPEC, DEFAULT_APPEARANCE);
    // One covered person (Sam), plus the viewer's boundary line.
    expect(card.svg.match(/stroke-dasharray/g) ?? []).toHaveLength(2);
  });

  // With no boundary there is no "where you are" to mark, and a line at the
  // origin would claim one. The threads remain — one per person with a place.
  it("draws no boundary line when the viewer has no place", async () => {
    const spec: WatchingCardSpec = {
      ...SPEC,
      people: SPEC.people.map((p) =>
        p.you ? { ...p, point: { kind: "unmarked" as const } } : p,
      ),
    };
    const card = await renderCard(watchingCard, spec, DEFAULT_APPEARANCE);
    // Sam and Alex are both covered now; Jo and the viewer marked nothing.
    expect(card.svg.match(/stroke-dasharray/g) ?? []).toHaveLength(2);
  });

  // "A participant who bound their copy and has marked NOTHING still appears …
  // leaving them out would read as having left. Absence is never a low score."
  it("keeps somebody who has marked nothing", () => {
    expect(watchingCard.alt(SPEC)).toContain("Jo has marked nothing yet");
  });

  // "A single entry is a complete answer, not a half-loaded one."
  it("draws one participant as a complete answer", async () => {
    const solo: WatchingCardSpec = {
      title: "Piranesi",
      unit: "chapters",
      people: [
        {
          name: "Robin",
          joinedAt: "2026-07-02T10:00:00.000Z",
          point: { kind: "open", furthest: 4 },
          you: true,
        },
      ],
    };
    const card = await renderCard(watchingCard, solo, DEFAULT_APPEARANCE);
    expect(pngSize(card.png).width).toBe(watchingCard.size(solo).width * 2);
    expect(card.alt).toBe("Piranesi, in chapters — you on 4.");
  });

  // The overflow is dropped by JOIN TIME — dropping the lowest places would be
  // a ranking performed by omission — and the viewer is kept whenever they
  // joined, because the boundary line is theirs to anchor.
  it("keeps the viewer when they joined too late to fit", () => {
    const many: WatchingCardSpec = {
      title: "A long-running thing",
      people: [
        ...Array.from({ length: 8 }, (_, i) => ({
          name: `Person ${i}`,
          joinedAt: `2026-07-0${i + 1}T10:00:00.000Z`,
          point: { kind: "covered" as const },
        })),
        {
          name: "Robin",
          joinedAt: "2026-07-20T10:00:00.000Z",
          point: { kind: "open" as const, furthest: 3 },
          you: true,
        },
      ],
    };
    const alt = watchingCard.alt(many);
    expect(alt).toContain("you on 3");
    expect(alt).toContain("and 3 more");
    // Person 0 joined first and is kept; Person 5 is past the cap and is not.
    expect(alt).toContain("Person 0");
    expect(alt).not.toContain("Person 6");
  });

  // A watcher binds nothing and has no place at all, so everything is past
  // them. The card is honest rather than empty, and the numbers stay one tap
  // away in the app — which is the "revealed on ask" mechanism itself.
  it("draws a watcher's view without any places", async () => {
    const watcher: WatchingCardSpec = {
      title: "Dungeon Meshi",
      unit: "episodes",
      people: SPEC.people.filter((p) => !p.you),
      note: "Nothing spoiled — open it when you want the numbers.",
    };
    const card = await renderCard(watchingCard, watcher, DEFAULT_APPEARANCE);
    expect(card.alt).not.toMatch(/\d/);
    expect(card.alt).toContain("Sam further along");
  });

  // A place of 0 is real (an episode 0, a prologue chapter) and is not the same
  // as having marked nothing — the wire keeps them apart deliberately, so the
  // picture must too.
  it("tells a place of zero apart from having marked nothing", async () => {
    const spec: WatchingCardSpec = {
      title: "Serial Experiments Lain",
      people: [
        {
          name: "Robin",
          joinedAt: "2026-07-01T10:00:00.000Z",
          point: { kind: "open", furthest: 0 },
          you: true,
        },
        {
          name: "Alex",
          joinedAt: "2026-07-02T10:00:00.000Z",
          point: { kind: "unmarked" },
        },
      ],
    };
    expect(watchingCard.alt(spec)).toBe(
      "Serial Experiments Lain — you on 0, Alex has marked nothing yet.",
    );
    // And it draws: a zero place is at the boundary, so there is a bar and a
    // boundary line, and nothing throws on the divide-by-zero it invites.
    const card = await renderCard(watchingCard, spec, DEFAULT_APPEARANCE);
    expect(card.svg).toContain("<svg");
  });

  // Two people at the same place must be indistinguishable: the boundary is
  // where the viewer is, and somebody who has reached it is not "tied", they
  // are simply there too.
  it("draws somebody at the viewer's own place exactly like the viewer", async () => {
    const spec: WatchingCardSpec = {
      title: "Dungeon Meshi",
      people: [
        {
          name: "Robin",
          joinedAt: "2026-07-01T10:00:00.000Z",
          point: { kind: "open", furthest: 14 },
          you: true,
        },
        {
          name: "Alex",
          joinedAt: "2026-07-02T10:00:00.000Z",
          point: { kind: "open", furthest: 14 },
        },
      ],
    };
    const card = await renderCard(watchingCard, spec, DEFAULT_APPEARANCE);
    // No thread for either — only the boundary line is dashed.
    expect(card.svg.match(/stroke-dasharray/g) ?? []).toHaveLength(1);
  });
});
