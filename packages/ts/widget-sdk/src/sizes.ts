/**
 * Widget size variants and the content-tier ladder a widget switches layout on.
 * DESIGN.md §"The boxes are small, and they are known" and §"The tier ladder"
 * are the calibration of record — the measured board table, every threshold's
 * justification, and the tests that pin them.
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

/**
 * How much a widget's MEASURED box can actually hold — the one signal a widget
 * switches its layout on. Read it as "what fits WHOLE", never "how much can be
 * crammed".
 *
 * A TRAP: the ordering puts `rail` above `strip`, because it ranks "can I stack
 * rows?", so `tierAtLeast(t, 'strip')` is true inside the NARROWEST box on the
 * board (124 px). Never ask the ladder about an axis — ask `box.wide` /
 * {@link isWide}, `box.tall` / {@link isTall}.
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
 * Deliberately EXPORTED: a widget needing a sub-decision inside a tier ("do the
 * sunrise/sunset feet fit under the hero?") keys off these rather than a fresh
 * magic number.
 */
export const TIER_BREAKPOINTS = {
  /** Below this on either axis only a single glyph is legible. No real board
   *  cell is `nano` — this is the floor for previews and denser grids. */
  nanoW: 100,
  nanoH: 80,
  /** One cell or two. Every measured 1-span is ≤ 181 (a 1920 px desktop reaches
   *  217) and the smallest 2-span is 264, or 238 under the edit pill. */
  cell: 224,
  /** `rich` needs one generous axis AND a real second one, so a 2×2 block
   *  (264–378 square) stays `card`. */
  richLong: 432,
  richShort: 280,
} as const;

/**
 * The aspect ceiling on `rich`: past this the box is a BANNER, and the extras
 * `rich` promises have nowhere to go.
 *
 * 1.8 AND NOT 2. At 2 the boundary sits inside the 26 px the edit pill takes, so
 * a 744-board 1×2 would read `card` at rest (2.05) and `rich` while the user
 * arranged the board (1.97) — a shrinking box promoted to the biggest layout.
 * The safe window is (1.668, 1.964); `sizes.test.ts` pins the window, not just
 * the number, along with the one deliberate non-monotone edge this buys (at a
 * fixed short side a growing long side eventually demotes `rich` → `card`).
 */
export const RICH_MAX_ASPECT = 1.8;

/**
 * When a box counts as landscape (and, mirrored, as portrait) — 7:5, the point
 * where laying two things side by side beats stacking them. Between the two the
 * box is BALANCED and both flags are false, which is an answer and not a gap.
 */
export const ASPECT_LANDSCAPE = 1.4;

/**
 * Does the box have TWO grid cells of width? The question widgets ask most, and
 * the one the tier ladder answers wrong. `nano` is neither wide nor tall.
 */
export const isWide = (t: ContentTier): boolean =>
  t === "strip" || t === "card" || t === "rich";

/** Does the box have TWO grid cells of height — i.e. can rows be stacked? */
export const isTall = (t: ContentTier): boolean =>
  t === "rail" || t === "card" || t === "rich";

