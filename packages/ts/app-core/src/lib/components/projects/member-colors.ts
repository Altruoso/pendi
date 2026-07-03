/**
 * Stable per-member hue so "who is doing what" reads identically on the
 * kanban board and the timeline: FNV-1a over the user id picks a slot on a
 * golden-angle hue wheel. Colors are HSL on purpose - saturation is a live
 * axis: the timeline saturates a day's cell by how much work lands on it.
 */
const hueOf = (userId: string): number => {
	let h = 0x811c9dc5;
	for (let i = 0; i < userId.length; i++) {
		h ^= userId.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return Math.abs((h % 360) | 0);
};

/** Full HSL control: saturation/lightness in %, optional alpha 0..1. */
export const memberHsl = (
	userId: string,
	sat: number,
	light: number,
	alpha = 1
): string => `hsl(${hueOf(userId)} ${sat}% ${light}% / ${alpha})`;

/** Border/ring/dot color for a member. */
export const memberColor = (userId: string): string => memberHsl(userId, 55, 55);

/** Low-alpha fill for bars and card tints. */
export const memberColorMuted = (userId: string): string => memberHsl(userId, 45, 65, 0.35);
