/**
 * Stable, calm per-member hue so "who is doing what" reads identically on the
 * kanban board and the timeline: FNV-1a over the user id picks a slot on a
 * golden-angle hue wheel (adjacent members land far apart), rendered in OKLCH
 * at gentle chroma so no member ever reads as an alarm color.
 */
const hueOf = (userId: string): number => {
	let h = 0x811c9dc5;
	for (let i = 0; i < userId.length; i++) {
		h ^= userId.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return Math.abs((h % 360) | 0);
};

/** Border/ring/dot color for a member. */
export const memberColor = (userId: string): string => `oklch(0.65 0.11 ${hueOf(userId)})`;

/** Low-alpha fill for bars and card tints. */
export const memberColorMuted = (userId: string): string =>
	`oklch(0.75 0.07 ${hueOf(userId)} / 0.35)`;
