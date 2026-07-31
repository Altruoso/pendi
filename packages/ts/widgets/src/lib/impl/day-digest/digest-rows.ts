// The "This day" TILE's ranked stream — one list, not five sections.
//
// The digest draws on five sources (reminders, to-do deadlines, project
// sessions, episode releases, reader items) and a phone tile is 124–179 px
// square. Five labelled sections cost five header rows plus five gaps before a
// single fact is drawn, which is how the tile ended up rendering half of each
// one behind a scrollbar. So the tile RANKS every item by decision value into
// one stream and shows the top N that fit whole (DESIGN.md rule 2); the kind
// travels WITH the row (a leading icon + a screen-reader name), so nothing is
// lost by dropping the labels — they were chrome, not information.
//
// The sectioned rendering still exists where there is room for it: `DayContext`,
// which the journal page's rail renders at `cap={6}` with the whole feed. That
// page is this widget's "one tap away" (DESIGN.md rule 4) — the tile opens it.
//
// Pure + framework-neutral, like `digest-data.ts`: it maps already-filtered day
// data to rows. The icon for a `kind` is the widget's business, not this file's.
import type { PlanBlock } from '@pendi/types';
import type { DayContextData } from './digest-data.js';
import type { RoughReader } from '../../rough.js';
import { clockOf } from './digest-util.js';

/** What a row IS. Carried on the row because the tile has no section labels —
 *  the icon and its screen-reader name say it instead. */
export type DigestKind = 'reminder' | 'todo' | 'project' | 'release' | 'read';

/** One line of the tile's stream. Every row is exactly one line at every size,
 *  so `rowsIn` can budget them without knowing what they say. */
export interface DigestRow {
	key: string;
	kind: DigestKind;
	/** The thing itself. Truncated, never wrapped. */
	text: string;
	/**
	 * WHEN (or where) it lands — the right-hand column at `card`/`rich`, and
	 * nothing else. The column has ONE meaning on purpose: it used to carry a
	 * publisher name at the same weight and in the same `tabular-nums` as a
	 * clock, so "Increment" landed where a time should be and the whole column
	 * stopped reading as a time. A row's other context goes to {@link sub}.
	 */
	meta?: string;
	/**
	 * A second line of context UNDER the title, rendered only where a row's slot
	 * has a spare line to give it (see the plan ladder in the widget). Today that
	 * is a reader item's publication — real information that has no business in
	 * the when-column, and the first thing a tall box should spend its slack on.
	 */
	sub?: string;
	/** The compact form of {@link meta} for a `strip`, where the title needs the
	 *  width back: a window's home ("midday") instead of the whole phrase, and one
	 *  clock instead of a range. */
	metaShort?: string;
	/** The meta is a WINDOW, not a clock — a leisure-register session claims a
	 *  part of the day rather than a slot (docs/WELLBEING_EVIDENCE.md §4.2), and
	 *  a screen reader is told so with {@link ROUGH_HINT}. */
	rough?: boolean;
}

/** Everything the stream is built from. */
export interface DigestSources {
	/** The day's filtered context (reminders, due to-dos, releases, reads). */
	data: DayContextData;
	/** The day's project sessions — plan blocks, already filtered to this day. */
	projects: PlanBlock[];
	hour12: boolean;
	/** Register-aware phrasing for the project blocks, read over the whole day so
	 *  a window is clamped exactly as the timeline clamps it. */
	say: RoughReader;
}

/** Wall-clock straight off a plan block's local ISO string. Deliberately NOT
 *  `clockOf`: a plan block's `start`/`end` are the day's own wall clock, and
 *  round-tripping them through `Date` re-zones a string the engine wrote in
 *  local time. Reminders and releases are real instants, so those DO use
 *  `clockOf`, exactly as `DayContext` does. */
const blockClock = (iso: string, hour12: boolean): string => {
	const m = /T(\d{2}):(\d{2})/.exec(iso);
	if (!m) return '';
	const h = Number(m[1]);
	return hour12 ? `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? 'am' : 'pm'}` : `${m[1]}:${m[2]}`;
};

