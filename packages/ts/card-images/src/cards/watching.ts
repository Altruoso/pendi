// Where everybody has got to in one title — and where the picture refuses to
// say. "Watching together" (docs/WATCHING-TOGETHER.md) drawn as an image.
//
// Two of that document's rules are enforced STRUCTURALLY here rather than by
// what `draw` chooses to print, because `CardImage.spec` is STORED
// (docs/CARD_IMAGES.md) and a spec carrying what the picture hides would
// persist the spoiler in the database:
//
//  - **Nobody is ranked.** Every person carries `joinedAt` and this card sorts
//    by it ITSELF, so a caller handing over a position-sorted array still gets a
//    join-ordered picture. `completedAt` is not in the spec at all.
//  - **A covered point carries NO position** — see {@link WatchingCardPoint}.
//    A bar length IS a number, so a covered point draws a thread with no
//    terminus; drawing the mark to scale while hiding the numeral would be the
//    same disclosure in a costume.
//
// **Adding a field to this spec is a wire change.** `@pendi/bot-core` MIRRORS
// `WatchingCardSpec` rather than importing it — it is a chat SDK with no use for
// satori, a wasm rasteriser and five typefaces — so a field added here is one
// the bot keeps not sending, no `tsc` notices, and the mint route's consent
// parse rejects the spec into a 403 that bot-core swallows by design.
// `apps/pendi/api/src/cards/cards.mirror.spec.ts` is where that goes red; add
// the field to the mirror in the same change.

import { box, type CardNode, text } from "../node.js";
import type { CardDefinition } from "../render.js";
import type { CardTheme } from "../theme.js";

/**
 * Where one person is, as this card is ALLOWED to draw them.
 *
 * **The caller picks the branch, with `pastViewer` in app-core's
 * `media-comparison-view.ts` — call that function, never re-derive it.** Its
 * first clause is the one worth naming here because it is the easiest to lose:
 * somebody who has FINISHED is covered whatever the numbers say, since
 * completion's mere presence tells a viewer three episodes in that the story
 * has an ending.
 */
export type WatchingCardPoint =
  /** At or behind the viewer's own point — nothing to protect, so the number
   *  shows. `furthest` may legitimately be 0 (an episode 0, a prologue). */
  | { kind: "open"; furthest: number }
  /** Past the viewer's own point, so it carries NO position. It DOES carry the
   *  last-watched day, as `CoveredPosition` does: a day is not a position and
   *  cannot spoil one, and without it the row reads as a redaction rather than
   *  as company. */
  | { kind: "covered"; lastWatched?: string }
  /** Bound their copy and marked nothing — absent, never 0. */
  | { kind: "unmarked" };

export interface WatchingCardPerson {
  /**
   * The `userId` of the person on this row. **Nothing draws it** — that is what
   * {@link WatchingCardSpec.comparisonId} explains, and it is what the mint
   * route checks.
   *
   * It sits ON the row rather than in a list beside `people`, so no row can be
   * drawn without being checked. Required on EVERY row, the viewer's included:
   * exempting that one buys nothing (`viewerId` already pins it) and costs the
   * property worth having, which is a rule with no clause after it.
   */
  id: string;
  /** Unused for the viewer, who is addressed as "you". */
  name: string;
  /** The ONLY ordering this card honours. Carried so the refusal to rank is
   *  executable here rather than trusted to every caller. */
  joinedAt: string;
  point: WatchingCardPoint;
  you?: boolean;
}

