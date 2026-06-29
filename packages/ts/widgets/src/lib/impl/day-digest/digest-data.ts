// The "This day" digest's filtering, shared by the widget tile AND the app's
// journal compose page so both surfaces show identical context. Pure + framework
// neutral: takes the raw day sources + the viewed date, returns the filtered view.
import type { FeedItem, MediaRelease, Reminder, Todo } from '@pendi/types';
import { localDay, addDays } from './digest-util.js';

/** The day's context, filtered to a single viewed date. */
export interface DayContextData {
	/** Reminders due that day (not dismissed). */
	reminders: Reminder[];
	/** Open to-dos whose deadline is that day. */
	dueTodos: Todo[];
	/** Episode releases that day. */
	releases: MediaRelease[];
	/** Reader items from a 2-day window {day, prior day}, newest first. */
	feedItems: FeedItem[];
}

/** Raw, unfiltered day sources (as fetched). */
export interface DayContextRaw {
	reminders?: Reminder[];
	todos?: Todo[];
	releases?: MediaRelease[];
	feedItems?: FeedItem[];
}

/** Filter the raw sources to one viewed date. RSS gets a 2-day window ({day, prior
 *  day}) because feeds publish sporadically and an item's local day can shift across
 *  timezones — an exact-day match is almost always empty (this matches the
 *  "previous day / today's" reads intent). Reminders + releases are exact-day. */
export function filterDayContext(date: string, raw: DayContextRaw): DayContextData {
	const prevDay = addDays(date, -1);
	return {
		reminders: (raw.reminders ?? []).filter(
			(r) => r.status !== 'dismissed' && localDay(r.dueAt) === date
		),
		dueTodos: (raw.todos ?? []).filter((t) => t.deadline === date && t.status === 'open'),
		releases: (raw.releases ?? []).filter((r) => localDay(r.releaseAt) === date),
		feedItems: (raw.feedItems ?? [])
			.filter((f) => {
				if (!f.publishedAt) return false;
				const d = localDay(f.publishedAt);
				return d === date || d === prevDay;
			})
			.sort((a, b) => (a.publishedAt! < b.publishedAt! ? 1 : -1))
	};
}

/** The release-fetch window for a viewed date (±1 day catches TZ edges). */
export function releaseWindow(date: string): { from: string; to: string } {
	return { from: `${addDays(date, -1)}T00:00:00`, to: `${addDays(date, 1)}T23:59:59` };
}

/** Whether a filtered day has anything to show. */
export function hasDayContext(d: DayContextData): boolean {
	return (
		d.reminders.length + d.dueTodos.length > 0 || d.releases.length > 0 || d.feedItems.length > 0
	);
}
