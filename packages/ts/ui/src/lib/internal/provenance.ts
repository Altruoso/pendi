/**
 * Where a block came from, and which blocks the day could not settle.
 *
 * Both are presentation-only derivations over data the engine already produced
 * (`PlanBlock.origin`, `GeneratedDayPlan.conflicts`). They live here rather than
 * inside `day-timeline.svelte` because they are plain string/`Map` work with
 * real edge cases — an empty uid, two calendars a user labelled the same, a
 * block in more than one clash — and those deserve to be testable without
 * mounting a timeline.
 *
 * Nothing in this file knows a vendor's name: `BlockOrigin.sources[].name` is
 * the user's own label for a connected calendar ("Work", "Family"), and a new
 * backend is a new source row, not a change here.
 */

import type { BlockOrigin, PlanConflict } from '@pendi/types';

/**
 * Between calendar names in the visible label. A middot, not a comma: the names
 * are peers ("Work · Personal"), and the label sits inline beside a clock time
 * where a comma would read as punctuation belonging to the sentence around it.
 */
export const SOURCE_SEPARATOR = ' · ';

/**
 * Uid prefix the engine stamps on a block seeded from a connected calendar.
 * Duplicated from `@pendi/engine` deliberately: `@pendi/ui` depends only on
 * `@pendi/types`, and a presentational package should not pull the scheduling
 * engine in to answer one boolean.
 */
const EXTERNAL_UID_PREFIX = 'extcal-';

/**
 * Did this block come from someone else's calendar?
 *
 * Load-bearing, not cosmetic: this is what stops the timeline offering to drag
 * or resize an imported event. Pendi never moves what it does not own, and a
 * local override on an imported block would silently disagree with its source
 * while the meeting had not moved for anybody else in the room. The resolution
 * sheet says exactly that in words; this is what makes the sentence true.
 *
 * `origin` is the primary signal — minted in one place, alongside the import —
 * and the uid prefix is a structural fallback, so a block still reads as
 * imported if provenance failed to populate. Either alone would be a single
 * point of failure for a rule that must not fail open.
 */
export const isImported = (block: { uid?: string; origin?: BlockOrigin }): boolean =>
	!!block.origin || !!block.uid?.startsWith(EXTERNAL_UID_PREFIX);

export type SourceLabel = {
	/** The visible, truncatable text — the source names, joined. */
	text: string;
	/** The full explanation, for `title`/`aria-label`. Never truncated. */
	title: string;
	/** The same real event arrived from more than one connected calendar. */
	multi: boolean;
};

/** "Work", "Work and Personal", "Work, Personal and Family". */
function joinProse(names: readonly string[]): string {
	if (names.length <= 1) return names[0] ?? '';
	return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * The label for a block that came from a connected calendar, or `null` when the
 * block is Pendi's own (nothing to say, so nothing is drawn — DESIGN.md's
 * remove-empty-chrome rule).
 *
 * Names are de-duplicated case-insensitively: someone with a "Work" calendar on
 * two accounts should read "Work", not "Work · Work". `multi` still reports the
 * reconciliation honestly, because it counts SOURCES and not names.
 */
export function sourceLabel(origin: BlockOrigin | undefined): SourceLabel | null {
	const names: string[] = [];
	const seen = new Set<string>();
	for (const s of origin?.sources ?? []) {
		const name = s.name.trim();
		if (!name) continue;
		const key = name.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		names.push(name);
	}
	if (!names.length) return null;
	const multi = (origin?.sources.length ?? 0) > 1;
	const text = names.join(SOURCE_SEPARATOR);
	return {
		text,
		title: multi
			? `The same event on ${joinProse(names)} — kept as one.`
			: `From your ${names[0]} calendar`,
		multi
	};
}

export type ConflictMark = {
	/** The `PlanConflict.id` a resolution surface should be opened with. */
	id: string;
	/** How many double-bookings this block is caught in. */
	count: number;
	/** The other blocks' titles, for the marker's explanation. */
	otherTitles: string[];
};

/**
 * Which blocks sit in a `double_booked` clash, keyed by uid.
 *
 * Only `double_booked`: a `suspected_duplicate` is Pendi asking whether two
 * imported rows are the same real meeting, which is a question about the FEED,
 * not about the day's shape — it belongs on the calendar-connection surface, not
 * stamped onto a block in the timeline.
 *
 * A block in several clashes gets ONE mark. At the 32px floor a timeline block
 * can spare exactly one slot in its header row, so the mark points at the
 * earliest-starting clash and reports the rest in `count`; the resolution
 * surface is where a person works through them.
 *
 * Blocks with an empty uid are skipped. `PlanBlock.uid` defaults to `""`, so
 * keying on it unguarded would collapse every unsaved block onto one entry and
 * flag blocks that are in no clash at all.
 */
export function markDoubleBooked(
	blocks: readonly { uid: string; title: string }[],
	conflicts: readonly PlanConflict[] | undefined
): Map<string, ConflictMark> {
	const marks = new Map<string, ConflictMark>();
	if (!conflicts?.length) return marks;

	const titles = new Map<string, string>();
	for (const b of blocks) if (b.uid) titles.set(b.uid, b.title);

	// Earliest clash first, id as the tiebreak, so which conflict a mark points
	// at never depends on the order the placer happened to emit them in.
	const ordered = conflicts
		.filter((c) => c.kind === 'double_booked')
		.slice()
		.sort((a, b) => a.overlapStartMin - b.overlapStartMin || a.id.localeCompare(b.id));

	for (const c of ordered) {
		for (const uid of c.blockUids) {
			// A clash naming a block this day does not draw is not this day's
			// business — and would otherwise mark nothing while inflating a count.
			if (!uid || !titles.has(uid)) continue;
			const existing = marks.get(uid);
			if (existing) {
				existing.count += 1;
				continue;
			}
			marks.set(uid, {
				id: c.id,
				count: 1,
				otherTitles: c.blockUids
					.filter((u) => u !== uid && !!u)
					.map((u) => titles.get(u))
					.filter((t): t is string => !!t)
			});
		}
	}
	return marks;
}

/** The clash marker's sentence, warm and factual — never an alarm. */
export function conflictMarkLabel(mark: ConflictMark, canResolve: boolean): string {
	const who = mark.otherTitles.length
		? `Also booked: ${joinProse(mark.otherTitles)}.`
		: 'Something else is booked on these minutes.';
	const more =
		mark.count > 1 ? ` ${mark.count} overlaps here.` : ' Both are yours to keep or move.';
	return canResolve ? `${who}${more} Tap to sort it out.` : `${who}${more}`;
}
