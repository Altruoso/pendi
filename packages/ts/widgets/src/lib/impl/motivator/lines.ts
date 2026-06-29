/**
 * The Motivator widget's content sources.
 *
 * {@link WARM_LINES} is Pendi's OWN warm vocabulary — the always-available
 * backbone (the quote API is an optional augmentation that degrades silently to
 * these). Tone per DESIGN.md: welcoming, encouraging, calm; never pressure, guilt,
 * or manufactured urgency. No em dashes in UI copy.
 */
export const WARM_LINES: readonly string[] = [
	'Take what helps and leave the rest.',
	'A gentle start still counts as a start.',
	'You do not have to do it all today.',
	'Small steps are still steps forward.',
	'Rest is part of a day worth living.',
	'Be as kind to yourself as you would a good friend.',
	'Progress likes patience more than pressure.',
	'One thing at a time is plenty.',
	'Your pace is the right pace.',
	'Room to breathe is room to think.',
	'Good enough today leaves something for tomorrow.',
	'Notice one thing that went well.',
	'The day is yours to shape, not to win.',
	'Show up softly, and the rest tends to follow.'
];

export interface Quote {
	text: string;
	author?: string;
}

/**
 * Pull one quote from a free, key-less, CORS-open public API. Returns null on any
 * failure (offline, blocked, rate-limited, timeout) so the widget falls back to the
 * warm lines — the quote is an enhancement layered on top, never a dependency.
 */
export async function fetchQuote(): Promise<Quote | null> {
	try {
		const res = await fetch('https://dummyjson.com/quotes/random', {
			signal: AbortSignal.timeout(6000)
		});
		if (!res.ok) return null;
		const d = (await res.json()) as { quote?: string; author?: string };
		const text = d.quote?.trim();
		return text ? { text, author: d.author?.trim() || undefined } : null;
	} catch {
		return null;
	}
}