export interface WatchingCardSpec {
  /**
   * Which comparison this is a picture of.
   *
   * **Identity, not content: `draw` and `alt` read every field of this spec
   * EXCEPT this one, {@link WatchingCardSpec.viewerId} and each person's
   * {@link WatchingCardPerson.id}.** Stated as an exception rather than a list
   * of what IS drawn, because such a list goes stale silently — `joinedAt` and
   * `you` are both genuinely drawn, and an enumeration omitting them would teach
   * the next reader they are metadata too. `watching-card.test.ts` asserts it
   * against both surfaces rather than leaving it claimed here.
   *
   * The three exist for the mint route. A card image is served from an
   * unauthenticated URL for as long as its row lives, so minting is the ONLY
   * moment anything can be checked, and this is the one card carrying other
   * people's rows: `card-mint-policy.ts` re-derives at mint whether the minter
   * is still entitled to attribute a row to each person, which it cannot ask at
   * all of a spec that declines to say which comparison it is of.
   *
   * Required rather than optional, because a spec missing any of the three
   * parses fine and 403s at mint — a runtime failure `tsc` cannot see.
   */
  comparisonId: string;
  /** Whose spoiler frontier this card was drawn to. Stated rather than implied
   *  precisely so the server can DISAGREE: a member is entitled to a card of
   *  their own view only, and one computed against somebody else's frontier
   *  uncovers material the minter has not reached. */
  viewerId: string;
  /** Caller-supplied and unguardable: whatever a catalog returned, so it can
   *  carry scripts the `-latin-` font subsets render as tofu. Nothing here can
   *  prevent that — see `card-legibility.test.ts`. */
  title: string;
  /** "episodes", "chapters". A point is still a point without a noun for it. */
  unit?: string;
  /**
   * The bound, accepted participants the viewer may see. Order is IRRELEVANT —
   * this card sorts by `joinedAt` — so a caller cannot pre-rank. Join the
   * progress array to the member list on `userId` first: the two differ in
   * length AND in tiebreaker.
   *
   * This is also the spec's statement of WHOSE rows the card carries, and the
   * only one: there is no second field in which to declare something else. What
   * it binds is ATTRIBUTION, not the caption — a row's `name` is unverified
   * text, so a card may print a name belonging to nobody in this array; what it
   * cannot do is attribute a row to them.
   *
   * A single entry is a complete answer, never an empty state.
   */
  people: WatchingCardPerson[];
  /** The caller writes it; this card never invents encouragement. */
  note?: string;
}

// Every row states its own height and `size()` adds them up, so the card's
// height and its contents cannot disagree.

const WIDTH = 400;
const PAD_X = 20;
const PAD_Y = 18;
const ROW_TITLE = 27;
const GAP_PLOT = 14;
const ROW_LABEL = 15;
const GAP_LABEL_TRACK = 5;
const BAR_H = 10;
/** Two lines, as the balance card's row is — which is what gives the reading
 *  room to say "Past your spot" rather than a phrase invented to fit. */
const ROW_PERSON = ROW_LABEL + GAP_LABEL_TRACK + BAR_H;
const ROW_GAP = 9;
const GAP_FOOTER = 12;
const ROW_FOOTER = 14;
const ROW_NOTE = 34;
const NOTE_LINE_HEIGHT = 1.35;

const INNER = WIDTH - PAD_X * 2;
/** FIXED rather than a share of the data: a beyond-zone whose width varied with
 *  the furthest point would encode the very number it withholds. */
const BEYOND_W = 64;
const KNOWN_W = INNER - BEYOND_W;
/** Someone who has marked anything never renders as nothing. */
const MIN_BAR = 3;

/** Rows carried before the picture starts saying "+N more". */
const MAX_ROWS = 6;

/**
 * The app's own words for a covered place — `coverLabel()` in
 * `media-comparison-view.ts`, which returns one of exactly two.
 *
 * **Two, because they answer different questions.** `CoverReason` is a fact
 * about the VIEWER rather than about the person on the row, and its docstring
 * gives the rule this card broke once: *"'past your spot' is meaningless said to
 * somebody who has no spot."* A watcher binds nothing, so every row on their
 * card was covered for want of a viewer point — and every row told them
 * something was past a place they had never been given, directly beneath an alt
 * sentence saying their own side was blank.
 *
 * `bound === null` is exactly `unplaced`: the gate assumed the very start and
 * covered everything.
 */
const COVER_PAST = "Past your spot";
/**
 * **Deliberately NOT `coverLabel('unplaced')`, which returns "Show how far".**
 * In the app that string is a `<Button>` label offering the one-tap reveal, and
 * a picture has no tap — printing a button's words as a static caption
 * instructs somebody to do a thing the surface cannot do. "Past your spot"
 * transfers because it states a FACT; this state needs a fact of its own.
 */
