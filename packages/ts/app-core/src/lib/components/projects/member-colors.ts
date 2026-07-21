/**
 * Stable per-member colour, so "who is doing what" reads identically on the
 * kanban board and the timeline: FNV-1a over the user id picks a hue on a
 * wheel, and everything else is derived from one intensity dial.
 *
 * OKLCH, not HSL. The theme (`@pendi/ui`'s `app.css`) is an OKLCH token system,
 * and HSL is not perceptually uniform: at a fixed saturation and lightness its
 * yellows come out glaring and its blues nearly black, so two members drawn
 * "the same" carry visibly different weight and one of them competes with the
 * foreground. In OKLCH a fixed L and C hold their perceived lightness across
 * the whole hue wheel, which is exactly the property a per-person palette needs.
 */

/** 0..360 — deterministic, so a member keeps their colour across sessions. */
const hueOf = (userId: string): number => {
	let h = 0x811c9dc5;
	for (let i = 0; i < userId.length; i++) {
		h ^= userId.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return Math.abs((h % 360) | 0);
};

/** Solo work (nobody assigned) wears the warm base hue rather than a stranger's. */
const SOLO_HUE = 55;

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);

/** The hue a member's colour sits on. `null` = unassigned/solo. */
export const memberHue = (userId: string | null): number => (userId ? hueOf(userId) : SOLO_HUE);

/**
 * A member's colour at a given `intensity` (0..1) and `alpha` (0..1).
 *
 * Intensity is the live axis the timeline drives: a day cell holding more of
 * the day's capacity reads hotter, because chroma rises and lightness falls
 * together. One dial rather than the old separate saturation/lightness pair,
 * so no caller can accidentally mint an off-system colour.
 */
export function memberTint(userId: string | null, intensity = 1, alpha = 1): string {
	const t = clamp01(intensity);
	const chroma = (0.02 + 0.13 * t).toFixed(3);
	const light = (0.8 - 0.14 * t).toFixed(3);
	return `oklch(${light} ${chroma} ${memberHue(userId)} / ${clamp01(alpha)})`;
}

/** Border/ring/dot colour for a member — the full-strength identity colour. */
export const memberColor = (userId: string): string => memberTint(userId, 1, 1);

/** Low-alpha fill for bars and card tints. */
export const memberColorMuted = (userId: string): string => memberTint(userId, 0.6, 0.35);
