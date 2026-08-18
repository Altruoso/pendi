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
// COVERED, and the crucial part is HOW: a covered point carries NO position.
// `WatchingCardPoint`'s covered branch mirrors `CoveredPosition` in app-core's
// `media-comparison-view.ts`, whose comment is the whole argument: *"That
// emptiness is the enforcement. A surface holding one of these cannot print a
// spoiler, cannot order by it, and cannot leak it into an aria-label, because
// the value is not in the object it was handed."*
//
// That matters more here than in a component, because `CardImage.spec` is
// STORED (docs/CARD_IMAGES.md). A spec carrying everyone's raw `furthest` and
// letting `draw` decide what to hide would persist the spoiler in the database
// for a picture that never shows it.
//
// **A bar length IS a number**, which is why a covered point draws a thread with
// no terminus rather than a shorter bar: hiding the numeral while drawing the
// mark to scale would be the same disclosure in a costume.
//
// ## The disclosure this card cannot solve, and who owns it
//
// **The spoiler model is calibrated to ONE reader and the only delivery
// mechanism is publication to many.** Everything above protects the person the
// card was minted for: their own frontier is the boundary, and nothing past it
// is drawn. It protects nobody else in the channel. A reader on episode 3 who
// sees this card reads "on 14" and "on 6" as plain numerals, because those
// points are at-or-behind the OWNER's spot and the picture has no idea anyone
// else is looking.
//
// And the second half is sharper than the first: **a member's number is that
// member's disclosure, not the owner's.** Alex consented to a comparison, not to
// a channel. Naming it here the way WATCHING-TOGETHER.md names `completedAt`'s
// and `total`'s disclosures, so the track building the share flow inherits the
// question instead of rediscovering it.
//
// Settled already, and not this file's to re-decide: only a MEMBER of the
// comparison may mint one, the card is drawn to the minter's own frontier, and
// the share copy must say that posting publishes to that channel permanently —
// before the post, not after.
//
// Three fields are deliberately absent from the spec: `furthest` for a covered
// member (the whole defence), `completedAt` (nothing is paid out for finishing),
// and `total` (per-member, two members may honestly disagree, and it publishes a
// run length nobody typed).
//
// ## Adding a field to this spec is a wire change
//
// `@pendi/bot-core` MIRRORS `WatchingCardSpec` rather than importing it, and
// deliberately: it is a chat SDK embedded from npm, with no use for satori, a
// wasm rasteriser and five typefaces. So a field added here is a field the bot
// keeps not sending, no `tsc` on either side notices, and the mint route's
// consent parse rejects the spec into a 403 that bot-core swallows by design —
// `/compare card` degrades to words permanently, with nothing logged. It has
// cost that twice.
//
// `apps/pendi/api/src/cards/cards.mirror.spec.ts` compares this file's
// declarations against bot-core's copy and is where that now goes red. Add the
// field to the mirror in the same change; the guard is the reminder, not the
// substitute.

import { box, type CardNode, text } from "../node.js";
import type { CardDefinition } from "../render.js";
import type { CardTheme } from "../theme.js";

/**
 * Where one person is, as this card is ALLOWED to draw them.
 *
 * **The caller decides which branch each member gets, and the rule is
 * `pastViewer` in app-core's `media-comparison-view.ts` — use that function,
 * do not re-derive it.** It is restated here only so a reader knows what is
 * being relied on, and it has FOUR clauses in this order:
 *
 *  1. **They finished and the viewer has not** (`theirs.completedAt !== undefined
 *     && mine.completedAt === undefined`) → COVERED, whatever the numbers say.
 *     This clause is the one most easily dropped and the most expensive to drop:
 *     completion's mere presence "tells a viewer three episodes in that this
 *     story is over and HAS an ending", so somebody who has finished must be
 *     covered even when their `furthest` sits at or below the viewer's.
 *  2. **They have marked nothing** (`theirs.furthest === undefined`) → open;
 *     there is no position to protect.
 *  3. **The viewer has marked nothing** (`mine.furthest === undefined`) →
 *     COVERED; everything is past a point that does not exist.
 *  4. **Otherwise** covered exactly when `theirs.furthest > mine.furthest`.
 *
 * An earlier revision of this docstring stated clauses 2–4 only. A caller
 * implementing that literally left somebody who had FINISHED uncovered whenever
 * their `furthest` was at or below the viewer's — publishing the exact structural
 * spoiler clause 1 exists to prevent.
 */