const COVER_UNPLACED = "Not shown yet";

/** Ascending by join time, ties left in the caller's order (the sort is
 *  stable). Never by position. */
function ordered(people: WatchingCardPerson[]): WatchingCardPerson[] {
  return [...people].sort((a, b) =>
    a.joinedAt < b.joinedAt ? -1 : a.joinedAt > b.joinedAt ? 1 : 0,
  );
}

/**
 * The overflow is dropped by JOIN TIME, never by point: dropping the lowest
 * positions would be a ranking performed by omission. The viewer is always
 * kept, whenever they joined — the boundary is theirs, and a picture without it
 * has nothing to draw the boundary against.
 */
function drawnRows(spec: WatchingCardSpec): {
  people: WatchingCardPerson[];
  hidden: number;
} {
  const all = ordered(spec.people);
  if (all.length <= MAX_ROWS) return { people: all, hidden: 0 };
  const head = all.slice(0, MAX_ROWS);
  const you = all.find((p) => p.you);
  if (!you || head.includes(you)) {
    return { people: head, hidden: all.length - head.length };
  }
  const kept = [...all.slice(0, MAX_ROWS - 1), you];
  return { people: kept, hidden: all.length - kept.length };
}

/** The scale the known region is drawn against. `null` is the honest answer for
 *  a WATCHER, who binds nothing, and for a participant who has marked nothing —
 *  and it covers everything. */
function boundary(spec: WatchingCardSpec): number | null {
  const you = spec.people.find((p) => p.you);
  return you?.point.kind === "open" ? you.point.furthest : null;
}

/**
 * Fails CLOSED in BOTH directions a caller can get wrong: no boundary at all
 * covers everything, and an `open` point nonetheless past the boundary is
 * covered anyway. The second matters because the bar is clamped to `KNOWN_W`
 * either way, so a mis-branched point leaks nothing geometrically — but its
 * NUMERAL still escapes into the reading and into `alt`.
 */
function covered(person: WatchingCardPerson, bound: number | null): boolean {
  if (person.point.kind === "unmarked") return false;
  if (person.point.kind === "covered") return true;
  if (bound === null) return true;
  return person.point.furthest > bound;
}

/** In px. */
function pointWidth(furthest: number, bound: number): number {
  // A boundary of 0 is a real place (a marked episode 0), not an absence: the
  // only points at or behind it are 0 itself, and they sit AT the line.
  if (bound <= 0) return KNOWN_W;
  return Math.min(1, furthest / bound) * KNOWN_W;
}

function plotHeight(rows: number): number {
  const n = Math.max(rows, 1);
  return n * ROW_PERSON + (n - 1) * ROW_GAP;
}

function bodyHeight(spec: WatchingCardSpec): number {
  return (
    PAD_Y * 2 +
    ROW_TITLE +
    GAP_PLOT +
    plotHeight(drawnRows(spec).people.length) +
    GAP_FOOTER +
    ROW_FOOTER +
    (spec.note ? ROW_NOTE : 0)
  );
}

/**
 * **It counts nothing about people, deliberately.** A count would invent a
 * number the app refuses to show, and would be wrong on its own terms: `people`
 * is BOUND PARTICIPANTS only, so it undercounts a comparison with watchers in
 * it. What is left is the unit, and how many rows the PICTURE dropped — a fact
 * about this drawing that a reader cannot otherwise know.
 */
function footerLine(spec: WatchingCardSpec): string {
  const { hidden } = drawnRows(spec);
  return [spec.unit, hidden > 0 ? `+${hidden} more` : null]
    .filter(Boolean)
    .join(" · ");
}

function reading(person: WatchingCardPerson, bound: number | null): string {
  if (covered(person, bound)) {
    const day =
      person.point.kind === "covered" ? person.point.lastWatched : undefined;
    // **The drawn reading and `alt` say different amounts here, on purpose.**
    // The THREAD already encodes "past your spot" unambiguously, so the words
    // spend the row's width on the one thing the drawing cannot show — the day.
    // Saying both does not fit: at 40 characters it shrinks the name column
    // until "Sam" renders as "S" in OpenDyslexic. `alt` has no width limit and
    // must stand alone under bot-core's floor, so it says both.
    if (day) return `Last watched ${day}`;
    return bound === null ? COVER_UNPLACED : COVER_PAST;
  }
  if (person.point.kind === "open") return `on ${person.point.furthest}`;
  return "nothing marked yet";
}