/** A measured box plus the tier it lands in — what the shell hands its body. */
export interface ContentBox {
  /** The BODY's pixels: inside the frame's padding, below its header — so `h` is
   *  a row budget you can hand straight to {@link rowsIn}. */
  w: number;
  h: number;
  /** The CELL's tier, not the body's (see {@link contentBox}'s `frame`). */
  tier: ContentTier;
  /** `w` is at least two grid cells — a label fits beside a value. */
  wide: boolean;
  /** `h` is at least two grid cells — rows can be stacked. */
  tall: boolean;
  /** `w / h` of the BODY. 1 before the box is measured, so a first paint reads
   *  as square rather than as `NaN`/`Infinity`. */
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
 * Pre-measure (`w`/`h` still 0) returns `fallback`, which defaults to `micro` —
 * the only tier that fits inside every real cell, so the first paint can never
 * be the frame that overflows. A widget that knows its size token passes
 * `fallbackTierOf(size)` (`@pendi/widgets`) and NOT `shapeOf(size)`:
 * `shapeOf('tower')` is `rich`, and a tower is placeable on a 2-column phone
 * where it measures 264 × 404.
 */
export function contentTier(
  w: number,
  h: number,
  fallback: ContentTier = "micro",
): ContentTier {
  if (!(w > 0) || !(h > 0)) return fallback;
  const { nanoW, nanoH, cell, richLong, richShort } = TIER_BREAKPOINTS;
  if (w < nanoW || h < nanoH) return "nano";
  if (h < cell) return w < cell ? "micro" : "strip";
  if (w < cell) return "rail";
  const long = Math.max(w, h);
  const short = Math.min(w, h);
  const roomy = long >= richLong && short >= richShort;
  return roomy && long < short * RICH_MAX_ASPECT ? "rich" : "card";
}

/**
 * {@link contentTier} plus the axis facts — build a {@link ContentBox} with this
 * rather than by hand, so `wide`/`tall`/`aspect` can never disagree with `tier`.
 *
 * TWO BOXES, ON PURPOSE. `w`/`h` are the BODY's pixels; `frame` is the box the
 * CELL handed the widget, and when given it decides `tier`, `wide` and `tall`.
 * {@link TIER_BREAKPOINTS} is calibrated against `n × cell − 2 × margin`, so a
 * tier derived from a body that has already lost a border, two paddings and a
 * header reads a tier or two low — a 320-phone `tall` comes out `nano`. Pass one
 * box when there is no chrome between the two.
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
  const cellMeasured = fw > 0 && fh > 0;
  const measured = w > 0 && h > 0;
  const aspect = measured ? w / h : 1;
  return {
    w,
    h,
    tier,
    // Pre-measure there are no pixels to ask, so fall back to what the tier
    // claims — the conservative answer for the fallback tiers.
    wide: cellMeasured ? fw >= TIER_BREAKPOINTS.cell : isWide(tier),
    tall: cellMeasured ? fh >= TIER_BREAKPOINTS.cell : isTall(tier),
    aspect,
    landscape: measured && aspect >= ASPECT_LANDSCAPE,
    portrait: measured && aspect <= 1 / ASPECT_LANDSCAPE,
  };
}

/**
 * The height of ONE single-line row at each tier: the line box of the type step
 * that tier uses (`text-[11px]`/`text-xs` → 16, `text-sm` → 20). A default, not
 * a law — a row carrying a second line, a 20 px avatar, or a {@link TAP_MIN_PX}
 * tap target passes its own number to {@link rowsIn}.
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
 * for you. `available` is the height the LIST gets, not the height the BODY
 * gets — this helper cannot see the widget's own fixed chrome. Returns 0 rather
 * than a negative count, so `list.slice(0, rowsThatFit(...))` is always safe.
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
   * add-input, a hero number, a footer, a donut, a section label. `box.h` is the
   * WHOLE body, so a widget that omits this budgets nothing for its own chrome
   * and overflows. Measure it (`bind:clientHeight`) or use the constant you
   * sized it with — never guess it twice.
   */
  reserve?: number;
  /** Height of ONE row. Defaults to `ROW_PX[box.tier]`. */
  rowPx?: number;
  /** Gap between rows. Defaults to {@link ROW_GAP_PX}; pass 0 for CLAMPED TEXT
   *  LINES, which are one flow with nothing between them — budgeting 4 px each
   *  under-counts by a line on a phone tile. */
  gap?: number;
}

/** How many rows fit WHOLE in this box, after the widget's own fixed chrome
 *  (DESIGN.md content rule 2). */
export const rowsIn = (box: ContentBox, opts: RowsInOptions = {}): number =>
  rowsThatFit(
    box.h - (opts.reserve ?? 0),
    opts.rowPx ?? ROW_PX[box.tier],
    opts.gap ?? ROW_GAP_PX,
  );

/**
 * Content density from the widget's MEASURED pixel box, derived from
 * {@link contentTier} so there is one calibration and not two.
 *
 * Prefer `contentTier` in new code — three buckets cannot tell a wide strip from
 * a narrow rail, which is the distinction a phone board turns on.
 */
export const pixelDensity = (w: number, h: number): Density => {
  const t = contentTier(w, h);
  if (t === "rich") return "expanded";
  return t === "rail" || t === "card" ? "full" : "compact";
};
