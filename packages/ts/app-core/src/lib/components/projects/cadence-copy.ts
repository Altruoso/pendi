// How a project's recurring work reads on screen.
//
// The model calls this a "cadence"; a person never should. The word is internal
// vocabulary, and so is "recurrence" — what a reader wants is the sentence.
import { formatDuration, type ProjectCadenceRecurrence } from '@pendi/types';

export const DAY_LABEL: Record<string, string> = {
	MO: 'Mon',
	TU: 'Tue',
	WE: 'Wed',
	TH: 'Thu',
	FR: 'Fri',
	SA: 'Sat',
	SU: 'Sun'
};

/**
 * The stretch a volume spreads across, phrased to follow "every".
 *
 * Articles are exactly what must NOT come back here: the caller says "every",
 * so "a fortnight" produced "every a fortnight" on the default value of the
 * recommended arm — the single line most readers of this feature will ever see.
 */
function stretch(days: number): string {
	if (days === 1) return 'day';
	if (days === 7) return 'week';
	if (days === 14) return 'fortnight';
	if (days % 7 === 0) return `${days / 7} weeks`;
	return `${days} days`;
}

/** One plain line for a piece of recurring work. */
export function describeRecurrence(r: ProjectCadenceRecurrence): string {
	if (r.kind === 'volume') {
		// "whenever it suits", not PROJECTS.md's internal "days open".
		return `${formatDuration(r.minutesPerPeriod)} every ${stretch(r.periodDays)}, whenever it suits`;
	}
	if (r.kind === 'weekdays') {
		const days = r.days.map((d) => DAY_LABEL[d] ?? d).join(', ');
		return `${formatDuration(r.minutesPerOccurrence)} on ${days}`;
	}
	const every = r.everyNDays === 1 ? 'day' : `${r.everyNDays} days`;
	return `${formatDuration(r.minutesPerOccurrence)} every ${every}`;
}
