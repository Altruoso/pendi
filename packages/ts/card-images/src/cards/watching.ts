// Where everybody has got to in one title — and, just as deliberately, where
// the picture refuses to say.
//
// This is "watching together" (docs/WATCHING-TOGETHER.md) drawn as an image;
// the entity is `MediaComparison` / `MediaComparisonMemberProgress` in
// @pendi/types. Two product rules shape every pixel, and neither is a style
// note.
//
// **1. Nobody is ranked.** `MediaComparisonMemberProgress` says it at length:
// the subject is identical by construction, so `furthest` sorts cleanly across
// members and the leaderboard writes itself unless somebody refuses it. This
// card refuses it STRUCTURALLY — it takes `joinedAt` on every person and sorts
// by it ITSELF, so a caller who hands over a position-sorted array still gets a
// join-ordered picture. No place numbers, no "ahead by N", no first-to-finish,
// and `completedAt` is not in the spec at all: a field a card cannot see is a
// field it cannot pay out for, which is the refusal COMPARISONS.md makes at the
// tracker goal line.
//
// **2. A card is entirely AT REST.** The surface rule is that a member's
// position past the viewer's own is "revealed on ask, not at rest" — one
// deliberate tap away. A picture has no tap. So a place past the viewer is
// COVERED, and the crucial part is HOW:
//
// **A covered point carries no number.** `WatchingCardPoint`'s covered branch is
// an empty object, mirroring `CoveredPosition` in app-core's
// `media-comparison-view.ts`, whose comment is the whole argument: *"That
// emptiness is the enforcement. A surface holding one of these cannot print a
// spoiler, cannot order by it, and cannot leak it into an aria-label, because
// the value is not in the object it was handed."*
//
// That matters more here than in a component, because `CardImage.spec` is
// STORED (docs/CARD_IMAGES.md). A spec that carried everyone's raw `furthest`
// and let `draw` decide what to hide would persist the spoiler in the database
// for a picture that never shows it. Gating at the CALLER and handing this card
// an already-covered point means the hidden number is never written down at all.
//
// **A bar length IS a number**, which is why a covered point draws a thread with
// no terminus rather than a shorter bar: hiding the numeral while drawing the
// mark to scale would be the same disclosure in a costume.
//
// Three fields are deliberately absent from the spec — `total` (per-member, two
// members may honestly disagree, and it publishes a run length nobody typed),
// `completedAt` (nothing is paid out for finishing), and `lastWatchedDay`
// (nothing may count the days since).

import { box, type CardNode, text } from "../node.js";
import type { CardDefinition } from "../render.js";
import type { CardTheme } from "../theme.js";

/**
 * Where one person is, as this card is ALLOWED to draw them.
 *
 * The caller decides which branch each member gets, using the same rule
 * app-core's `pastViewer` applies (`media-comparison-view.ts`): a member with no
 * `furthest` is open; a viewer with no `furthest` covers everybody; otherwise
 * covered exactly when `theirs.furthest > mine.furthest`.
 */
export type WatchingCardPoint =
  /** At or behind the viewer's own point — there is nothing to protect, so the
   *  number shows. `furthest` may legitimately be 0 (an episode 0, a prologue). */
  | { kind: "open"; furthest: number }
  /** Past the viewer's own point. Carries NO number, on purpose — see the
   *  header. This is the whole spoiler defence, and it is a shape, not a rule. */
  | { kind: "covered" }
  /** Bound their copy and marked nothing. A real state to be gentle about, and
   *  not a zero — `MediaComparisonMemberProgress.furthest` is absent, never 0. */
  | { kind: "unmarked" };

/** One participant, as drawn. */
export interface WatchingCardPerson {
  /** Display name, from `PublicUser`. Unused for the viewer, who is "you". */
  name: string;
  /**
   * When their member row was created — the ONLY ordering this card honours.
   *
   * Carried so the refusal to rank is executable here rather than trusted to
   * every caller: `draw` sorts by this and never by position.
   */
  joinedAt: string;
  point: WatchingCardPoint;
  /** True on the row for the person this card was drawn for. */
  you?: boolean;
}

export interface WatchingCardSpec {
  /** The shared display title, from `MediaComparison.title`. */
  title: string;
  /** What is being counted — "episodes", "chapters". Optional; a point is still
   *  a point without a noun for it. */
  unit?: string;
  /**
   * The bound, accepted participants the viewer may see. Order is IRRELEVANT —
   * this card sorts by `joinedAt` — so a caller need not pre-sort, and cannot
   * pre-rank. Join the progress array to the member list on `userId` before
   * building this: the two differ in length AND in tiebreaker.
   *
   * A single entry is a complete answer, never an empty state.
   */
  people: WatchingCardPerson[];
  /** One short line in Pendi's voice. The caller writes it; this card never
   *  invents encouragement it has no basis for. */
  note?: string;
}

