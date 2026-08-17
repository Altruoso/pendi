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
import type { CardNode } from "./node.js";
import { renderCard } from "./render.js";
import { cardTheme } from "./theme.js";
import {
  LAST_WATCHED_LABEL,
  WATCHING_BY_POSITION,
  WATCHING_FIXTURE,
  WATCHING_PEOPLE,
  watchingSpec,
} from "./test-fixtures.js";

/**
 * Join order: Alex (6), Sam (covered), Jo (nothing), Robin (14, the viewer).
 * Position order, descending: Sam, Robin, Alex, Jo.
 *
 * The two genuinely cross — see `test-fixtures.ts`, which records how the
 * earlier fixture had them coincide and so proved nothing at all.
 */
const SPEC: WatchingCardSpec = WATCHING_FIXTURE;

/**
 * The digits a reading contains once every last-watched DATE is removed.
 *
 * A date is not a position — it is the one thing `CoveredPosition` deliberately
 * keeps while dropping the number — so a blanket "no digits" assertion would
 * fail on the warm field rather than on a leak, and would have to be weakened
 * into uselessness to pass.
 */
function positionDigits(text: string): string[] {
  return text.split(LAST_WATCHED_LABEL).join("").match(/\d+/g) ?? [];
}

/** Every string the card genuinely draws, read out of the tree `draw` returns —
 *  the same walk `card-legibility.test.ts` uses, and for the same reason: a
 *  second list of the copy is a second thing to drift. */
function drawnReadings(spec: WatchingCardSpec): string[] {
  const out: string[] = [];
  const visit = (n: CardNode): void => {
    const kids = n.props.children;
    if (typeof kids === "string") out.push(kids);
    else if (Array.isArray(kids)) {
      for (const k of kids) if (k) visit(k);
    } else if (kids && typeof kids === "object") visit(kids);
  };
  visit(watchingCard.draw(spec, cardTheme(DEFAULT_APPEARANCE)));
  return out;
}

