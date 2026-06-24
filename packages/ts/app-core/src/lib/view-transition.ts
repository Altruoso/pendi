import { tick } from 'svelte';

/**
 * Run a state mutation inside a View Transition — the cell → detail/page morph
 * pattern used across the home (day timeline, wellbeing donut) and the widget
 * board. Falls back to an instant apply when the API is missing or the user
 * prefers reduced motion. Shared so every surface morphs the same way.
 */
export function withViewTransition(apply: () => void): void {
	const doc = document as Document & {
		startViewTransition?: (cb: () => Promise<void> | void) => unknown;
	};
	const reduce =
		typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	if (!doc.startViewTransition || reduce) {
		apply();
		return;
	}
	doc.startViewTransition(async () => {
		apply();
		await tick();
	});
}

/** A stable, unique `view-transition-name` for a placed widget (per placement). */
export const widgetTransitionName = (uid: string): string => `widget-${uid}`;