// ── Vertical rhythm ─────────────────────────────────────────────────────────
// Every row states its own height and `size()` adds them up, so the card's
// height and its contents cannot disagree — the lesson `progress.ts` records
// after a hard-coded height silently swallowed its own closing line.

const WIDTH = 400;
const PAD_X = 20;
const PAD_Y = 18;
const ROW_TITLE = 27;
const GAP_PLOT = 14;
const ROW_PERSON = 24;
const ROW_GAP = 6;
const GAP_FOOTER = 12;
const ROW_FOOTER = 14;
/** Two lines' worth, clamped — a caller's line length is not this card's to
 *  control, and the height is committed by `size()` before the text is seen. */
const ROW_NOTE = 34;
const NOTE_LINE_HEIGHT = 1.35;

// ── Horizontal rhythm ───────────────────────────────────────────────────────

const INNER = WIDTH - PAD_X * 2;
const NAME_W = 76;
const COL_GAP = 8;
/**
 * The readout column, sized for its LONGEST string in its WIDEST face.
 *
 * "further along" is the widest thing this column ever holds, and OpenDyslexic
 * and Atkinson are materially wider than Inter — at 88px the phrase rendered
 * past the card's own padding and finished about 15px inside the border. "It
 * fits" is only ever a claim about the face it was measured in, which is why
 * the sample set carries an accessibility face at all.
 */
const READ_W = 108;
const TRACK_W = INNER - NAME_W - COL_GAP - READ_W - COL_GAP;
/**
 * How much of the track is kept for the region past the viewer.
 *
 * A FIXED reserve rather than a share of the data, because the picture knows
 * nothing about how far past the boundary anybody is — and must not: a
 * beyond-zone whose width varied with the furthest point would encode the very
 * number it exists to withhold.
 */
const BEYOND_W = 44;
/** The part of the track that maps to points the viewer has already reached. */
const KNOWN_W = TRACK_W - BEYOND_W;
const BAR_H = 10;
/** Someone who has marked anything at all never renders as nothing. */
const MIN_BAR = 3;

/** How many rows the picture carries before it starts saying "+N more". */
const MAX_ROWS = 6;

/** Ascending by join time, ties left in the caller's order (sort is stable).
 *  Never by position — see the header. */
function ordered(people: WatchingCardPerson[]): WatchingCardPerson[] {
  return [...people].sort((a, b) =>
    a.joinedAt < b.joinedAt ? -1 : a.joinedAt > b.joinedAt ? 1 : 0,
  );
}

/**
 * The rows actually drawn, still in join order, plus how many were left out.
 *
 * The overflow is dropped by JOIN TIME, never by point — dropping the lowest
 * positions would be a ranking performed by omission. The viewer is always
 * kept, whenever they joined: the reference line is theirs, and a picture that
 * drops it has no boundary left to draw.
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
  // `you` sorts after everything in the head, so appending keeps join order.
  const kept = [...all.slice(0, MAX_ROWS - 1), you];
  return { people: kept, hidden: all.length - kept.length };
}

/**
 * The viewer's own furthest point — the scale the known region is drawn against
 * — or `null` when they have none.
 *
 * `null` is the honest answer for a WATCHER (who binds nothing and has no point
 * at all) and for a participant who has marked nothing. It protects everything,
 * because every point is past a point that does not exist — which is exactly
 * what `pastViewer` concludes from an absent `mine.furthest`.
 */
function boundary(spec: WatchingCardSpec): number | null {
  const you = spec.people.find((p) => p.you);
  return you?.point.kind === "open" ? you.point.furthest : null;
}

/**
 * Whether this row may say its number.
 *
 * Fails CLOSED: with no boundary, an `open` point is a caller that forgot to
 * gate, and the card covers it rather than drawing a number the viewer has not
 * earned the right to see. That is not merely defensive — it is the correct
 * reading, since everything is past a viewer who has marked nothing.
 */
function covered(person: WatchingCardPerson, bound: number | null): boolean {
  if (person.point.kind === "unmarked") return false;
  return person.point.kind === "covered" || bound === null;
}

/** How far along the known region a point sits, in px. */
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

/** The footer's left half: who is here, what is counted, who was left out. */
function footerLine(spec: WatchingCardSpec): string {
  const all = spec.people;
  const { hidden } = drawnRows(spec);
  const sole = all.length === 1 ? all[0] : undefined;
  // A single entry is a first-class arrangement, never a half-loaded one — so
  // it reads as a state of affairs and not as a shortfall.
  const together = sole
    ? sole.you
      ? "just you so far"
      : `just ${sole.name} so far`
    : `${all.length} watching together`;
  return [together, spec.unit, hidden > 0 ? `+${hidden} more` : null]
    .filter(Boolean)
    .join(" · ");
}

