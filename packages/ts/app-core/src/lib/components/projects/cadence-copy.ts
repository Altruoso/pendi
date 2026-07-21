// How a project's recurring work reads on screen.
//
// The model calls this a "cadence"; a person never should. The word is internal
// vocabulary, and so is "recurrence" — what a reader wants is the sentence.
import { formatDuration, type ProjectCadenceRecurrence } from '@pendi/types';

const DAY_LABEL: Record<string, string> = {
	MO: 'Mon',
	TU: 'Tue',
	WE: 'Wed',
	TH: 'Thu',
	FR: 'Fri',
	SA: 'Sat',
	SU: 'Sun'
};

/** "a week" / "a fortnight" / "3 days" — the stretch a volume spreads across. */
function stretch(days: number): string {
	if (days === 1) return 'a day';
	if (days === 7) return 'a week';
	if (days === 14) return 'a fortnight';
	if (days % 7 === 0) return `${days / 7} weeks`;
	return `${days} days`;
}

/** One plain line for a piece of recurring work. */
export function describeRecurrence(r: ProjectCadenceRecurrence): string {
	if (r.kind === 'volume') {
		return `${formatDuration(r.minutesPerPeriod)} across every ${stretch(r.periodDays)}, days open`;
	}
	if (r.kind === 'weekdays') {
		const days = r.days.map((d) => DAY_LABEL[d] ?? d).join(', ');
		return `${formatDuration(r.minutesPerOccurrence)} on ${days}`;
	}
	const every = r.everyNDays === 1 ? 'day' : `${r.everyNDays} days`;
	return `${formatDuration(r.minutesPerOccurrence)} every ${every}`;
}
