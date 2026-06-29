/**
 * Widget size variants, keyed on shape (columns × rows). The board's grid width
 * (set by its dashboard type) decides how many fit per row; a widget just
 * declares which footprints it supports. `densityOf` / `pixelDensity` bucket
 * these so a widget writes a couple of layouts, not nine.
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
 * Content density from the widget's MEASURED pixel box — the reliable signal,
 * since an abstract span (e.g. 2×1) is a different physical size on a 2-col vs a
 * 6-col grid. Widgets self-measure (bind:clientWidth/Height) and pick a layout
 * that fits the box and elaborates with room: compact → full → expanded (extras).
 */
export const pixelDensity = (w: number, h: number): Density => {
  if (w === 0 || h === 0) return "full"; // pre-measure: assume the common case
  // A single grid row (~130–150px) should still show a full card, not a bare
  // summary — only genuinely small tiles collapse to compact.
  if (w < 200 || h < 116) return "compact";
  if (w >= 460 && h >= 320) return "expanded";
  return "full";
};