function personRow(
  person: WatchingCardPerson,
  bound: number | null,
  t: CardTheme,
): CardNode {
  const hidden = covered(person, bound);
  const open = !hidden && person.point.kind === "open" ? person.point : null;
  // With no boundary there is no known region, so a thread starts at the origin
  // and the whole track is "somewhere past you".
  const threadLeft = bound === null ? 0 : KNOWN_W;
  /**
   * How much solid bar this row gets.
   *
   * A COVERED place is past the entire known region by definition, so it fills
   * that region and the thread carries on from the end of it. Drawing only the
   * thread — the first cut of this card — left the row blank up to the boundary,
   * so the one person the card is telling you has got further than you was the
   * one person whose row looked empty.
   */
  const barW =
    bound === null
      ? 0
      : hidden
        ? KNOWN_W
        : open !== null
          ? Math.max(MIN_BAR, pointWidth(open.furthest, bound))
          : 0;

  return box(
    { height: ROW_PERSON, flexShrink: 0, alignItems: "center", gap: COL_GAP },

    box(
      { width: NAME_W, flexShrink: 0, overflow: "hidden" },
      text(
        {
          fontSize: 11,
          // A picture drawn for someone should address them.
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

    box(
      {
        position: "relative",
        width: TRACK_W,
        height: ROW_PERSON,
        flexShrink: 0,
        alignItems: "center",
      },
      // The known part of their point, to scale, in the accent.
      barW > 0 &&
        box({
          width: barW,
          height: BAR_H,
          borderRadius: BAR_H / 2,
          backgroundColor: t.mark,
        }),
      // Covered: a thread, not a bar. It carries no terminus and no cap,
      // because an end would be a position — and it runs to the track's own
      // edge so the picture visibly continues past what it will say.
      //
      // Per-SIDE style, never the `borderStyle` shorthand: satori drops the
      // shorthand silently and draws solid, which no colour assertion catches.
      hidden &&
        box({
          position: "absolute",
          left: threadLeft,
          top: (ROW_PERSON - 1) / 2,
          width: TRACK_W - threadLeft,
          height: 0,
          borderTopWidth: 1,
          borderTopStyle: "dashed",
          borderTopColor: t.token("muted-foreground"),
        }),
    ),

    box(
      {
        width: READ_W,
        flexShrink: 0,
        justifyContent: "flex-end",
        alignItems: "center",
      },
      text(
        {
          fontSize: 11,
          // Never the accent: 11px is body text, and DESIGN.md is explicit that
          // `mark` clears 3:1 for a graphical object and NOT the 4.5:1 small
          // text needs. The bar carries the accent; the number carries the ink.
          color:
            open === null ? t.token("muted-foreground") : t.token("foreground"),
          whiteSpace: "nowrap",
        },
        hidden
          ? "further along"
          : open !== null
            ? String(open.furthest)
            : // Bound and marked nothing — a real state, and one to be gentle
              // about. Not a zero, and not a shortfall.
              "—",
      ),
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
    // The alt text withholds exactly what the picture withholds, and it does so
    // for the same structural reason: a covered point has no number in it to
    // print. A reader who cannot see the drawing must not be handed what it
    // declined to draw, or the whole boundary is decorative.
    const places = people.map((p) => {
      const who = p.you ? "you" : p.name;
      if (covered(p, bound)) return `${who} further along`;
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
    const height = plotHeight(people.length);

    return box(
      {
        width: WIDTH,
        height: bodyHeight(spec),
        flexDirection: "column",
        paddingLeft: PAD_X,
        paddingRight: PAD_X,
        paddingTop: PAD_Y,
        paddingBottom: PAD_Y,
        // Opaque, always: the card lands on a surface this package cannot see.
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
          position: "relative",
          flexDirection: "column",
          width: INNER,
          height,
          flexShrink: 0,
          gap: ROW_GAP,
        },
        ...people.map((person) => personRow(person, bound, t)),
        // Nobody's positions are visible — a watcher whose participants are all
        // hidden by a block or a lapsed consent. Rare, and not an error.
        people.length === 0 &&
          text(
            { fontSize: 12, color: t.token("muted-foreground") },
            "nobody's place to show yet",
          ),
        // The boundary, ON TOP of the rows and dashed.
        //
        // Underneath, it would be occluded by exactly the marks a reader wants
        // to read it against — `progress.ts` learned the same about its goal
        // line. Drawn only when there IS a boundary: with nothing marked on the
        // viewer's side there is no "where you are" to mark, and a line at the
        // origin would claim one.
        bound !== null &&
          box({
            position: "absolute",
            left: NAME_W + COL_GAP + KNOWN_W,
            top: 0,
            width: 0,
            height,
            borderLeftWidth: 1,
            borderLeftStyle: "dashed",
            borderLeftColor: t.token("muted-foreground"),
          }),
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
        // The wordmark rides at the same weight as the rest — a shared picture
        // should say where it came from, and should not shout it.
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