/** Sort ascending by an ISO-ish string field (lexical order is chronological). */
const byIso =
	<T>(of: (x: T) => string | undefined) =>
	(a: T, b: T): number =>
		(of(a) ?? '').localeCompare(of(b) ?? '');

/**
 * The day's items, most decision-relevant first.
 *
 * THE RANKING, and why it is this one: what you OWE the day comes before what
 * the day OFFERS it. Reminders and to-do deadlines bite if missed, so they lead;
 * a project session is owed time with a block of its own, so it follows; an
 * episode is a timed pleasure; a reader item is not time-bound at all and loses
 * nothing by being read tomorrow, so it goes last. Within a class, earliest
 * first (reads keep `filterDayContext`'s newest-first order — there is no
 * deadline to sort them towards).
 */
export function digestRows(src: DigestSources): DigestRow[] {
	const { data, projects, hour12, say } = src;
	const rows: DigestRow[] = [];

	for (const r of [...data.reminders].sort(byIso((x) => x.dueAt))) {
		const clock = clockOf(r.dueAt, hour12);
		rows.push({
			key: `reminder-${r.id}`,
			kind: 'reminder',
			text: r.message,
			meta: clock,
			metaShort: clock
		});
	}

	// A deadline is a date, not an instant — there is no clock to show, so the
	// meta says what the date means.
	for (const t of data.dueTodos)
		rows.push({ key: `todo-${t.id}`, kind: 'todo', text: t.title, meta: 'due', metaShort: 'due' });

	for (const b of [...projects].sort(byIso((x) => x.start))) {
		const rough = say.isRough(b);
		rows.push({
			key: `project-${b.uid}`,
			kind: 'project',
			text: b.title,
			meta: rough ? say.label(b) : `${blockClock(b.start, hour12)}–${blockClock(b.end, hour12)}`,
			metaShort: rough ? say.where(b) : blockClock(b.start, hour12),
			rough
		});
	}

	for (const rel of [...data.releases].sort(byIso((x) => x.releaseAt))) {
		const clock = clockOf(rel.releaseAt, hour12);
		rows.push({
			key: `release-${rel.provider}-${rel.externalId}-${rel.label}`,
			kind: 'release',
			// The label IS part of the name here ("Frieren · Ep 12"); a separate
			// column for two characters would cost more width than it carries.
			text: `${rel.title} · ${rel.label}`,
			meta: clock,
			metaShort: clock
		});
	}

	for (const f of data.feedItems)
		rows.push({
			key: `read-${f.feedId}-${f.guid}`,
			kind: 'read',
			text: f.title,
			// The publication is context, NOT a when — so it is a second line under
			// the title where there is room for one, never a cell in the clock
			// column. A reader item has no time to show, and the Rss icon already
			// says what the row is.
			sub: f.feedTitle
		});

	return rows;
}

/** The plural pair a kind is counted in on the smallest tile. Reminders and
 *  to-do deadlines share one ("4 due"), because on a 124 px square the
 *  difference between the two is not what the number is for. */
const LEAD_NOUN: Record<DigestKind, readonly [one: string, many: string]> = {
	reminder: ['due', 'due'],
	todo: ['due', 'due'],
	project: ['session', 'sessions'],
	release: ['episode', 'episodes'],
	read: ['read', 'reads']
};

/** The single headline fact a `micro` tile shows: how many of the TOP-ranked
 *  kind land today. A mixed total ("8") is a number about nothing — this one
 *  always has a noun under it, and the rest is one tap away. */
export interface DigestLead {
	count: number;
	/** Already pluralised — "due", "3 episodes". */
	noun: string;
}

export function digestLead(rows: DigestRow[]): DigestLead | null {
	if (!rows.length) return null;
	const pair = LEAD_NOUN[rows[0].kind];
	const count = rows.filter((r) => LEAD_NOUN[r.kind][1] === pair[1]).length;
	return { count, noun: count === 1 ? pair[0] : pair[1] };
}