export type WatchingCardPoint =
  /** At or behind the viewer's own point — nothing to protect, so the number
   *  shows. `furthest` may legitimately be 0 (an episode 0, a prologue). */
  | { kind: "open"; furthest: number }
  /**
   * Past the viewer's own point. Carries NO position, on purpose.
   *
   * It DOES carry the last-watched day, exactly as `CoveredPosition` does, and
   * for the reason that type gives: the day "is not a position and cannot spoil
   * one", and it is "the whole of the warm reading the field exists for —
   * whether the two of you are both still going". Dropping it is what made a
   * watcher's card read as a redaction rather than as company.
   */
  | { kind: "covered"; lastWatched?: string }
  /** Bound their copy and marked nothing. A real state to be gentle about, and
   *  not a zero — `MediaComparisonMemberProgress.furthest` is absent, never 0. */
  | { kind: "unmarked" };

/** One participant, as drawn. */
export interface WatchingCardPerson {
  /**
   * The `userId` of the person on this row — `MediaComparisonMember.user`.
   *
   * **Nothing draws it, and that is exactly why it has to be here.** `draw` and
   * `alt` read every OTHER field on this row — `name`, `joinedAt` and `point`
   * all reach the picture, and so does `you` — and they never read this one.
   * Stated as "every field except `id`" rather than as a list of the ones that
   * ARE read, for the reason {@link WatchingCardSpec.comparisonId} gives at
   * length: a subset goes stale silently, and one omitting `joinedAt` or `you`
   * teaches the next reader that they are identity-only metadata too.
   *
   * It exists for the mint route, which has to answer "may the minter attribute
   * a row to this person?" and cannot ask that of a display name — two people
   * may share one, and nobody can be looked up by one.
   *
   * It sits ON the row rather than in a list beside `people`, and the list is
   * what it replaces. `WatchingCardSpec` used to carry a separate `memberIds`
   * that the mint route filtered against live consent; both were fields of one
   * client-supplied object, so the checked list and the drawn array had no
   * relationship at all. **No row can be drawn without being checked now** —
   * not "the two sets are equal", which is a stronger thing that is not true:
   * the picture caps its rows and the check covers all of them.
   *
   * **What that binds is IDENTITY, and not the caption.** `name` beside this is
   * free client text that nothing verifies, so a row whose `id` the minter is
   * entitled to name may still be captioned with somebody else's name. What this
   * field buys is that the record can never attribute a row to a person the
   * minter had no standing over — a false caption is a forgery the minter signed
   * with their own id, rather than a publication the system vouched for. See
   * `card-mint-policy.ts` for the bound on why that is tolerable.
   *
   * Required on EVERY row, including the viewer's own. Exempting the `you` row
   * would buy nothing — its id is already pinned by
   * {@link WatchingCardSpec.viewerId}, which the route compares against the
   * session — and would cost the property worth having, which is that every
   * drawn row is checked with no clause after it.
   */
  id: string;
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
  /**
   * Which comparison this is a picture of.
   *
   * **Identity, not content — nothing here is ever drawn.** `draw` and `alt`
   * read `title`, `unit`, `note` and every field of `people` EXCEPT
   * {@link WatchingCardPerson.id}, so that id, this field and
   * {@link WatchingCardSpec.viewerId} cannot change a pixel or a word. They
   * exist for a reader that is not this package.
   *
   * Stated as "every field except `id`" rather than as a list of the ones that
   * ARE read, because a list goes stale silently and a narrower one is worse
   * than useless here: `joinedAt` and `you` are both genuinely drawn — the first
   * decides row order and which rows survive the cap, the second decides the
   * boundary and who is addressed as "you" — and an enumeration omitting them
   * would invite the next reader to treat them as identity-only metadata too.
   * That `id` alone is drawn by nothing is asserted against both surfaces in
   * `watching-card.test.ts`, not merely claimed here.
   *
   * That reader is the mint route. A card image is served from an
   * unauthenticated URL for as long as its row lives, which makes minting the
   * only moment at which anything about it can be checked — and this is the one
   * card in the package that carries OTHER PEOPLE's rows.
   * `apps/pendi/api/src/cards/card-mint-policy.ts` therefore re-derives, at
   * mint, whether the minter is still entitled to attribute a row to each
   * {@link WatchingCardPerson.id} in `people`. It does NOT check what those rows
   * are captioned — `name`, `title` and `note` are unread there — so a picture
   * can still say a name the minter typed; that file carries the bound on why
   * that is forgery rather than disclosure, and docs/CARD_IMAGES.md §"The
   * privacy story" says the same thing in product terms.
   *
   * It cannot ask its question at all of a spec that declines to say which
   * comparison it is of, so a spec without this is refused.
   *
   * Required rather than optional on purpose. A `watching` spec missing this,
   * `viewerId`, or an id on any drawn person parses fine and then 403s at mint —
   * a runtime failure `tsc` cannot see. Making them required moves that failure
   * to the compiler, at every site that builds one.
   */
  comparisonId: string;
  /**
   * Whose spoiler frontier this card was drawn to — the `userId` of the person
   * the `you` row belongs to.
   *
   * Stated rather than left implicit precisely so the server can disagree with
   * it. A member of the comparison is legitimately entitled to a card, but only
   * to a card of THEIR OWN view: one computed against somebody else's frontier
   * would show how far that person has got, and would uncover material the
   * minter has not reached. The mint route refuses when this is not the caller's
   * own id, which is a check it could not perform on a spec that simply assumed
   * the minter was the viewer.
   */
  viewerId: string;
  /**
   * The shared display title, from `MediaComparison.title`.
   *
   * **Caller-supplied and unguardable.** It is whatever a catalog returned, so
   * it can carry scripts the `-latin-` font subsets have no glyphs for and will
   * render as tofu. Nothing in this package can prevent that; see
   * `card-legibility.test.ts` §"what the cards can actually print".
   */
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
   * **This array is also the spec's statement of whose rows the card carries**,
   * via each row's {@link WatchingCardPerson.id}, and the mint route derives its
   * consent check from exactly this list. So no row can be drawn without being
   * checked; there is no second field in which to declare something else.
   *
   * That is a statement about ATTRIBUTION and not about the words on the
   * picture. A row's `name` is caption text nobody verifies, so a card can
   * perfectly well print a name belonging to somebody absent from this array —
   * what it cannot do is attribute a row to them. `WatchingCardPerson.id` and
   * `card-mint-policy.ts` both spell out the difference and why it is tolerable.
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
const ROW_LABEL = 15;
const GAP_LABEL_TRACK = 5;
const BAR_H = 10;
/** Name and reading on one line, the track under it — the same two-line row the
 *  balance card uses, and what gives the reading room to say "Past your spot"
 *  instead of a phrase invented to fit a narrow column. */
const ROW_PERSON = ROW_LABEL + GAP_LABEL_TRACK + BAR_H;
const ROW_GAP = 9;
const GAP_FOOTER = 12;
const ROW_FOOTER = 14;
const ROW_NOTE = 34;
const NOTE_LINE_HEIGHT = 1.35;

const INNER = WIDTH - PAD_X * 2;
/**
 * How much of the track is kept for the region past the viewer.
 *
 * A FIXED reserve rather than a share of the data, because the picture knows
 * nothing about how far past the boundary anybody is — and must not: a
 * beyond-zone whose width varied with the furthest point would encode the very
 * number it exists to withhold.
 */
const BEYOND_W = 64;
/** The part of the track that maps to points the viewer has already reached. */
const KNOWN_W = INNER - BEYOND_W;
/** Someone who has marked anything at all never renders as nothing. */
const MIN_BAR = 3;

/** How many rows the picture carries before it starts saying "+N more". */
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
 * **This one deliberately diverges from `coverLabel`, and the divergence is the
 * correct answer rather than drift.**
 *
 * `coverLabel('unplaced')` returns "Show how far" — and in the app that string
 * is a `<Button>` label in `media-positions.svelte`, an affordance offering the
 * one-tap reveal. This file's own header says a picture has no tap. Printing a
 * button's words as a static caption instructs somebody to do a thing the
 * surface cannot do.
 *
 * "Past your spot" transfers because it states a FACT, which is also why it
 * survived review three times. The `unplaced` state needs a fact of its own, not
 * a borrowed verb: nothing is shown for this row yet, and marking anything of
 * your own is what changes that. The app's string is right for the app's
 * surface; a button label is not a caption.
 */
const COVER_UNPLACED = "Not shown yet";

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
 * kept, whenever they joined: the boundary is theirs, and a picture that drops
 * it has nothing left to draw the boundary against.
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
 * at all) and for a participant who has marked nothing, and it covers
 * everything, which is exactly what `pastViewer`'s clause 3 concludes.
 */