function personRow(
  person: WatchingCardPerson,
  bound: number | null,
  t: CardTheme,
): CardNode {
  const hidden = covered(person, bound);
  const open = !hidden && person.point.kind === "open" ? person.point : null;
  // With no boundary there is no known region, so the whole track is "somewhere
  // past you".
  const threadLeft = bound === null ? 0 : KNOWN_W;
  /** A COVERED place is past the entire known region by definition, so it FILLS
   *  that region and the thread carries on from the end of it — a thread alone
   *  leaves the row blank up to the boundary. */
  const barW =
    bound === null
      ? 0
      : hidden
        ? KNOWN_W
        : open !== null
          ? Math.max(MIN_BAR, pointWidth(open.furthest, bound))
          : 0;

  return box(
    { flexDirection: "column", width: INNER, flexShrink: 0 },

    box(
      {
        height: ROW_LABEL,
        width: INNER,
        alignItems: "baseline",
        justifyContent: "space-between",
      },
      box(
        { flexShrink: 1, overflow: "hidden" },
        text(
          {
            fontSize: 11,
            fontWeight: person.you ? 500 : 400,
            color: t.token("foreground"),
            display: "-webkit-box",
            WebkitBoxOrient: "vertical",
            WebkitLineClamp: 1,
            overflow: "hidden",
          },
          person.you ? "you" : person.name,
        ),
      ),
      text(
        {
          fontSize: 11,
          flexShrink: 0,
          // Never the accent: at 11px this is body text, and `mark` clears 3:1
          // for a graphical object, not the 4.5:1 small text needs (DESIGN.md).
          color:
            open === null ? t.token("muted-foreground") : t.token("foreground"),
          whiteSpace: "nowrap",
        },
        reading(person, bound),
      ),
    ),

    box(
      {
        position: "relative",
        width: INNER,
        height: BAR_H,
        flexShrink: 0,
        marginTop: GAP_LABEL_TRACK,
        alignItems: "center",
      },
      barW > 0 &&
        box({
          width: barW,
          height: BAR_H,
          borderRadius: BAR_H / 2,
          backgroundColor: t.mark,
        }),
      // No terminus and no cap, because an end would be a position — and it
      // runs to the track's own edge, so the picture visibly continues past
      // what it will say.
      //
      // Per-SIDE style, never the `borderStyle` shorthand: satori drops the
      // shorthand silently and draws solid, which no colour assertion catches.
      hidden &&
        box({
          position: "absolute",
          left: threadLeft,
          top: (BAR_H - 1) / 2,
          width: INNER - threadLeft,
          height: 0,
          borderTopWidth: 1,
          borderTopStyle: "dashed",
          borderTopColor: t.token("muted-foreground"),
        }),
      // On TOP of the bar, as `progress.ts`'s goal line is. One tick per row
      // rather than a rule down the plot: the rows are two lines tall, and a
      // full-height rule would strike through every name.
      bound !== null &&
        box({
          position: "absolute",
          left: KNOWN_W,
          top: -2,
          width: 0,
          height: BAR_H + 4,
          borderLeftWidth: 1,
          borderLeftStyle: "dashed",
          borderLeftColor: t.token("muted-foreground"),
        }),
    ),
  );
}

