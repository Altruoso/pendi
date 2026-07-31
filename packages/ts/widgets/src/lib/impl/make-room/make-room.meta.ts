/**
 * What the Make-room tile shows of a row BESIDE its title.
 *
 * A row's title is the thing ("Send the studio invoice"); the engine's `reason`
 * is the thing plus a gloss on it ("Your own time is thin today — carve a little
 * back?"). DESIGN.md rule 3 keeps the datum and cuts the gloss, and the one
 * datum a title leaves out is WHEN the thing is due. This module is that single
 * decision, lifted out of the component so it can be pinned against the engine's
 * REAL strings — see `make-room.meta.test.ts`, which builds every row family
 * through `composeFulfillment` rather than trusting a copy of its prose.
 *
 * THE RULE IT ENFORCES: the datum is read off the row's SIGNAL and its source
 * record, never off the SHAPE of its prose. A prefix test ("does the reason
 * start with the title?") looks like it identifies a due phrase and does not:
 * a rhythm's reason is `"<label> — last done 9 days ago. Fancy a session
 * today?"`, which starts with the title too, so a prefix test re-admits the
 * whole explanatory sentence — mid-sentence, behind an orphan em dash, with its
 * question mark shaved off. That is precisely the copy the tile exists to cut.
 */
import type { FulfillmentRow } from '@pendi/engine';

/** The engine's id for a project reach row (`reach-project-<projectId>`). */
const PROJECT_ROW_PREFIX = 'reach-project-';

/** What {@link metaOf} needs from the widget: the viewed day, and a way to look
 *  a project's target date up from its id (the widget already holds the list —
 *  it is what it feeds `composeFulfillment`). */
export interface MetaContext {
	/** The viewed day, `YYYY-MM-DD`. */
	date: string;
	/** A project's `targetDate` by project id, or undefined when unknown. */
	projectTarget: (projectId: string) => string | undefined;
}

/**
 * Days from `from` to `day`, both `YYYY-MM-DD` read at LOCAL midnight so a
 * same-day comparison can't be shifted by a UTC offset — the same reading the
 * engine's own deadline math takes (`dayReferenceMs` / `todoDeadlineMs`).
 */
export function daysBetween(day: string, from: string): number | null {
	const a = Date.parse(`${from}T00:00:00`);
	const b = Date.parse(`${day}T00:00:00`);
	if (Number.isNaN(a) || Number.isNaN(b)) return null;
	return Math.round((b - a) / 86_400_000);
}

/**
 * A deadline as one short, RELATIVE phrase.
 *
 * Relative at every distance ("due in 24 days", never "due Aug 12"): a tile row
 * is one truncating line, and a relative phrase needs no locale formatting to be
 * read at a glance. "Past its target" rather than "overdue" — warm, not clinical
 * (rule 9), and the vocabulary the engine already uses for a project.
 */
export function dueLabel(day: string, from: string): string {
	const days = daysBetween(day, from);
	if (days == null) return '';
	if (days < 0) return 'past its target';
	if (days === 0) return 'due today';
	if (days === 1) return 'due tomorrow';
	return `due in ${days} days`;
}

/**
 * A project reach row's datum, read off the PROJECT rather than out of its
 * sentence.
 *
 * The engine labels these rows "A session on <project>" and buries the deadline
 * mid-sentence — "<project> could use a session today, so Aug 12 feels easier."
 * — so there is no tail to slice: fact and gloss are interleaved. The row's id
 * carries the project id, and the project carries the date, so no prose is
 * touched at all.
 */
export function projectMeta(r: FulfillmentRow, ctx: MetaContext): string {
	if (!r.id.startsWith(PROJECT_ROW_PREFIX)) return '';
	const target = ctx.projectTarget(r.id.slice(PROJECT_ROW_PREFIX.length));
	return target ? dueLabel(target.slice(0, 10), ctx.date) : '';
}

/**
 * The due phrase a `todo`/`reminder` row's reason ends with.
 *
 * These two families — and ONLY these two — compose their reason as
 * `dueReason(title, deadline, date)`, i.e. `<title><due phrase>`, so once the
 * title is removed the remainder is the deadline and nothing else. The engine's
 * six branches produce: `""` (no deadline), "overdue", "due today", "due
 * tomorrow", "due in N days", "due Jul 5".
 */
function dueTail(r: FulfillmentRow): string {
	const title = r.prefill?.title;
	if (!title || !r.reason.startsWith(title)) return '';
	return (
		r.reason
			.slice(title.length)
			// A leading separator as well as whitespace/commas: a producer that ever
			// composes "<title> — <tail>" must not leave a dangling dash behind.
			.replace(/^[\s,—–-]+/, '')
			.replace(/[.?!]+$/, '')
			.replace(/^is\s+/, '')
			.trim()
	);
}

/**
 * The row's remaining datum, or `''` when it has none the tile should show.
 *
 * GATED ON THE ROW'S OWN DISCRIMINANT. `todo`/`reminder` slice their documented
 * tail; `project` reads its date off the project; every other family — rhythm,
 * you-time, social, and every `keep` row — carries a GLOSS and nothing else, so
 * `''` is the correct, deliberate answer for them.
 */
export function metaOf(r: FulfillmentRow, ctx: MetaContext): string {
	if (r.kind !== 'reach') return '';
	if (r.signal === 'project') return projectMeta(r, ctx);
	if (r.signal !== 'todo' && r.signal !== 'reminder') return '';
	return dueTail(r);
}
