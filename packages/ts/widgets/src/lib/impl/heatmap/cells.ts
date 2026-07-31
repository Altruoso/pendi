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
// So the fit is computed once, as data, for every arrangement, and the one that
// covers the most of the box wins. Pure arithmetic on purpose — the widget needs
// the answer BEFORE it lays out (to decide whether a chart region is worth
// reserving at all) and the grid needs it to render, and neither can afford to
// measure the other first.
//
// THREE degrees of freedom, and the first version had only one. A square cell in
// a box whose aspect is not the grid's can never fill it: 98 days of SQUARE cells
// in a 616 × 616 block left a 268px band of nothing, which is rule 6's "float in
// it" — and the audit's bounding-box probe cannot see an interior gap, so every
// one of those boxes scanned clean. The three are:
//
//   1. ORIENTATION — weeks across (the classic GitHub row) or weeks down.
//   2. CELL ASPECT — the weekday axis and the week axis size INDEPENDENTLY,
//      inside `GRID_MAX_CELL_ASPECT`. A 68 × 39 cell fills that 616 block.
//   3. BANDS — a long window folds into k stacked runs. 53 weeks in one row of a
//      334px tile is a 7px smear of a fifth of a year; in two bands it is the
//      whole year at a legible size. This is also what fills a 900 × 200 banner,
//      where one band of five weeks covers 30% of the width.
//
// The winner shows the MOST of the window; ties go to the arrangement covering
// more of the box (rule 6 as the tie-break, not cell size), then to fewer bands.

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
 * The largest a day cell may be ACROSS the seven weekdays (the minor axis). Past
 * roughly this a row stops reading as a heatmap and starts reading as a calendar,
 * and seven of them already cover 500px — the minor axis of the biggest box the
 * board can hand out.
 *
 * The WEEK axis has no cap of its own; it is bounded by
 * {@link GRID_MAX_CELL_ASPECT} relative to this one, because the alternative to a
 * slightly oblong cell is a dead band (rule 6), and a band of nothing is the
 * worse of the two.
 */
export const GRID_MAX_CELL_PX = 72;

/**
 * How far from square a day cell may go. Two: at 2:1 a cell still reads as a day
 * in a grid of days, and past that it reads as a bar in a bar chart.
 *
 * This is the knob that makes the grid FILL. A box's aspect is whatever the board
 * hands out; the grid's aspect is `7 : weeks`; the two agree almost never, and
 * with a square cell the difference has nowhere to go but into empty space.
 */
export const GRID_MAX_CELL_ASPECT = 2;

/**
 * The most runs a window is ever folded into. Four already turns 53 weeks into a
 * 28-row block, at which point the bands are thinner than the air between them.
 */
export const GRID_MAX_BANDS = 4;

/**
 * Space between two bands. Wider than {@link GRID_GAP_PX} on purpose: the bands
 * are consecutive runs of the same window, and if they were one gap apart they
 * would read as one continuous 14-row grid whose rows are not weekdays.
 */
export const GRID_BAND_GAP_PX = 6;

/**
 * How much MORE of the box a folded arrangement has to cover before it beats an
 * unfolded one that shows the same history.
 *
 * Folding costs something a coverage number cannot see: one run of weeks reads
 * left-to-right (or top-to-bottom) in a single sweep, and three runs ask the eye
 * to find the seam. So a 124 × 404 rail keeps its familiar single strip of
 * fourteen weeks rather than trading it for three stubby bands and 2% more ink —
 * but a year, which cannot be shown at all in one run, folds without argument,
 * because that comparison is decided on weeks before coverage is consulted.
 */
export const GRID_BAND_COVER_MARGIN = 0.08;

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
	/** Cell length ACROSS the seven weekdays — the cell's minor-axis side. */
	weekday: number;
	/** Cell length ALONG the run of weeks — the cell's major-axis side. */
	week: number;
	/** How many runs the window is folded into, stacked along the minor axis. */
	bands: number;
	/** Weeks per band. The last band carries the remainder and may be shorter. */
	perBand: number;
	/** How many weeks are drawn in total — the most recent ones. */
	weeks: number;
	/** The grid's own painted size, labels and band gaps included. */
	w: number;
	h: number;
}

/** The largest cell at which `n` of them (plus gaps) fit inside `px`. */
const cellFor = (px: number, n: number): number => Math.floor((px - GRID_GAP_PX * (n - 1)) / n);

/** One arrangement, before it is turned back into box coordinates. */
interface AxisFit {
	weekday: number;
	week: number;
	perBand: number;
	weeks: number;
	/** Painted extent on each axis, and what fraction of the box that is. */
	minorPx: number;
	majorPx: number;
	cover: number;
}

