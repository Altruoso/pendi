// Pure, dependency-light day-grid + bucketing math for the heatmap/tracker widget.
// Everything keys off LOCAL calendar days as `YYYY-MM-DD` strings (never UTC — the
// user's "today" is their local day; see the day-plan refDate rule). No Date-object
// leakage across the API: strings in, strings/numbers out, so this is trivially
// testable and immune to timezone drift.

export type ISODate = string; // 'YYYY-MM-DD'

const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);

/** Today as a LOCAL `YYYY-MM-DD` (not toISOString, which is UTC and rolls a day). */
export function todayISO(now: Date = new Date()): ISODate {
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Parse `YYYY-MM-DD` into a LOCAL midnight Date (no UTC parsing surprises). */
export function parseISO(iso: ISODate): Date {
	const [y, m, d] = iso.split('-').map(Number);
	return new Date(y, m - 1, d);
}

export function toISO(d: Date): ISODate {
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Shift an ISO day by n days (can be negative), staying on local calendar days. */
export function addDays(iso: ISODate, n: number): ISODate {
	const d = parseISO(iso);
	d.setDate(d.getDate() + n);
	return toISO(d);
}

/** Whole-day difference a - b (positive when a is later). */
export function diffDays(a: ISODate, b: ISODate): number {
	return Math.round((parseISO(a).getTime() - parseISO(b).getTime()) / 86_400_000);
}

/** Day of week 0..6 with a configurable week start (0 = Sunday, 1 = Monday). */
export function weekday(iso: ISODate, weekStart = 0): number {
	return (parseISO(iso).getDay() - weekStart + 7) % 7;
}

/** A flat list of the `count` days ENDING at `end` (inclusive), oldest first. */
export function dayWindow(end: ISODate, count: number): ISODate[] {
	const out: ISODate[] = [];
	for (let i = count - 1; i >= 0; i--) out.push(addDays(end, -i));
	return out;
}

/** GitHub-style grid: columns are weeks (aligned to weekStart), rows are the 7
 *  weekdays. Covers at least `weeks` weeks ending in the week containing `end`.
 *  Cells before the range or after `end` are `null` so the caller can blank them. */
export function weekColumns(end: ISODate, weeks: number, weekStart = 0): (ISODate | null)[][] {
	// Snap `end` up to the last day of its week so the final column is whole.
	const endCol = addDays(end, 6 - weekday(end, weekStart));
	const start = addDays(endCol, -(weeks * 7 - 1)); // first cell (a week-start day)
	const cols: (ISODate | null)[][] = [];
	for (let c = 0; c < weeks; c++) {
		const col: (ISODate | null)[] = [];
		for (let r = 0; r < 7; r++) {
			const iso = addDays(start, c * 7 + r);
			col.push(iso > end ? null : iso);
		}
		cols.push(col);
	}
	return cols;
}

/** A month laid out as weeks × 7 (leading/trailing days from other months are
 *  `null`), for a calendar-style month heatmap. `month` is 1..12. */
export function monthGrid(year: number, month: number, weekStart = 0): (ISODate | null)[][] {
	const first = `${year}-${pad(month)}-01`;
	const daysInMonth = new Date(year, month, 0).getDate();
	const lead = weekday(first, weekStart);
	const cells: (ISODate | null)[] = [];
	for (let i = 0; i < lead; i++) cells.push(null);
	for (let d = 1; d <= daysInMonth; d++) cells.push(`${year}-${pad(month)}-${pad(d)}`);
	while (cells.length % 7 !== 0) cells.push(null);
	const rows: (ISODate | null)[][] = [];
	for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
	return rows;
}

/** Month/weekday short labels for axes (locale-agnostic, tiny). */
export const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const MONTH_LABELS = [
	'Jan',
	'Feb',
	'Mar',
	'Apr',
	'May',
	'Jun',
	'Jul',
	'Aug',
	'Sep',
	'Oct',
	'Nov',
	'Dec'
];

/** "MMM D" for a local ISO day — the shared tooltip/label date format. */
export function fmtShort(iso: ISODate): string {
	const d = parseISO(iso);
	return `${MONTH_LABELS[d.getMonth()]} ${d.getDate()}`;
}

// ── Distribution tiers: outlier-aware cell styling ──────────────────────────
// Color the heatmap RELATIVE to the day's own distribution, not an absolute
// ceiling — so uniform data doesn't all peg to full. A day is judged by how far
// it sits from the mean of the active days (in std-devs): unusually low → an
// outline only, unusually high → marked, the typical middle → colored.
export interface Stats {
	mean: number;
	std: number;
	n: number;
}

/** Mean + population std of the POSITIVE values (empty days are their own tier). */
export function stats(values: number[]): Stats {
	const nz = values.filter((v) => v > 0);
	const n = nz.length;
	if (!n) return { mean: 0, std: 0, n: 0 };
	const mean = nz.reduce((a, b) => a + b, 0) / n;
	const variance = nz.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
	return { mean, std: Math.sqrt(variance), n };
}

export type CellTier = 'empty' | 'low' | 'mid' | 'high';

/** Classify a day against the distribution: nothing logged → `empty`; more than
 *  `z` std-devs below the mean → `low` outlier (outline only); more than `z` above
 *  → `high` outlier (marked); otherwise around the mean → `mid` (colored). With too
 *  few active days or no spread, every logged day is treated as `mid`. */
export function classify(value: number, s: Stats, z = 1): CellTier {
	if (!(value > 0)) return 'empty';
	if (s.n < 3 || s.std === 0) return 'mid';
	const dev = (value - s.mean) / s.std;
	if (dev < -z) return 'low';
	if (dev > z) return 'high';
	return 'mid';
}

/** Where a value sits within the `mid` band, 0 (≈ mean − zσ) .. 1 (≈ mean + zσ),
 *  so the colored cells still ramp gently and hint at magnitude. */
export function midWeight(value: number, s: Stats, z = 1): number {
	if (s.std === 0) return 0.5;
	const dev = (value - s.mean) / s.std;
	return Math.min(1, Math.max(0, (dev + z) / (2 * z)));
}

/** Classify a day against an explicit DAILY TARGET (the tracker's goal): nothing
 *  logged → `empty`; reached or beat the target → `high` (marked "met"); short of
 *  it → `mid` (its fill then ramps by how close, value ÷ target). This is what makes
 *  the goal actually drive the shading — set target 60 on a 75-a-day habit and every
 *  day reads as met; raise it to 80 and the same days drop just under full. Distinct
 *  from `classify`, which shades relative to your own spread when there is no goal. */
export function classifyTarget(value: number, target: number): CellTier {
	if (!(value > 0)) return 'empty';
	return value >= target ? 'high' : 'mid';
}

// ── Streaks & gaps: the "what I haven't done" signal ────────────────────────
export interface Momentum {
	/** Consecutive days with a positive log ending at `end` (0 if today is empty). */
	currentStreak: number;
	/** Days since the most recent positive log (0 if today has one; null if never). */
	daysSinceLast: number | null;
	/** Longest positive-day run anywhere in the provided counts. */
	longestStreak: number;
	/** Total across the visible window. */
	windowTotal: number;
}

export function momentum(
	counts: Record<ISODate, number>,
	end: ISODate,
	windowDays = 365
): Momentum {
	const has = (iso: ISODate) => (counts[iso] ?? 0) > 0;

	let currentStreak = 0;
	for (let i = 0; ; i++) {
		const iso = addDays(end, -i);
		if (has(iso)) currentStreak++;
		else break;
	}

	let daysSinceLast: number | null = null;
	for (let i = 0; i <= windowDays; i++) {
		if (has(addDays(end, -i))) {
			daysSinceLast = i;
			break;
		}
	}

	// Longest run over the observed keys.
	const days = Object.keys(counts)
		.filter((iso) => (counts[iso] ?? 0) > 0)
		.sort();
	let longestStreak = 0;
	let run = 0;
	let prev: ISODate | null = null;
	for (const iso of days) {
		run = prev && diffDays(iso, prev) === 1 ? run + 1 : 1;
		longestStreak = Math.max(longestStreak, run);
		prev = iso;
	}

	let windowTotal = 0;
	for (const iso of dayWindow(end, windowDays)) windowTotal += counts[iso] ?? 0;

	return { currentStreak, daysSinceLast, longestStreak, windowTotal };
}

// ── Grid geometry: fitting 7 weekdays × N weeks into a MEASURED box ─────────
// The heatmap used to size cells off the height alone and cap them at 16px, so a
// 616 × 300 iPad-mini strip painted a 252 × 124 grid in the middle of it (39%
// fill — the underfill probe caught exactly that), while a 124px-wide rail did
// the opposite and trimmed a quarter down to five weeks. Both are the same
// missing decision: WHICH WAY ROUND the grid should run in this box.
//
// So the fit is computed once, as data, for both orientations, and the better
// one wins. Pure arithmetic on purpose — the widget needs the answer BEFORE it
// lays out (to decide whether a chart region is worth reserving at all) and the
// grid needs it to render, and neither can afford to measure the other first.

/** Gap between day cells, px. Small enough that cells read as one field. */
export const GRID_GAP_PX = 2;

/**
 * The smallest day cell that still reads as a day rather than as noise — and the
 * size at which {@link cellVisual}'s "met the target" dot stops being drawable
 * (`heatmap-grid` has always used 7 for that). Below this we show FEWER weeks
 * rather than smaller cells: "a full year at sub-pixel size" is not history, it
 * is texture.
 */
export const GRID_MIN_CELL_PX = 7;

/**
 * The largest day cell. Past roughly this a cell stops reading as a heatmap
 * square and starts reading as a calendar tile, and the tallest box the board
 * can hand out (a 2×3 tower on a 744 board is 616 × 932) is already filled on
 * its long axis at this size.
 */
export const GRID_MAX_CELL_PX = 48;

/** Height of the month-label ROW when weeks run across (a 9px line box + air). */
export const GRID_LABEL_H_PX = 14;
/** Width of the month-label GUTTER when weeks run down. Wider than the row is
 *  tall because "Sep" is three glyphs across rather than one line down. */
export const GRID_LABEL_W_PX = 24;

/**
 * Fewest weeks worth drawing (or the whole window, when it is shorter than this
 * — a `month` span really is five weeks).
 *
 * Eight, i.e. two months, and it is deliberately not "as many as fit": below
 * that the grid is a stamp in the corner of its region telling you less than the
 * headline number already did, so the room goes to the value instead (rule 2).
 * It is what keeps a 360-phone 1×1 from carrying a six-week thumbnail while the
 * 390 one carries the whole quarter.
 */
export const GRID_MIN_WEEKS = 8;

/** The px `n` cells of side `cell` occupy, gaps included. */
export const gridSpanPx = (n: number, cell: number): number =>
	n <= 0 ? 0 : n * cell + (n - 1) * GRID_GAP_PX;

/** How the grid is laid out in a particular box. `null` = it does not fit
 *  legibly and the caller should not reserve room for one. */
export interface GridFit {
	/** Weeks run DOWN the box (7 weekday COLUMNS) instead of across it. */
	vertical: boolean;
	/** Side of one day cell, px. */
	cell: number;
	/** How many weeks are drawn — the most recent ones. */
	weeks: number;
	/** The grid's own painted size, labels included. */
	w: number;
	h: number;
}

/** The largest cell at which `n` of them (plus gaps) fit inside `px`. */
const cellFor = (px: number, n: number): number => Math.floor((px - GRID_GAP_PX * (n - 1)) / n);

/**
 * Fit one orientation. `minor` is the axis carrying the seven weekdays, `major`
 * the one carrying the weeks.
 *
 * The cell is the largest that shows the WHOLE window on both axes, but never
 * below {@link GRID_MIN_CELL_PX} — when the window will not fit at that floor we
 * keep the cells legible and trim to the most recent weeks that do.
 */
function fitAxis(
	minorPx: number,
	majorPx: number,
	weeks: number,
	labelPx: number
): { cell: number; weeks: number } | null {
	const minor = minorPx - labelPx;
	if (!(minor > 0) || !(majorPx > 0)) return null;
	const raw = Math.min(cellFor(minor, 7), cellFor(majorPx, weeks));
	const cell = Math.min(GRID_MAX_CELL_PX, Math.max(GRID_MIN_CELL_PX, raw));
	// Seven weekdays are indivisible: a grid missing rows is not a heatmap.
	if (gridSpanPx(7, cell) > minor) return null;
	const shown = Math.min(weeks, Math.floor((majorPx + GRID_GAP_PX) / (cell + GRID_GAP_PX)));
	return shown >= Math.min(weeks, GRID_MIN_WEEKS) ? { cell, weeks: shown } : null;
}

/**
 * How to draw `weeks` weeks of days inside a `w` × `h` box, or `null` when no
 * orientation fits legibly (the caller then spends the room on something else).
 *
 * The winner shows the MOST of the window; ties go to the bigger cell, which for
 * an equal week count is the same as filling more of the box. That single rule
 * is what turns a 124 × 264 rail from "five weeks across" into "the whole
 * quarter down", and leaves the familiar GitHub row on the wide boxes where it
 * belongs.
 */
export function gridFit(w: number, h: number, weeks: number, labels = false): GridFit | null {
	if (!(w > 0) || !(h > 0) || !(weeks > 0)) return null;
	// The label track always sits on the MINOR axis (a row above the weekdays, or
	// a gutter beside them), so each orientation reserves its own measurement.
	const labelH = labels ? GRID_LABEL_H_PX : 0;
	const labelW = labels ? GRID_LABEL_W_PX : 0;
	// Horizontal: weekdays down the height, weeks across the width (the classic).
	const across = fitAxis(h, w, weeks, labelH);
	// Vertical: weekdays across the width, weeks down the height.
	const down = fitAxis(w, h, weeks, labelW);
	const better =
		!across || !down
			? across
				? { fit: across, vertical: false }
				: down
					? { fit: down, vertical: true }
					: null
			: down.weeks > across.weeks || (down.weeks === across.weeks && down.cell > across.cell)
				? { fit: down, vertical: true }
				: { fit: across, vertical: false };
	if (!better) return null;
	const { cell, weeks: shown } = better.fit;
	const minor = gridSpanPx(7, cell) + (better.vertical ? labelW : labelH);
	const major = gridSpanPx(shown, cell);
	return {
		vertical: better.vertical,
		cell,
		weeks: shown,
		w: better.vertical ? minor : major,
		h: better.vertical ? major : minor
	};
}

// ── Aggregation for histogram / line on wide layouts ────────────────────────
export type Bucket = 'day' | 'week' | 'month';

export interface SeriesPoint {
	key: ISODate; // representative day (bucket start)
	label: string; // short axis label
	value: number;
}

/** Roll the daily counts up into day / week / month buckets across the window
 *  ending at `end`. Used by the histogram and line representations. */
export function series(
	counts: Record<ISODate, number>,
	end: ISODate,
	windowDays: number,
	bucket: Bucket,
	weekStart = 0
): SeriesPoint[] {
	const days = dayWindow(end, windowDays);
	if (bucket === 'day') {
		return days.map((iso) => ({
			key: iso,
			label: `${parseISO(iso).getDate()}`,
			value: counts[iso] ?? 0
		}));
	}
	const map = new Map<ISODate, number>();
	for (const iso of days) {
		let k: ISODate;
		if (bucket === 'week') k = addDays(iso, -weekday(iso, weekStart));
		else k = `${iso.slice(0, 7)}-01`;
		map.set(k, (map.get(k) ?? 0) + (counts[iso] ?? 0));
	}
	return [...map.entries()]
		.sort(([a], [b]) => (a < b ? -1 : 1))
		.map(([key, value]) => ({
			key,
			label:
				bucket === 'month'
					? MONTH_LABELS[parseISO(key).getMonth()]
					: `${parseISO(key).getMonth() + 1}/${parseISO(key).getDate()}`,
			value
		}));
}