function pngSize(png: Buffer): { width: number; height: number } {
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

describe("the watching card", () => {
  // ── Nobody is ranked ──────────────────────────────────────────────────────

  // The refusal is structural: the card sorts by `joinedAt` itself, so handing
  // it a leaderboard cannot produce one.
  it("draws join order however the caller sorted the array", async () => {
    const byPosition: WatchingCardSpec = {
      ...SPEC,
      people: WATCHING_BY_POSITION,
    };
    const a = await renderCard(watchingCard, SPEC, DEFAULT_APPEARANCE);
    const b = await renderCard(watchingCard, byPosition, DEFAULT_APPEARANCE);
    expect(b.svg).toBe(a.svg);
    expect(b.alt).toBe(a.alt);
    // The two inputs really do differ, or the assertion above is vacuous.
    expect(WATCHING_BY_POSITION.map((p) => p.name)).not.toEqual(
      WATCHING_PEOPLE.map((p) => p.name),
    );
    // And the drawn order is JOIN order, not either array's. Matched on each
    // entry's full phrase, not the bare name: "you" occurs inside "past your
    // spot", so a bare `indexOf("you")` finds Sam's reading instead of Robin's.
    expect(a.alt.indexOf("Alex on 6")).toBeLessThan(
      a.alt.indexOf("Sam past your spot"),
    );
    expect(a.alt.indexOf("Sam past your spot")).toBeLessThan(
      a.alt.indexOf("Jo has marked"),
    );
    expect(a.alt.indexOf("Jo has marked")).toBeLessThan(
      a.alt.indexOf("you on 14"),
    );
  });

  // The fixture must not accidentally BE a podium, or the samples teach a
  // reviewer the opposite of the rule while every test stays green. Drawn bar
  // widths in join order must not descend.
  it("renders a fixture that is visibly not a staircase", async () => {
    const card = await renderCard(watchingCard, SPEC, DEFAULT_APPEARANCE);
    const widths = [...(card.svg.match(/<path\b[^>]*>/g) ?? [])]
      .filter((tag) => /\bheight="10"/.test(tag))
      .map((tag) => Number(/\bwidth="([\d.]+)"/.exec(tag)?.[1] ?? 0));
    expect(widths.length).toBeGreaterThan(2);
    const descending = widths.every((w, i) => i === 0 || w <= widths[i - 1]);
    expect(descending, `bars in join order: ${widths.join(", ")}`).toBe(false);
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
    expect(alt).toContain("Sam past your spot");
    // Apart from the DATE, the only numbers in the sentence are the two places
    // at or behind the viewer's own. Sam's is not among them because it was
    // never in the spec.
    //
    // The date is excluded rather than banned: "Aug 3, 2025" is full of digits
    // and discloses no position, which is exactly why `CoveredPosition` keeps
    // the day while dropping the number.
    expect(positionDigits(alt)).toEqual(["6", "14"]);
  });

  // Fail closed, clause 3. A viewer with no place of their own is past nothing,
  // so everything is past them — exactly what `pastViewer` concludes from an
  // absent `mine.furthest`.
  it("covers every place when the viewer has none of their own", () => {
    const spec: WatchingCardSpec = {
      ...SPEC,
      people: SPEC.people.map((p) =>
        p.you ? { ...p, point: { kind: "unmarked" as const } } : p,
      ),
    };
    const alt = watchingCard.alt(spec);
    // NOT "Alex past your spot": with no viewer point there is no spot for
    // anything to be past, and saying so beneath "nothing marked on your side"
    // was one sentence contradicting itself. `CoverReason` exists for exactly
    // this distinction.
    expect(alt).not.toContain("past your spot");
    expect(alt).toContain("Alex");
    expect(alt).toContain("you have marked nothing yet");
    expect(alt).toContain("the others' places are not shown");
    // Alex's 6 was an `open` point in the spec and is still not printed.
    expect(positionDigits(alt)).toEqual([]);
  });

  /**
   * The only two shapes that draw a cover LABEL, shared by both tests below.
   *
   * **Stripping `lastWatched` is what makes them reach the labels at all.** A
   * covered row with a day renders `"Last watched …"` and never a cover label —
   * so `WATCHING_FIXTURE`, whose only covered point carries one, draws neither
   * constant. A test scanning it enforces nothing about either. That is exactly
   * how the declarative-form test below came to check one of the two readings it
   * names: its inputs never constructed the case in its own title.
   *
   * Hoisted rather than rebuilt per test for the same reason `SPECS` is shared
   * in `card-legibility.test.ts` — two copies of a branch list drift, and the
   * drift is always in the direction of testing less.
   */
  const strippedOfDay = (
    people: WatchingCardSpec["people"],
  ): WatchingCardSpec["people"] =>
    people.map((p) =>
      p.point.kind === "covered" ? { ...p, point: { kind: "covered" } } : p,
    );

  /** A viewer with a spot of their own: covered rows read `COVER_PAST`. */
  const WITH_SPOT: WatchingCardSpec = {
    ...SPEC,
    people: strippedOfDay(SPEC.people),
  };
  /** No viewer point at all: covered rows read `COVER_UNPLACED`. */
  const NO_SPOT: WatchingCardSpec = {
    ...SPEC,
    people: strippedOfDay(SPEC.people.filter((p) => !p.you)),
  };

  // Which label is drawn is a fact about the VIEWER rather than about the row.
  it("says 'Not shown yet' to a viewer with no spot, never 'Past your spot'", () => {
    const drawn = drawnReadings(NO_SPOT);
    expect(drawn).toContain("Not shown yet");
    expect(drawn).not.toContain("Past your spot");

    // …and with a spot, the other way round.
    const drawnWith = drawnReadings(WITH_SPOT);
    expect(drawnWith).toContain("Past your spot");
    expect(drawnWith).not.toContain("Not shown yet");
  });

  /**
   * Neither reading may instruct: the card cannot be tapped, so a verb aimed at
   * the reader promises an affordance that is not there.
   *
   * **Both shapes, because the property is about both constants.** An earlier
   * version scanned `NO_SPOT` and bare `SPEC` — and bare `SPEC` draws
   * `"Last watched …"`, not `COVER_PAST`. So rewording `COVER_PAST` into a
   * button label left this passing, while the test's name and comment claimed it
   * covered two. The only thing protecting that half was an exact-string pin in
   * the sibling test above, which certifies the change rather than the property:
   * the same edit that reworded the constant would have updated it.
   */
  it("states both cover readings as facts, never as instructions", () => {
    for (const spec of [NO_SPOT, WITH_SPOT]) {
      for (const line of drawnReadings(spec)) {
        expect(line, line).not.toMatch(
          /^(show|tap|open|press|see|click|reveal|find out)\b/i,
        );
      }
    }
  });

  // Fail closed the OTHER way, which the first version did not. A caller that
  // branched wrong — an `open` point that is nonetheless past the boundary —
  // used to leak the numeral into the reading and into `alt`, because the bar
  // was clamped but the words were not. "Fails closed" has to mean both.
  it("covers a mis-branched open point that is past the viewer", async () => {
    const misbranched: WatchingCardSpec = {
      ...SPEC,
      people: SPEC.people.map((p) =>
        p.name === "Sam"
          ? { ...p, point: { kind: "open" as const, furthest: 99 } }
          : p,
      ),
    };
    const alt = watchingCard.alt(misbranched);
    expect(alt).not.toContain("99");
    expect(alt).toContain("Sam past your spot");
    const card = await renderCard(
      watchingCard,
      misbranched,
      DEFAULT_APPEARANCE,
    );
    expect(card.alt).not.toContain("99");
  });

  // `CoveredPosition` keeps the last-watched day when it covers a position,
  // because the day "is not a position and cannot spoil one" and is the whole
  // of the warm reading the field exists for.
  it("carries the last-watched day through a covered point", () => {
    expect(watchingCard.alt(SPEC)).toContain(
      `Sam past your spot (last watched ${LAST_WATCHED_LABEL})`,
    );
  });

  // The two surfaces say deliberately different amounts, and each has to be
  // checked against what it is FOR: the card leans on the thread and spends its
  // width on the day; `alt` has no width and must stand alone.
  it("says less on the card than in the alt, and loses nothing", () => {
    const spec: WatchingCardSpec = { ...SPEC, people: WATCHING_PEOPLE };
    const drawn = drawnReadings(spec);
    expect(drawn).toContain(`Last watched ${LAST_WATCHED_LABEL}`);
    // Sam's row does not repeat what the dashed thread already says…
    expect(drawn).not.toContain(
      `Past your spot (last watched ${LAST_WATCHED_LABEL})`,
    );
    // …but the alt, which has no thread, says both.
    const alt = watchingCard.alt(spec);
    expect(alt).toContain("Sam past your spot");
    expect(alt).toContain(`last watched ${LAST_WATCHED_LABEL}`);
  });

  // A covered place with no day to give falls back to the app's other line.
  it("says the spot phrase when there is no day to show", () => {
    const spec: WatchingCardSpec = {
      ...SPEC,
      people: SPEC.people.map((p) =>
        p.name === "Sam" ? { ...p, point: { kind: "covered" as const } } : p,
      ),
    };
    expect(drawnReadings(spec)).toContain("Past your spot");
  });

  // ── Identity rides along, and is never drawn ──────────────────────────────
  //
  // `WatchingCardPerson.id` exists for the mint route, which needs the checked
  // set and the drawn set to be ONE set. The renderer is handed it because a
  // spec is one object and nothing strips it — so the obligation lands here: a
  // picture posted into a channel must publish the display name somebody chose
  // and never the identifier the database knows them by.
  it("never prints a person's id, on the card or in the alt", () => {
    // Ids sharing no substring with any drawn word, so a hit is a hit rather
    // than a coincidence with the name beside it.
    const spec: WatchingCardSpec = {
      ...SPEC,
      people: SPEC.people.map((p, i) => ({ ...p, id: `zzidentity${i}zz` })),
      viewerId: "zzidentity3zz",
    };
    const surfaces = [watchingCard.alt(spec), ...drawnReadings(spec)];
    for (const person of spec.people) {
      for (const surface of surfaces) {
        expect(surface, surface).not.toContain(person.id);
      }
    }
    // The card is genuinely saying things, or the loop above asserted nothing
    // about four surfaces that happened to be empty.
    expect(surfaces.join("\n")).toContain("Sam");
    expect(surfaces.join("\n")).toContain("Dungeon Meshi");
  });

  it("says in words what the picture says", () => {
    expect(watchingCard.alt(SPEC)).toBe(
      `Dungeon Meshi, in episodes — Alex on 6, Sam past your spot (last watched ${LAST_WATCHED_LABEL}), Jo has marked nothing yet, you on 14.`,
    );
  });

  // ── Drawing ───────────────────────────────────────────────────────────────

  // A dash is a claim about pixels only the vector can settle: satori drops the
  // `borderStyle` shorthand and draws solid without complaining, which is how a
  // previous round shipped solid lines under a comment explaining why dashed
  // was right.
  it("actually dashes the threads and the boundary", async () => {
    const card = await renderCard(watchingCard, SPEC, DEFAULT_APPEARANCE);
    // One covered person (Sam) draws a thread; the boundary is one tick per
    // row, four of them, because the rows are two lines tall and a full-height
    // rule would strike through every name.
    expect(card.svg.match(/stroke-dasharray/g) ?? []).toHaveLength(5);
  });

  // With no boundary there is no "where you are" to mark, and a tick at the
  // origin would claim one. The threads remain — one per person with a place.
  it("draws no boundary tick when the viewer has no place", async () => {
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
    const solo: WatchingCardSpec = watchingSpec({
      title: "Piranesi",
      unit: "chapters",
      people: [
        {
          id: "user:robin",
          name: "Robin",
          joinedAt: "2026-07-02T10:00:00.000Z",
          point: { kind: "open", furthest: 4 },
          you: true,
        },
      ],
    });
    const card = await renderCard(watchingCard, solo, DEFAULT_APPEARANCE);
    expect(pngSize(card.png).width).toBe(watchingCard.size(solo).width * 2);
    expect(card.alt).toBe("Piranesi, in chapters — you on 4.");
  });

  // The overflow is dropped by JOIN TIME — dropping the lowest places would be
  // a ranking performed by omission — and the viewer is kept whenever they
  // joined, because the boundary line is theirs to anchor.
  it("keeps the viewer when they joined too late to fit", () => {
    const many: WatchingCardSpec = watchingSpec({
      title: "A long-running thing",
      people: [
        ...Array.from({ length: 8 }, (_, i) => ({
          id: `user:person-${i}`,
          name: `Person ${i}`,
          joinedAt: `2026-07-0${i + 1}T10:00:00.000Z`,
          point: { kind: "covered" as const },
        })),
        {
          id: "user:robin",
          name: "Robin",
          joinedAt: "2026-07-20T10:00:00.000Z",
          point: { kind: "open" as const, furthest: 3 },
          you: true,
        },
      ],
    });
    const alt = watchingCard.alt(many);
    expect(alt).toContain("you on 3");
    expect(alt).toContain("and 3 more");
    // Person 0 joined first and is kept; Person 5 is past the cap and is not.
    expect(alt).toContain("Person 0");
    expect(alt).not.toContain("Person 6");
  });

  // A watcher binds nothing and has no place at all, so the gate assumes the
  // very start and covers everything — `CoverReason`'s `unplaced`. The card is
  // honest rather than empty, and the numbers stay one tap away in the app,
  // which is the "revealed on ask" mechanism itself.
  it("draws a watcher's view without any places", async () => {
    const watcher: WatchingCardSpec = watchingSpec(
      {
        title: "Dungeon Meshi",
        unit: "episodes",
        people: SPEC.people.filter((p) => !p.you),
        note: "Nothing spoiled — open it when you want the numbers.",
      },
      // No `you` row to read an id off — a watcher is the case that needs one.
      "user:robin",
    );
    const card = await renderCard(watchingCard, watcher, DEFAULT_APPEARANCE);
    expect(positionDigits(card.alt)).toEqual([]);
    // Never the spot phrase — a watcher has no spot for anything to be past.
    expect(card.alt).not.toContain("past your spot");
    expect(card.alt).toContain("Sam");
    // The last-watched day still crosses, because it is not a position — it is
    // what keeps a watcher's card company rather than a redaction.
    expect(card.alt).toContain(`last watched ${LAST_WATCHED_LABEL}`);
  });

  // A place of 0 is real (an episode 0, a prologue chapter) and is not the same
  // as having marked nothing — the wire keeps them apart deliberately, so the
  // picture must too.
  it("tells a place of zero apart from having marked nothing", async () => {
    const spec: WatchingCardSpec = watchingSpec({
      title: "Serial Experiments Lain",
      people: [
        {
          id: "user:robin",
          name: "Robin",
          joinedAt: "2026-07-01T10:00:00.000Z",
          point: { kind: "open", furthest: 0 },
          you: true,
        },
        {
          id: "user:alex",
          name: "Alex",
          joinedAt: "2026-07-02T10:00:00.000Z",
          point: { kind: "unmarked" },
        },
      ],
    });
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
    const spec: WatchingCardSpec = watchingSpec({
      title: "Dungeon Meshi",
      people: [
        {
          id: "user:robin",
          name: "Robin",
          joinedAt: "2026-07-01T10:00:00.000Z",
          point: { kind: "open", furthest: 14 },
          you: true,
        },
        {
          id: "user:alex",
          name: "Alex",
          joinedAt: "2026-07-02T10:00:00.000Z",
          point: { kind: "open", furthest: 14 },
        },
      ],
    });
    const card = await renderCard(watchingCard, spec, DEFAULT_APPEARANCE);
    // No thread for either — the only dashes are the two boundary ticks, one
    // per row, and both rows draw an identical full-width bar.
    expect(card.svg.match(/stroke-dasharray/g) ?? []).toHaveLength(2);
    const widths = [...(card.svg.match(/<path\b[^>]*>/g) ?? [])]
      .filter((tag) => /\bheight="10"/.test(tag))
      .map((tag) => /\bwidth="([\d.]+)"/.exec(tag)?.[1]);
    expect(widths).toHaveLength(2);
    expect(widths[0]).toBe(widths[1]);
  });
});
