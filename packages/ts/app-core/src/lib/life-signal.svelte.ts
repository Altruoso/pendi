// Cross-surface "an anchor changed" signal: the Pendi chat bumps it after a
// mutating tool runs, naming which Life anchors were touched, and the manual Life
// sections refetch so an AI edit appears without a reload. 'plan' is the day-plan
// signal the Today page rebuilds on (re-exported by plan-signal.svelte).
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
 * derives the touched anchor from a tool's card where it has one, but this map is
 * the source of truth so a live refresh NEVER depends on card emission (an older
 * API, a card-less tool, a future tool). Keep it exhaustive.
 */
export const TOOL_ANCHOR_FALLBACK: Record<string, ChatCardAnchor> = {
	upsert_commitment: 'commitment',
	remove_commitment: 'commitment',
	upsert_amenity: 'amenity',
	remove_amenity: 'amenity',
	classify_game_amenity: 'amenity',
	upsert_practice: 'practice',
	remove_practice: 'practice',
	track_rhythm: 'rhythm',
	remove_rhythm: 'rhythm',
	track_media: 'media',
	untrack_media: 'media',
	mark_watched: 'media',
	create_pursuit: 'pursuit',
	update_pursuit: 'pursuit',
	remove_pursuit: 'pursuit',
	log_pursuit_progress: 'pursuit',
	plan_finish_push: 'pursuit',
	cancel_finish_push: 'pursuit',
	set_task_appeal: 'pursuit',
	plan_exam_prep: 'exam',
	update_exam_plan: 'exam',
	remove_exam_plan: 'exam',
	set_quotas: 'quotas',
	// One 'profile' kind reseeds the whole profile at once. `set_focus_style`
	// emits a 'settings' card, so it is listed here to still reseed the You tab.
	update_understanding: 'profile',
	set_about_you: 'profile',
	// `set_break`, not `set_essentials`: the latter has never existed, so an entry
	// for it matches nothing and the You tab never reseeds after a meal changes.
	set_break: 'profile',
	set_focus_style: 'profile',
	create_project: 'project',
	update_project: 'project',
	add_project_steps: 'project',
	log_project_step: 'project',
	update_project_step: 'project',
	break_down_task: 'project',
	// The Today page rebuilds its plan on the 'plan' signal, but the anchor a
	// block tool TOUCHES is 'block'.
	add_event: 'block',
	move_block: 'block',
	remove_block_for_day: 'block',
	restore_block_for_day: 'block',
	remove_recurring_block: 'block',
	update_recurring_block: 'block',
	reclassify_block: 'block',
	set_block_outcome: 'block',
	// No section listens for either kind yet, so these are inert — and here anyway,
	// because this map records what a tool TOUCHED and not who is listening. A
	// missing entry costs a surface that silently stops reseeding.
	log_tracker: 'tracker',
	start_focus: 'focus',
	stop_focus: 'focus'
};
