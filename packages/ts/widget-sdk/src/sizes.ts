/**
 * Widget size variants, keyed on shape (columns × rows). The board's grid width
 * (set by its dashboard type) decides how many fit per row; a widget just
 * declares which footprints it supports. `contentTier` buckets the MEASURED box
 * so a widget writes a few layouts, not nine.
 */
export type WidgetSize =
  | "tile" // 1×1 — square
  | "wide" // 2×1
  | "tall" // 1×2
  | "block" // 2×2
  | "banner" // 3×1
  | "column" // 1×3
  | "panel" // 3×2
  | "tower" // 2×3
  | "canvas"; // 3×3

/** Each size variant's grid span (columns × rows). */
export const SIZE_SPANS: Record<WidgetSize, { w: number; h: number }> = {
  tile: { w: 1, h: 1 },
  wide: { w: 2, h: 1 },
  tall: { w: 1, h: 2 },
  block: { w: 2, h: 2 },
  banner: { w: 3, h: 1 },
  column: { w: 1, h: 3 },
  panel: { w: 3, h: 2 },
  tower: { w: 2, h: 3 },
  canvas: { w: 3, h: 3 },
};

/** Nearest size variant for a given grid span (after a resize). */
export const spanToSize = (w: number, h: number): WidgetSize =>
  (Object.entries(SIZE_SPANS).find(([, s]) => s.w === w && s.h === h)?.[0] as
    | WidgetSize
    | undefined) ?? "block";

/**
 * Density bucket a widget switches its layout on — so adding a size never forces
 * new branches. tile/wide/tall → compact, block → full, ≥3 cells → expanded.
 */
export const densityOf = (s: WidgetSize): Density =>
  s === "tile" || s === "wide" || s === "tall"
    ? "compact"
    : s === "block"
      ? "full"
      : "expanded";

export type Density = "compact" | "full" | "expanded";

// ─────────────────────────────────────────────────────────────────────────────
// Content tiers — the canonical density ladder
// ─────────────────────────────────────────────────────────────────────────────

