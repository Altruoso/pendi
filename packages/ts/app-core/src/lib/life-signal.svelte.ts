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
	// `set_break`, not `set_essentials`: the latter has never existed, so the
	// entry matched nothing and the You tab never reseeded after the model
	// changed a meal or a coffee.
	set_break: 'profile',
	set_focus_style: 'profile',
	// Projects — the page and the Life doorway both listen for this anchor.
	create_project: 'project',
	update_project: 'project',
	add_project_steps: 'project',
	log_project_step: 'project',
	update_project_step: 'project',
	break_down_task: 'project',
	// Day-plan blocks. The Today page rebuilds its plan on the 'plan' signal,
	// but the anchor a block tool touches is 'block', and nothing mapped it.
	add_event: 'block',
	move_block: 'block',
	remove_block_for_day: 'block',
	restore_block_for_day: 'block',
	remove_recurring_block: 'block',
	update_recurring_block: 'block',
	reclassify_block: 'block',
	set_block_outcome: 'block',
	// Trackers and the live timer. No section listens for either kind yet, so
	// these are inert today — and they are here anyway, because this map is the
	// source of truth for what a tool TOUCHED, not a record of who happens to be
	// listening. The entries that were missing above (`set_break`, the block
	// tools) each cost a surface that silently stopped reseeding; the fix is to
	// keep the map exhaustive as tools land, not to remember later.
	log_tracker: 'tracker',
	start_focus: 'focus',
	stop_focus: 'focus'
};