export const watchingCard: CardDefinition<WatchingCardSpec> = {
  kind: "watching",

  size: (spec) => ({ width: WIDTH, height: bodyHeight(spec) }),

  alt(spec) {
    const { people, hidden } = drawnRows(spec);
    const bound = boundary(spec);
    if (people.length === 0) {
      return `${spec.title} — nobody's place to show yet.`;
    }
    // `alt` withholds exactly what the picture does, and for the same
    // structural reason: a covered point has no position in it to print.
    const places = people.map((p) => {
      const who = p.you ? "you" : p.name;
      // A covered row is never the viewer, so the third person is correct here
      // by construction.
      if (covered(p, bound)) {
        // Parenthesised, not comma-joined: the places are themselves a
        // comma-separated list, so a comma here reads as the next entry.
        const day =
          p.point.kind === "covered" && p.point.lastWatched
            ? ` (last watched ${p.point.lastWatched})`
            : "";
        // With no viewer point there is no "your spot" to be past, so the row
        // says only who it is and the closing clause explains once, rather than
        // contradicting itself per row.
        if (bound === null) return `${who}${day}`;
        return `${who} past your spot${day}`;
      }
      if (p.point.kind === "open") return `${who} on ${p.point.furthest}`;
      return `${who} ${p.you ? "have" : "has"} marked nothing yet`;
    });
    const unit = spec.unit ? `, in ${spec.unit}` : "";
    const more = hidden > 0 ? `, and ${hidden} more` : "";
    const tail =
      bound === null
        ? ". Nothing marked on your side yet, so the others' places are not shown"
        : "";
    return `${spec.title}${unit} — ${places.join(", ")}${more}${tail}.`;
  },

  draw(spec, t) {
    const { people } = drawnRows(spec);
    const bound = boundary(spec);

    return box(
      {
        width: WIDTH,
        height: bodyHeight(spec),
        flexDirection: "column",
        paddingLeft: PAD_X,
        paddingRight: PAD_X,
        paddingTop: PAD_Y,
        paddingBottom: PAD_Y,
        // Opaque always — the card lands on a surface this package cannot see.
        backgroundColor: t.token("background"),
        borderStyle: "solid",
        borderColor: t.edgeColor,
        borderTopWidth: t.containerEdge.top,
        borderRightWidth: t.containerEdge.right,
        borderBottomWidth: t.containerEdge.bottom,
        borderLeftWidth: t.containerEdge.left,
        borderRadius: t.radius + 4,
        fontFamily: t.fonts.sans,
        color: t.token("foreground"),
      },

      box(
        { height: ROW_TITLE, flexShrink: 0, alignItems: "center" },
        text(
          {
            fontFamily: t.fonts.display,
            fontSize: 21,
            fontWeight: 600,
            color: t.token("foreground"),
            display: "-webkit-box",
            WebkitBoxOrient: "vertical",
            WebkitLineClamp: 1,
            overflow: "hidden",
          },
          spec.title,
        ),
      ),

      box({ height: GAP_PLOT, flexShrink: 0 }),

      box(
        {
          flexDirection: "column",
          width: INNER,
          flexShrink: 0,
          gap: ROW_GAP,
        },
        ...people.map((person) => personRow(person, bound, t)),
        // A watcher whose participants are all hidden by a block or a lapsed
        // consent. Rare, and not an error.
        people.length === 0 &&
          box(
            { height: ROW_PERSON, alignItems: "center" },
            text(
              { fontSize: 12, color: t.token("muted-foreground") },
              "nobody's place to show yet",
            ),
          ),
      ),

      box(
        {
          height: ROW_FOOTER,
          flexShrink: 0,
          marginTop: GAP_FOOTER,
          justifyContent: "space-between",
          alignItems: "center",
          width: INNER,
        },
        text(
          { fontSize: 11, color: t.token("muted-foreground") },
          footerLine(spec),
        ),
        text(
          {
            fontFamily: t.fonts.display,
            fontSize: 11,
            color: t.token("muted-foreground"),
          },
          "Pendi",
        ),
      ),

      spec.note
        ? box(
            {
              height: ROW_NOTE,
              flexShrink: 0,
              marginTop: 2,
              alignItems: "flex-start",
              overflow: "hidden",
            },
            text(
              {
                fontSize: 12,
                lineHeight: NOTE_LINE_HEIGHT,
                color: t.token("muted-foreground"),
                display: "-webkit-box",
                WebkitBoxOrient: "vertical",
                WebkitLineClamp: 2,
                overflow: "hidden",
              },
              spec.note,
            ),
          )
        : undefined,
    );
  },
};