/**
 * How much a widget's MEASURED box can actually hold. This is the one signal a
 * widget switches its layout on; nothing should invent its own `cw < 150`.
 *
 * The old `pixelDensity` was calibrated against desk-sized boxes and called
 * anything ≥ 200 × 116 "full", which is every phone tile on the board — so a
 * 159 px square rendered the hero-plus-list-plus-footer layout and clipped it.
 * These tiers are calibrated against the boxes the board REALLY hands out.
 *
 * The board is a gridstack of square cells (`cellHeight = boardWidth / columns`)
 * with an 8 px margin, and gridstack insets a cell's content on ALL FOUR sides —
 * so an n-cell span measures `n × cell − 2 × margin` ({@link spanContentPx}),
 * not `n × cell − margin`:
 *
 * | board (device)       | cols | cell | 1-span | 2-span | 3-span |
 * |----------------------|------|------|--------|--------|--------|
 * | 280 (320 phone)      |  2   | 140  |  124   |  264   |  404†  |
 * | 320 (360 phone)      |  2   | 160  |  144   |  304   |  464†  |
 * | 350 (390 phone)      |  2   | 175  |  159   |  334   |  509†  |
 * | 390 (430 phone)      |  2   | 195  |  179   |  374   |  569†  |
 * | 632 (744 iPad mini)  |  2   | 316  |  300   |  616   |  932†  |
 * | 786 (834 tablet)     |  4   | 196.5|  180.5 |  377   |  573.5 |
 * | 1152 (1440 desktop)  |  7   | 164.6|  148.6 |  313.1 |  477.7 |
 *
 * † a 2-column board clamps a 3-wide span, so on a phone that column is a HEIGHT
 * only. Heights use the ROUNDED cell (the board rounds `cellHeight`), which is
 * why the tablet/desktop columns are fractional across and whole down.
 *
 * THE MOBILE BAND DOES NOT STOP AT 430. `getDeviceType()` puts everything under
 * a 768 px viewport on the 2-column board, and the home board is `max-w-2xl
 * px-5`, so it caps at 632 px — an iPad mini in portrait, an unfolded Fold, or
 * any window dragged to 632–767 px is a MOBILE board whose 2×1 is 616 × 300,
 * bigger than a desktop 3×2. That row is why `rich` carries an aspect ceiling
 * ({@link RICH_MAX_ASPECT}) and not just two minimums.
 *
 * Subtract {@link EDIT_PILL_PX} from the height while the board is in edit mode:
 * the drag pill is 26 px, so the smallest box a widget is ever handed is
 * 124 × 98, not 124 × 124.
 *
 * Read the ladder as "what fits WHOLE", never as "how much can be crammed":
 *
 *  - `nano`  — smaller than any real board cell (embedded previews, a denser
 *              grid than we ship). ONE glyph or number, no label, no header.
 *  - `micro` — the real phone/desktop 1×1 (124–181 square). ONE headline fact
 *              plus at most a two-word caption. The header is suppressed here:
 *              "On your plate" is what wrapped to three lines at 124 px.
 *  - `strip` — short-and-wide, a single grid row (2×1 = 264–377 × 124–181,
 *              3×1 = 477–573 × 149–181). ONE horizontal row of facts.
 *  - `rail`  — narrow-and-tall (1×2 = 124–181 × 264–378, 1×3 up to 575 tall).
 *              A lean vertical stack: a header plus a few single-line rows.
 *  - `card`  — the balanced 2×2 (264–378 square). The standard view.
 *  - `rich`  — genuinely large (3×2 / 2×3 / 3×3) AND not a banner: the long
 *              side stays under {@link RICH_MAX_ASPECT}× the short one, because
 *              "the fullest view, with extras" needs vertical room a 9:5 box
 *              does not have. A 616 × 300 mobile 2×1 is `card`.
 *
 * Note that `strip` and `rail` are the same AREA in different orientations, so
 * the ordering below places `rail` above `strip` on the "can I stack rows?"
 * axis, which is what a widget almost always means. That ordering is a TRAP for
 * width questions: `tierAtLeast(t, 'strip')` is true for a `rail`, which is the
 * narrowest box on the board (124 px). Never ask about width with the ladder —
 * ask `box.wide` / {@link isWide}, and about height with `box.tall` /
 * {@link isTall}.
 */
export type ContentTier = "nano" | "micro" | "strip" | "rail" | "card" | "rich";

/** The tiers, smallest → largest. The canonical ordering; don't re-derive one. */
export const TIER_ORDER: readonly ContentTier[] = [
  "nano",
  "micro",
  "strip",
  "rail",
  "card",
  "rich",
];

const TIER_RANK: Record<ContentTier, number> = {
  nano: 0,
  micro: 1,
  strip: 2,
  rail: 3,
  card: 4,
  rich: 5,
};

/** Position on {@link TIER_ORDER} — for sorting or a numeric comparison. */
export const tierRank = (t: ContentTier): number => TIER_RANK[t];

/** `tier >= min` without re-deriving an ordering per widget. */
export const tierAtLeast = (t: ContentTier, min: ContentTier): boolean =>
  TIER_RANK[t] >= TIER_RANK[min];

/** `tier <= max` — the other half of a band check. */
export const tierAtMost = (t: ContentTier, max: ContentTier): boolean =>
  TIER_RANK[t] <= TIER_RANK[max];

/**
 * Thresholds, each justified against a row of the table above. They are
 * deliberately EXPORTED: a widget that needs a sub-decision inside a tier ("do
 * the sunrise/sunset feet fit under the hero?") should key off these rather
 * than a fresh magic number.
 */