function boundary(spec: WatchingCardSpec): number | null {
  const you = spec.people.find((p) => p.you);
  return you?.point.kind === "open" ? you.point.furthest : null;
}

/**
 * Whether this row must withhold its number.
 *
 * Fails CLOSED in BOTH directions a caller can get wrong:
 *
 *  - no boundary at all → everything is covered (clause 3);
 *  - an `open` point that is nonetheless past the boundary → covered.
 *
 * The second is not hypothetical tidiness. The bar is clamped to `KNOWN_W`
 * either way, so a mis-branched point leaked nothing geometrically — but the
 * NUMERAL escaped into the reading and into `alt`, which is the whole
 * disclosure. A card that says it fails closed has to actually do it.
 */
function covered(person: WatchingCardPerson, bound: number | null): boolean {
  if (person.point.kind === "unmarked") return false;
  if (person.point.kind === "covered") return true;
  if (bound === null) return true;
  return person.point.furthest > bound;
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

/**
 * The footer's left half.
 *
 * **It counts nothing about people, deliberately.** It used to read
 * "N watching together", which invented a number the app refuses to show — the
 * app renders the membership as an unnumbered heading with avatars — and which
 * was wrong on its own terms: `people` is BOUND PARTICIPANTS only, so a watcher
 * reading their own card was told "3 watching together" while being the fourth
 * person watching it. In the empty branch it printed "0 watching together"
 * beside an `alt` that said nobody's place could be shown.
 *
 * What is left is the unit the numbers are in, and how many rows the PICTURE
 * dropped — a fact about this drawing, which a reader cannot otherwise know.
 */
function footerLine(spec: WatchingCardSpec): string {
  const { hidden } = drawnRows(spec);
  return [spec.unit, hidden > 0 ? `+${hidden} more` : null]
    .filter(Boolean)
    .join(" · ");
}

/** What one row says on its right-hand side. */
function reading(person: WatchingCardPerson, bound: number | null): string {
  if (covered(person, bound)) {
    const day =
      person.point.kind === "covered" ? person.point.lastWatched : undefined;
    // **The drawn reading and `alt` say different amounts here, on purpose.**
    //
    // The THREAD is the card's primary encoding of "past your spot" — a dashed
    // run with no terminus, which is unambiguous and needs no caption. So the
    // words spend the row's width on the one thing the drawing cannot show: the
    // day. `Last watched …` is the app's own line for this field
    // (`media-positions.svelte`), and `Past your spot` is its own line for a
    // covered place with no day to give.
    //
    // Saying both on the card does not fit and is not a hypothetical: "Past your
    // spot (last watched Aug 3, 2025)" is 40 characters, and in OpenDyslexic it
    // shrank the name column until "Sam" rendered as "S". `alt` has no width
    // limit and must stand alone under bot-core's floor, so it says both.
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
  // With no boundary there is no known region, so a thread starts at the origin
  // and the whole track is "somewhere past you".
  const threadLeft = bound === null ? 0 : KNOWN_W;
  /**
   * A COVERED place is past the entire known region by definition, so it fills
   * that region and the thread carries on from the end of it. Drawing only the
   * thread left the row blank up to the boundary, so the one person the card is
   * telling you has got further was the one whose row looked empty.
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
      text(
        {
          fontSize: 11,
          flexShrink: 0,
          // Never the accent: 11px is body text, and DESIGN.md is explicit that
          // `mark` clears 3:1 for a graphical object and NOT the 4.5:1 small
          // text needs. The bar carries the accent; the words carry the ink.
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
          top: (BAR_H - 1) / 2,
          width: INNER - threadLeft,
          height: 0,
          borderTopWidth: 1,
          borderTopStyle: "dashed",
          borderTopColor: t.token("muted-foreground"),
        }),
      // The boundary — where the viewer is — dashed and ON TOP of the bar, for
      // the reason `progress.ts` records about its goal line. One tick per row
      // rather than one line down the plot: the rows are two lines tall now, and
      // a full-height rule would strike through every name.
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
    // The alt text withholds exactly what the picture withholds, and for the
    // same structural reason: a covered point has no position in it to print.
    const places = people.map((p) => {
      const who = p.you ? "you" : p.name;
      // A covered row is never the viewer — nobody is past their own point —
      // so the third person reads correctly here by construction.
      if (covered(p, bound)) {
        // Parenthesised, not comma-joined: the places are themselves a
        // comma-separated list, and a comma here made one person's day read as
        // the next person's entry.
        const day =
          p.point.kind === "covered" && p.point.lastWatched
            ? ` (last watched ${p.point.lastWatched})`
            : "";
        // With no viewer point there is no "your spot" to be past, so the row
        // says only who it is and the closing clause explains once why no place
        // is shown. Saying "past your spot" per row AND "nothing marked on your
        // side" at the end was one sentence contradicting itself.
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
          flexDirection: "column",
          width: INNER,
          flexShrink: 0,
          gap: ROW_GAP,
        },
        ...people.map((person) => personRow(person, bound, t)),
        // Nobody's positions are visible — a watcher whose participants are all
        // hidden by a block or a lapsed consent. Rare, and not an error.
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
