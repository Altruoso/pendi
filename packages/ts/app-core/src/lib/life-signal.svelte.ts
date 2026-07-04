// Cross-surface "an anchor changed" signal — the Pendi chat bumps it after a
// mutating tool runs, naming which Life anchors were touched; the manual Life
// sections refetch/reseed so an AI edit appears without a reload. 'plan' is
// the original day-plan signal the Today page rebuilds on (plan-signal.svelte
// re-exports that view for its existing consumers).
import type { ChatCardAnchor } from '@pendi/types';

export type LifeSignalKind = ChatCardAnchor | 'plan';

export const lifeSignal = $state({ version: 0, kinds: [] as LifeSignalKind[] });

export function bumpLifeSignal(kinds: LifeSignalKind[]): void {
	if (!kinds.length) return;
	lifeSignal.kinds = kinds;
	lifeSignal.version += 1;
}

/** Did the latest bump touch this anchor? Read alongside lifeSignal.version. */
export function signalTouches(kind: LifeSignalKind): boolean {
	return lifeSignal.kinds.includes(kind);
}

/** Mutating tools that emit no card still refresh their anchor's lists. */
export const TOOL_ANCHOR_FALLBACK: Record<string, ChatCardAnchor> = {
	log_pursuit_progress: 'pursuit',
	plan_finish_push: 'pursuit',
	cancel_finish_push: 'pursuit',
	set_task_appeal: 'pursuit',
	classify_game_amenity: 'amenity'
};