export const TIER_BREAKPOINTS = {
  /**
   * Below this on either axis nothing but a single glyph is legible. The
   * smallest box the board can hand out is 124 × 124 (a 1×1 on a 320 px phone),
   * and 124 × 98 with the edit-mode drag pill on top of it — so no real cell is
   * ever `nano`, with ~24 px of clearance on the width and ~18 px on the height.
   * It is the floor for previews and for a denser grid than the three we ship.
   */
  nanoW: 100,
  nanoH: 80,
  /**
   * The line between "one cell" and "two cells". Every measured 1-span is
   * ≤ 181 (4-column tablet) — a 1920 px desktop reaches 217 — and the smallest
   * 2-span is 264 (320 px phone), 238 once the edit pill takes its 26 px. 224
   * sits between the two with 43 px above the largest 1-span and 14 px below the
   * smallest 2-span, so a single cell reads `micro`/`strip`/`rail` on every
   * board we ship, in both view and edit mode.
   *
   * Past ~1970 px of window a 7-column desktop cell really is 224 px square —
   * bigger than a phone's whole 2×2 — and reads `card`. That is the ladder
   * measuring rather than guessing, not a miscalibration.
   */
  cell: 224,
  /**
   * `rich` needs one generous axis AND a real second one. A 3×2 panel measures
   * 477.7 × 314 (desktop) / 573.5 × 378 (tablet) and a 2×3 tower 313 × 479 /
   * 377 × 575 — all clear this; a 2×2 block (264–378 square) deliberately does
   * not, because the extras belong to the three-cell shapes. A 2×3 tower on the
   * narrowest phone (264 × 404) does not either, and that is the ladder working:
   * it really is a smaller box than the same token on a tablet.
   *
   * The numbers split the real gap rather than hugging one end of it: the
   * largest box that must stay `card` has a 404 px long side (the 320-phone
   * tower) and the smallest that must reach `rich` has 464 × 304 (the 360-phone
   * tower), so `richLong` sits ~28 px above the first and ~32 px below the
   * second, and both survive the 26 px edit pill. On a mobile board wider than
   * ~448 px a 2×2 is itself 432 px square and reads `rich` — again the
   * measurement, not the token.
   */
  richLong: 432,
  richShort: 280,
} as const;

/**
 * The aspect ceiling on `rich`. A box `RICH_MAX_ASPECT`× longer than it is
 * short is a BANNER, not a panel, and `rich` is defined as "the fullest view,
 * with extras" — extras need vertical room a 9:5 box does not have.
 *
 * This is not a hypothetical. `getDeviceType()` puts every viewport under 768
 * on the 2-column MOBILE board, and the home board is `max-w-2xl px-5`, so it
 * caps at 632 px wide — an iPad mini in portrait, an unfolded Fold, or any
 * window dragged to 632–767 px hands a 2×1 a **616 × 300** box. Without this
 * ceiling every `wide`/`banner` widget would paint the fullest panel layout
 * inside a 2:1 strip on the very board the bug report came from.
 *
 * WHY 1.8 AND NOT 2. The obvious ceiling is 2:1, and it is WRONG — it puts the
 * boundary inside the 26 px the edit pill takes off the height. On that same
 * 744 board a 1×2 is 300 × 616 (ratio 2.053 → `card`), and the moment the user
 * starts arranging the board it becomes 300 × 590 (ratio 1.967 → `rich`): the
 * pill would PROMOTE a shrinking box to the fullest layout, which is precisely
 * the failure the ladder exists to prevent. The safe window is bounded below by
 * the longest box that must still BE rich — a 3×2 panel with the pill, 1.668 —
 * and above by the shortest 1×2 that must not be, 1.964. 1.8 sits between with
 * ~8% clearance on each side, so neither the pill nor a few pixels of board
 * width can move a widget across it.
 *
 * The cost is a deliberate, enumerated break in the ladder's monotonicity: at a
 * fixed short side, growing the LONG side eventually demotes `rich` → `card`
 * (575 × 304 is `rich`, 900 × 304 is `card`). That is the intended reading — a
 * 3:1 box is a banner however long it gets — and `sizes.test.ts` proves the
 * edge is unreachable on every board the app ships, at every span, in view and
 * edit mode, and at every mobile board width from 240 to 632 px.
 *
 * A 2×1 on a mobile board is `2·cell − 16` by `cell − 16`, whose ratio exceeds
 * 2 for every cell size, so a mobile 2×1 is never `rich` at any board width —
 * which is the property this constant exists to guarantee.
 */
