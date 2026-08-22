/**
 * The one list of member colours a tracker comparison is drawn from — dependency
 * -free so `@pendi/app-core` can import it through `@pendi/ui/comparison-palette`
 * and neither package owns a second copy. DESIGN.md §"Energy & kinds of time" has
 * the measured separations and why this file is the guard's own source of truth.
 *
 * NO ACCENT TOKEN MAY JOIN THIS LIST. `--chart-1` resolves to `var(--primary)`,
 * which follows `data-accent`, so it has no fixed hue: four of the seven accents
 * share a hue angle with a `--kind-*` token, and on five of the seven themes a
 * Sky accent and `--kind-work` are the same line or within the 0.03 OKLab floor
 * of it. Every entry here is defined in every theme block, so the palette follows
 * `data-theme` while owing nothing to `data-accent`.
 *
 * ORDER IS PART OF THE CONTRACT: consecutive slots stay ≥ 75° apart in hue and
 * the first four ≥ 80° pairwise, across every theme block — a two-member
 * comparison is the common one. Past the eighth member the colours repeat, which
 * is survivable only because the legend names every member beside their swatch.
 *
 * The `-mark` members, not the raw hues: a series line is a graphical object on
 * the chart's surface and owes 3:1, which the raw hues do not pay (Dawn: `--mind`
 * 2.49, `--leisure` 2.74). A mark moves lightness only, so the hue separations
 * above survive intact.
 */
export const COMPARISON_PALETTE = [
	'var(--kind-work-mark)',
	'var(--kind-break-mark)',
	'var(--kind-movement-mark)',
	'var(--leisure-mark)',
	'var(--mind-mark)',
	'var(--kind-connection-mark)',
	'var(--kind-rest-mark)',
	'var(--kind-personal-mark)'
] as const;