/**
 * Fit one orientation at one band count. `minor` is the axis carrying the seven
 * weekdays, `major` the one carrying the weeks.
 *
 * The weekday side is the largest the minor axis can hold (capped, never below
 * {@link GRID_MIN_CELL_PX} — below that a cell is texture, not a day). The week
 * side is then whatever is left over on the major axis, inside the aspect window:
 * that is what turns leftover room into a bigger cell instead of a dead band.
 * When the window still will not fit we trim to the most RECENT weeks rather than
 * shrinking cells — legibility first, then history.
 */
function fitAxis(
	minorPx: number,
	majorPx: number,
	weeks: number,
	labelPx: number,
	bands: number
): AxisFit | null {
	// Every band carries its own seven weekdays and its own label track, and the
	// bands are separated on the minor axis.
	const minor = minorPx - bands * labelPx - (bands - 1) * GRID_BAND_GAP_PX;
	if (!(minor > 0) || !(majorPx > 0)) return null;
	// Seven weekdays are indivisible: a grid missing rows is not a heatmap.
	const weekday = Math.min(GRID_MAX_CELL_PX, cellFor(minor, 7 * bands));
	if (weekday < GRID_MIN_CELL_PX) return null;
	const wantPerBand = Math.ceil(weeks / bands);
	const lo = Math.max(GRID_MIN_CELL_PX, Math.round(weekday / GRID_MAX_CELL_ASPECT));
	const hi = Math.round(weekday * GRID_MAX_CELL_ASPECT);
	// `cellFor` here is the length at which the whole band fits; clamping it into
	// the aspect window is the whole difference between filling the box and
	// centring a square grid inside it.
	const week = Math.min(hi, Math.max(lo, cellFor(majorPx, wantPerBand)));
	const perBand = Math.min(wantPerBand, Math.floor((majorPx + GRID_GAP_PX) / (week + GRID_GAP_PX)));
	if (perBand < 1) return null;
	const shown = Math.min(weeks, perBand * bands);
	if (shown < Math.min(weeks, GRID_MIN_WEEKS)) return null;
	const paintedMinor = bands * (gridSpanPx(7, weekday) + labelPx) + (bands - 1) * GRID_BAND_GAP_PX;
	const paintedMajor = gridSpanPx(perBand, week);
	return {
		weekday,
		week,
		perBand,
		weeks: shown,
		minorPx: paintedMinor,
		majorPx: paintedMajor,
		cover: (paintedMinor / minorPx) * (paintedMajor / majorPx)
	};
}

/**
 * How to draw `weeks` weeks of days inside a `w` × `h` box, or `null` when no
 * arrangement fits legibly (the caller then spends the room on something else).
 *
 * Every (orientation × band count) is costed and the best one wins: most of the
 * window shown, then most of the box covered, then fewest bands. Covering the box
 * is the tie-break rather than cell size because rule 6 is the thing being
 * optimised — an arrangement with the same history in bigger cells but a 30% dead
 * band is the worse tile, and "bigger cell" cannot tell the two apart.
 */
export function gridFit(w: number, h: number, weeks: number, labels = false): GridFit | null {
	if (!(w > 0) || !(h > 0) || !(weeks > 0)) return null;
	// The label track always sits on the MINOR axis (a row above the weekdays, or
	// a gutter beside them), so each orientation reserves its own measurement.
	const labelH = labels ? GRID_LABEL_H_PX : 0;
	const labelW = labels ? GRID_LABEL_W_PX : 0;
	let best: { fit: AxisFit; vertical: boolean; bands: number } | null = null;
	const beats = (a: AxisFit, aBands: number, b: { fit: AxisFit; bands: number }): boolean =>
		a.weeks !== b.fit.weeks
			? a.weeks > b.fit.weeks
			: aBands !== b.bands
				? aBands < b.bands
					? a.cover + GRID_BAND_COVER_MARGIN >= b.fit.cover
					: a.cover > b.fit.cover + GRID_BAND_COVER_MARGIN
				: a.cover > b.fit.cover;
	for (let bands = 1; bands <= Math.min(GRID_MAX_BANDS, weeks); bands++) {
		// Horizontal: weekdays down the height, weeks across the width (the classic).
		const across = fitAxis(h, w, weeks, labelH, bands);
		// Vertical: weekdays across the width, weeks down the height.
		const down = fitAxis(w, h, weeks, labelW, bands);
		// `across` first, so an exact tie keeps the familiar GitHub orientation.
		if (across && (!best || beats(across, bands, best)))
			best = { fit: across, vertical: false, bands };
		if (down && (!best || beats(down, bands, best))) best = { fit: down, vertical: true, bands };
	}
	if (!best) return null;
	const { weekday, week, perBand, weeks: shown, minorPx, majorPx } = best.fit;
	return {
		vertical: best.vertical,
		weekday,
		week,
		bands: best.bands,
		perBand,
		weeks: shown,
		w: best.vertical ? minorPx : majorPx,
		h: best.vertical ? majorPx : minorPx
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