export const RICH_MAX_ASPECT = 1.8;

/**
 * When a box counts as landscape (and, mirrored, as portrait): at least
 * `ASPECT_LANDSCAPE`× wider than it is tall — 7:5, the point where laying two
 * things side by side beats stacking them. Between the two the box is
 * BALANCED and both flags are false, exactly like `wide`/`tall` at `micro`.
 *
 * ONE threshold, exported, because the alternative is what the widgets already
 * did: weather and your-day branched on `cw / ch > 1.9`, todos on `> 1.6`, and
 * wellbeing on `bw − donutPx > 150`. The tier ladder cannot answer an aspect
 * question — `card` and `rich` each cover both orientations — so the box
 * answers it, via {@link ContentBox.landscape} / {@link ContentBox.portrait}.
 */
export const ASPECT_LANDSCAPE = 1.4;

/**
 * Does the box have TWO grid cells of width? The question widgets ask most
 * ("is there room for a label beside the value?"), and the one the tier ladder
 * answers wrong: `rail` outranks `strip` but is the narrowest box on the board.
 * `nano` is neither wide nor tall.
 */
export const isWide = (t: ContentTier): boolean =>
  t === "strip" || t === "card" || t === "rich";

/** Does the box have TWO grid cells of height — i.e. can rows be stacked? */
export const isTall = (t: ContentTier): boolean =>
  t === "rail" || t === "card" || t === "rich";

/**
 * A measured box plus the tier it lands in — what the shell hands its body.
 *
 * `w`/`h` are the BODY's pixels (inside the frame's padding, below its header),
 * i.e. exactly the region the widget's content paints into — so `h` is a row
 * budget you can hand straight to {@link rowsIn}. `tier`, `wide` and `tall`
 * describe the CELL (how many grid cells the widget occupies); the shell reads
 * those off the FRAME so a widget with a tall header is not told it is smaller
 * than the ladder's own calibration.
 *
 * `wide`/`tall`/`landscape`/`portrait` are the axis facts the single ladder
 * cannot express; read those for shape questions and keep `tier` for "how much
 * layout can I afford".
 */
export interface ContentBox {
  w: number;
  h: number;
  tier: ContentTier;
  /** `w` is at least two grid cells — a label fits beside a value. */
  wide: boolean;
  /** `h` is at least two grid cells — rows can be stacked. */
  tall: boolean;
  /**
   * `w / h` of THIS box (the body, in the shell). 1 before the box is measured,
   * so a first paint reads as square rather than as `NaN`/`Infinity`.
   *
   * ASK THE BOX ABOUT ASPECT, NEVER THE LADDER: `card` and `rich` each cover
   * both orientations, and `wide`/`tall` count cells rather than compare them.
   */
  aspect: number;
  /** At least {@link ASPECT_LANDSCAPE}× wider than tall — put things side by
   *  side. False together with `portrait` means the box is BALANCED. */
  landscape: boolean;
  /** At least {@link ASPECT_LANDSCAPE}× taller than wide — stack. */
  portrait: boolean;
}

/**
 * The tier a measured box lands in. Widgets self-measure
 * (`bind:clientWidth`/`bind:clientHeight`) and pass the result here.
 *
 * PRE-MEASURE (`w`/`h` still 0) returns `fallback`, which defaults to `micro` —
 * the only tier that fits inside every real cell, so the first paint can never
 * be the frame that overflows. A widget that knows its size token can do better
 * by passing `fallbackTierOf(size)` (`@pendi/widgets`), which is the token's
 * shape CAPPED AT `card`.
 *
 * Do not pass `shapeOf(size)` raw: `shapeOf('tower')` is `rich`, and a 2×3 tower
 * is placeable on a 2-column phone board where it measures 264 × 404 — so the
 * raw shape paints the fullest layout, extras and all, inside the narrowest
 * two-cell box on the board and then snaps back. `fallbackTierOf` is provably
 * never above the measured tier on any board we ship (see `sizes.test.ts`).
 */
