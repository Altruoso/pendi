// What a tree widget counts each day. The tree is a generic per-day tally: water
// the tree → +1 of whatever you're tracking (cups of water, times you stood up,
// walks, …). Both the description (label/unit/symbol/colours/goal) and the daily
// counts live on the placement config, so each tree is self-contained and persists
// across days — exactly like tree growth (`waters`). No server metric, no AI.

export interface TrackerConfig {
	/** What's being tracked, e.g. "Water you drank" or "Times I stood up". */
	label: string;
	/** Plural unit shown next to the count, e.g. "cups" / "times". */
	unit: string;
	/** Daily goal (a count). */
	goal: number;
	/** A short symbol (emoji) for the chip + header. */
	symbol: string;
	/** Accent colour for the chip/symbol (hex). */
	color: string;
	/** Colour of the area/line graph (hex). */
	graphColor: string;
}

export const DEFAULT_TRACKER: TrackerConfig = {
	label: 'Water you drank',
	unit: 'cups',
	goal: 8,
	symbol: '💧',
	color: '#2f76c4',
	graphColor: '#2f76c4'
};

/** Materialise a (possibly partial / absent) stored tracker against the defaults. */
export function resolveTracker(t: Partial<TrackerConfig> | undefined): TrackerConfig {
	const r = { ...DEFAULT_TRACKER, ...(t ?? {}) };
	r.goal = Math.max(1, Math.round(r.goal || DEFAULT_TRACKER.goal));
	return r;
}

/** A few starter symbols + colours for the config form (any emoji / hex is valid). */
export const TRACKER_SYMBOLS = [
	'💧',
	'🧍',
	'🚶',
	'🧘',
	'☕',
	'💊',
	'🍎',
	'🛌',
	'✅',
	'📵',
	'🌬️',
	'📖'
];
export const TRACKER_COLORS = [
	'#2f76c4',
	'#3aa06b',
	'#d97706',
	'#db5a5a',
	'#7c5cd0',
	'#0d9488',
	'#b45309',
	'#475569'
];

/** Keep a tally map bounded (most recent days) so the config blob can't grow forever. */
export function pruneTally(tally: Record<string, number>, keepDays = 120): Record<string, number> {
	const dates = Object.keys(tally).sort().slice(-keepDays);
	const out: Record<string, number> = {};
	for (const d of dates) out[d] = tally[d];
	return out;
}
