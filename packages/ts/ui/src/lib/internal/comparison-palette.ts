/**
 * The one list of member colours a tracker comparison is drawn from.
 *
 * It lives alone in its own dependency-free module because TWO packages need
 * it and neither may own a second copy. `comparison-plot.ts` re-exports it for
 * the chart's positional default; `@pendi/app-core`'s `comparison-view.ts`
 * imports it through the `@pendi/ui/comparison-palette` entry point to build
 * the explicit, viewer-aware colours every surface passes in. Those two
 * assignments differ on purpose (see below), but they must draw from the same
 * list in the same order, or the same person is one colour on a card and
 * another on the full view.
 *
 * That is not a hypothetical: both halves of this feature were written at the
 * same time and each pinned its own copy of these eight strings in its own test
 * file, so neither suite could ever see the other drift. A single export makes
 * the drift impossible rather than merely detectable.
 *
 * **Every entry is accent-INDEPENDENT, and that is the constraint that picked
 * them.** `--chart-1` resolves to `var(--primary)`, which follows `data-accent`
 * — a free user choice — so a palette containing it has no fixed hue at all.
 * The collisions are exact, not theoretical: four of the seven accents share a
 * hue angle with a `--kind-*` token, Sky with `--kind-work` at 235°, Sage with
 * `--kind-movement` at 150°, Lavender with `--kind-rest` at 300° and Clementine
 * — the DEFAULT accent — with `--kind-break` at 55°. On **Dawn and Light** (the
 * bare `:root` block, which `light` does not override) Sky is
 * `oklch(0.62 0.11 235)` and so is `--kind-work`: the same three numbers, so
 * the two lines are one colour. **The dark families are no better, and for the
 * opposite reason to the one you would guess:** Sky does have a dark override,
 * and it is what closes the gap rather than opening it. The ~0.08 lift moves Sky
 * to `oklch(0.7 0.11 235)` — `--kind-work`'s own lightness at `--kind-work`'s own
 * hue — leaving the pair 0.0095 apart in OKLab on `dusk` and `dark` and 0.0288 on
 * `umber`, all three INSIDE the 0.03 floor `token-contrast.test.ts` holds a
 * plotted set to. Only `contrast` and `sand` genuinely separate the two, by
 * restating `--kind-work` at their own lightness and chroma (ΔE 0.142 and 0.101).
 * So on five of the seven themes a Sky accent and `--kind-work` are the same line
 * or indistinguishable from it. A Sky user comparing with a single friend is the
 * most ordinary configuration this feature has, and it is the one that breaks.
 * So the accent tokens stay out, and the `--kind-*` family
 * plus `--leisure` and `--mind` supply eight fixed hues instead — all defined
 * in every theme block, so the palette still follows `data-theme` while owing
 * nothing to `data-accent`.
 *
 * Hues in slot order, on the base block: 235°, 55°, 150°, 330°, 195°, 20°,
 * 300°, 110°. **`sand` shifts several of these by a few degrees** (work 240°,
 * movement 160°, connection 15°), so the guarantees below are the worst case
 * across all six theme blocks, not the base block's own figures:
 *
 *  - **Consecutive slots are at least 75° apart** — the tightest is `sand`'s
 *    connection 15° → rest 300°. So each member added is far from the one
 *    before them.
 *  - **The first four are at least 80° apart pairwise** — the tightest is
 *    `sand`'s work 240° ↔ movement 160° — which covers the common comparison.
 *    Past that the spread necessarily tightens: eight hues over a 360° wheel
 *    average 45°, and by the eighth slot the closest pair (`--leisure` 330° and
 *    `--kind-rest` 300°) is about 30° apart.
 *
 * Hue angle is the pessimistic reading, because lightness and chroma separate
 * these too. Minimum pairwise OKLab ΔE over all eight slots runs **0.066**
 * (contrast, work/mind) to **0.076** (light, leisure/rest) — measured on the
 * `-mark` members these slots actually name. The correction costs a little of
 * this, since it moves lightness and these are separated partly BY lightness:
 * on Dawn the tightest pair goes 0.077 → 0.067. Still more than twice the 0.03
 * floor `token-contrast.test.ts` holds them to, and that test now sweeps all
 * eight together rather than only the six kinds, so the erosion cannot creep.
 * It reads the membership OFF this array rather than listing the eight again:
 * a restated copy would keep sweeping the old set after somebody swapped a slot
 * here, holding eight hues apart while the chart drew a ninth nobody measured.
 *
 * **Past the eighth member the colours repeat.** That is survivable only
 * because colour is never the sole carrier of identity here: the legend names
 * every member beside their swatch, and an off-scale rail carries its own
 * label. A reader who cannot tell two lines apart can always still read who is
 * who.
 *
 * **The two assignments over this list are deliberately different, and a
 * consumer must not mix them.** {@link paletteColor} is positional and knows
 * nothing about who is looking — it is the chart's fallback when a series
 * arrives with no `color`. `seriesColors` in `@pendi/app-core` reserves slot 0
 * for the VIEWER wherever they sit in the member array, so a person keeps their
 * colour between a friend page and a circle page. Those disagree for any member
 * list where the viewer is not first, which is why every surface passes explicit
 * colours and the positional default is only ever a floor.
 */
/**
 * The MARK members, not the raw hues.
 *
 * A series line is a graphical object drawn on the chart's own surface, so it
 * owes 3:1 there — and the raw hues do not pay it: on Dawn, `--mind` measures
 * 2.49 and `--leisure` 2.74 against the page, bare. The `-mark` sibling is the
 * same hue and chroma moved in lightness only, so the palette keeps every one
 * of the HUE-ANGLE separations described above exactly; the perceptual ΔE it
 * costs a little, and the paragraph above states the measured figure rather
 * than claiming otherwise. Of the 56 theme × token pairings, 11 are corrected
 * and 45 resolve to the identical colour.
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