export function contentTier(
  w: number,
  h: number,
  fallback: ContentTier = "micro",
): ContentTier {
  if (!(w > 0) || !(h > 0)) return fallback;
  const { nanoW, nanoH, cell, richLong, richShort } = TIER_BREAKPOINTS;
  if (w < nanoW || h < nanoH) return "nano";
  // One grid row tall: either a lone cell (micro) or a horizontal strip.
  if (h < cell) return w < cell ? "micro" : "strip";
  // Taller than a row but only one cell wide — a vertical rail.
  if (w < cell) return "rail";
  // Two roomy axes. `rich` wants a long side AND a non-token short side, in
  // either orientation, so a 2×3 tower reads as rich exactly like a 3×2 panel —
  // but NOT a banner: past `RICH_MAX_ASPECT` the box is a strip that happens to
  // be tall enough, and the extras `rich` promises have nowhere to go.
  const long = Math.max(w, h);
  const short = Math.min(w, h);
  const roomy = long >= richLong && short >= richShort;
  return roomy && long < short * RICH_MAX_ASPECT ? "rich" : "card";
}

/**
 * {@link contentTier} plus the axis facts — build a {@link ContentBox} with this
 * rather than by hand, so `wide`/`tall`/`aspect` can never disagree with `tier`.
 *
 * TWO BOXES, ON PURPOSE. `w`/`h` are the pixels the content paints into (the
 * shell's BODY: inside the border and padding, below the header), because that
 * is the row budget and the aspect a layout is decided by. `frame` is the box
 * the CELL handed the widget, and when it is given the CELL decides `tier`,
 * `wide` and `tall`.
 *
 * That split is load-bearing: {@link TIER_BREAKPOINTS} is calibrated against
 * `n × cell − 2 × margin`, so deriving the tier from a body that has already
 * lost a border, two paddings and a header reads a 320-phone `tall` (124 × 264
 * cell → 98 × 208 body) as `nano` and a desktop `panel` as `card`. Same
 * function, one box, when there is no chrome between the two.
 */
