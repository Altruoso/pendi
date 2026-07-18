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

/**
 * Every mutating tool → the anchor whose manual list must refresh. The chat
 * derives the touched anchor from a tool's card when it has one, but this map
 * is the source of truth so a live refresh NEVER depends on card emission (an
 * older API, a card-less tool, a future tool). Keep it exhaustive.
 */
export const TOOL_ANCHOR_FALLBACK: Record<string, ChatCardAnchor> = {
	// Commitments
	upsert_commitment: 'commitment',
	remove_commitment: 'commitment',
	// Amenities
	upsert_amenity: 'amenity',
	remove_amenity: 'amenity',
	classify_game_amenity: 'amenity',
	// Recurring practices
	upsert_practice: 'practice',
	remove_practice: 'practice',
	// Rhythms
	track_rhythm: 'rhythm',
	remove_rhythm: 'rhythm',
	// Tracked media / library
	track_media: 'media',
	untrack_media: 'media',
	mark_watched: 'media',
	// Pursuits
	create_pursuit: 'pursuit',
	update_pursuit: 'pursuit',
	remove_pursuit: 'pursuit',
	log_pursuit_progress: 'pursuit',
	plan_finish_push: 'pursuit',
	cancel_finish_push: 'pursuit',
	set_task_appeal: 'pursuit',
	// Exams
	plan_exam_prep: 'exam',
	update_exam_plan: 'exam',
	remove_exam_plan: 'exam',
	// Quotas
	set_quotas: 'quotas',
	// Profile / "Me" surface — Pendi's read-on-you + day-shaping fields. One
	// 'profile' kind reseeds the whole profile (wake/sleep/meals/focus/bio/
	// understanding at once). set_focus_style emits a 'settings' card, so it's
	// listed here to still reseed the You tab.
	update_understanding: 'profile',
	set_about_you: 'profile',
	set_essentials: 'profile',
	set_focus_style: 'profile'
};