export function contentBox(
  w: number,
  h: number,
  fallback: ContentTier = "micro",
  frame?: { w: number; h: number },
): ContentBox {
  const fw = frame ? frame.w : w;
  const fh = frame ? frame.h : h;
  const tier = contentTier(fw, fh, fallback);
  // Each axis fact is read off the box it is a fact ABOUT: cell counts from the
  // frame, aspect from the body the layout actually fills.
  const cellMeasured = fw > 0 && fh > 0;
  const measured = w > 0 && h > 0;
  const aspect = measured ? w / h : 1;
  return {
    w,
    h,
    tier,
    // Pre-measure there are no pixels to ask, so fall back to what the tier
    // claims — which is the conservative answer for the fallback tiers.
    wide: cellMeasured ? fw >= TIER_BREAKPOINTS.cell : isWide(tier),
    tall: cellMeasured ? fh >= TIER_BREAKPOINTS.cell : isTall(tier),
    aspect,
    landscape: measured && aspect >= ASPECT_LANDSCAPE,
    portrait: measured && aspect <= 1 / ASPECT_LANDSCAPE,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Row budget — "show the top N that fit whole" needs one answer, not eleven
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The height of ONE single-line row at each tier: the line box of the type step
 * that tier uses (`text-[11px]`/`text-xs` → 16, `text-sm` → 20). A default, not
 * a law — a widget whose rows carry a second line or a 20 px avatar passes its
 * own number to {@link rowsThatFit}. What it is NOT is a fresh magic number per
 * widget, which is how eleven widgets ended up with eleven `bh > 200`s.
 *
 * An INTERACTIVE row is a tap target and is bounded by {@link TAP_MIN_PX}
 * instead on a coarse pointer (DESIGN.md rule 7) — six 16 px rows fit where two
 * 36 px buttons do.
 */
export const ROW_PX: Record<ContentTier, number> = {
  nano: 16,
  micro: 16,
  strip: 16,
  rail: 16,
  card: 20,
  rich: 20,
};

/** The vertical gap between rows the tiers assume (`gap-1`). */
export const ROW_GAP_PX = 4;

/** Minimum tap target on a coarse pointer. A control that cannot have this much
 *  is DROPPED, never shrunk (DESIGN.md rule 7) — and its capability then has to
 *  live at a larger size, in the detail surface, or in config. */
export const TAP_MIN_PX = 36;

/**
 * How many rows of `rowPx` (separated by `gap`) fit WHOLE in `available` px.
 *
 * The primitive under {@link rowsIn}; prefer that, which does the subtraction
 * for you. `available` is the height the LIST gets, not the height the body
 * gets — every first-party widget puts fixed chrome in the body (an add-input,
 * a hero, a legend), and this helper cannot see it.
 *
 * `gap` defaults to {@link ROW_GAP_PX} (`gap-1`, what the tiers assume). Pass
 * `gap: 0` for CLAMPED TEXT LINES — a `line-clamp-3` paragraph's lines are one
 * flow with no gap between them, so budgeting 4 px each under-counts by a line
 * on a phone tile. Returns 0 rather than a negative count when there is no room
 * at all, so `list.slice(0, rowsThatFit(...))` is always safe.
 */
export const rowsThatFit = (
  available: number,
  rowPx: number,
  gap: number = ROW_GAP_PX,
): number => {
  if (!(available > 0) || !(rowPx > 0)) return 0;
  // n rows occupy n·row + (n−1)·gap, so n ≤ (available + gap) / (row + gap).
  return Math.max(0, Math.floor((available + gap) / (rowPx + gap)));
};

/** Options for {@link rowsIn}. Every field has a default that is right for a
 *  plain list of single-line rows at the box's own tier. */
export interface RowsInOptions {
  /**
   * Fixed chrome the widget puts INSIDE the body, above/below the list — an
   * add-input, a hero number, a footer, a donut, a section label. `box.h` is
   * the whole body; the list only gets what this leaves.
   *
   * This is the subtraction rule 2 was silently asking every widget to do, and
   * the one they each got wrong differently. Measure it (`bind:clientHeight` on
   * the chrome) or use the constant you sized it with — never guess it twice.
   */
  reserve?: number;
  /** Height of ONE row. Defaults to `ROW_PX[box.tier]` — override when a row
   *  carries a second line, an avatar, or is a {@link TAP_MIN_PX} tap target. */
  rowPx?: number;
  /** Gap between rows. Defaults to {@link ROW_GAP_PX}; pass 0 for clamped text
   *  lines, which are one flow and have no gap. */
  gap?: number;
}

/**
 * Rule 2 as an API: how many rows fit WHOLE in this box, after the widget's own
 * fixed chrome. ONE implementation of `box.h − chrome`, so eleven widgets
 * cannot each get the subtraction wrong in their own way.
 *
 * ```ts
 * // The body is the input row plus whatever list fits under it.
 * const n = rowsIn(box, { reserve: inputH });
 * const shown = todos.slice(0, n);
 * ```
 */
export const rowsIn = (box: ContentBox, opts: RowsInOptions = {}): number =>
  rowsThatFit(
    box.h - (opts.reserve ?? 0),
    opts.rowPx ?? ROW_PX[box.tier],
    opts.gap ?? ROW_GAP_PX,
  );

/**
 * Content density from the widget's MEASURED pixel box.
 *
 * KEPT for the widgets that still branch on it, now derived from
 * {@link contentTier} so there is one calibration and not two. The mapping is
 * the honest one: a phone strip (264 × 124) and a phone tile (159²) are both
 * `compact` — under the old thresholds the strip claimed `full` and overflowed.
 * Pre-measure is `compact` for the same reason `contentTier` defaults to
 * `micro`: every change here can only ever show LESS, which cannot clip.
 *
 * Prefer `contentTier` in new code — three buckets cannot tell a wide strip
 * from a narrow rail, and that distinction is most of the phone bug.
 */
export const pixelDensity = (w: number, h: number): Density => {
  const t = contentTier(w, h);
  if (t === "rich") return "expanded";
  return t === "rail" || t === "card" ? "full" : "compact";
};
