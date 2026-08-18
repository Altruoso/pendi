<script lang="ts">
	import { tick } from 'svelte';
	import {
		fmtClock,
		type PlanBlock,
		type PlanConflict,
		type EnergyPoint,
		type WeatherEvent
	} from '@pendi/types';
	import { now, today, getLocalTimeZone } from '@internationalized/date';
	import {
		AlarmClock,
		Sunrise,
		Sunset,
		Eye,
		EyeClosed,
		ChevronUp,
		ChevronDown,
		Moon,
		MoonStar,
		X,
		Plus,
		CalendarDays,
		CalendarClock,
		Cloud,
		CloudFog,
		CloudDrizzle,
		CloudRain,
		CloudRainWind,
		CloudSnow,
		CloudLightning,
		Wind,
		Coffee,
		Hourglass,
		UtensilsCrossed
	} from '@lucide/svelte';
	import { cn } from '$lib/utils.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { KIND_CLASS, ENERGY_BORDER, KIND_ICON, GOAL_ICON } from '$lib/internal/activity-style.js';
	import {
		applyHeaderGutter,
		floorToDrawable,
		packGeometry,
		resolveContainment
	} from '$lib/internal/containment.js';
	import {
		resolvePrecision,
		roughDuration,
		windowFor,
		windowLabel,
		type BlockPrecision
	} from '$lib/internal/precision.js';
	import {
		conflictMarkLabel,
		isImported,
		markDoubleBooked,
		sourceLabel
	} from '$lib/internal/provenance.js';
	import EnergyCurve from './energy-curve.svelte';
	import InfoHint from './info-hint.svelte';

	let {
		blocks,
		energyCurve = [],
		date,
		wake,
		sleep,
		sunrise,
		sunset,
		now: showNow = false,
		weatherEvents = [],
		melatonin,
		groggy = [],
		recBedtime,
		cutoffs = [],
		recWake,
		recWakeHint,
		conflicts,
		onEdit,
		onMove,
		onResize,
		onAdd,
		onRemove,
		onResolveConflict,
		hour12 = false,
		focusedUid,
		precisionOf,
		nesting = true
	}: {
		blocks: PlanBlock[];
		energyCurve?: EnergyPoint[];
		/** ISO date (YYYY-MM-DD) this plan is for. */
		date: string;
		/** Wake time "HH:MM" — the day starts here; earlier hours are hidden. */
		wake?: string;
		/** Sleep time "HH:MM" — the day ends here; later hours are hidden. */
		sleep?: string;
		/** Predicted sunrise/sunset "HH:MM" for the day, marked on the timeline. */
		sunrise?: string;
		sunset?: string;
		/** Draw the current-time line when the date is today. */
		now?: boolean;
		/** Hourly weather stretches (drizzle, showers, gusty…) marked as bands. */
		weatherEvents?: WeatherEvent[];
		/** Melatonin window "HH:MM"→"HH:MM" (may wrap midnight) — a wavy
		 *  lavender band over the weather tints, from the observed rhythm. */
		melatonin?: { start: string; end: string };
		/** Grogginess windows (after the main wake and after long naps) —
		 *  wavy amber bands while sleep inertia clears. */
		groggy?: { start: string; end: string }[];
		/** Suggested bedtime "HH:MM" — dashed rest-colored marker. */
		recBedtime?: string;
		/** Soft "prefer not to, after this" lines derived from tonight's sleep
		 *  (last coffee, last big meal). Markers only — nothing is blocked. */
		cutoffs?: { kind: string; at: string; label: string; note: string }[];
		/** Suggested wake "HH:MM" (usually shown on the next day's view). */
		recWake?: string;
		/** The wake implied by `recBedtime`, shown inline on its marker — the
		 *  wake suggestion is visible where the bedtime decision happens, even
		 *  when the wake itself lands on tomorrow's timeline. */
		recWakeHint?: string;
		/**
		 * Clashes the day could not settle on its own (`GeneratedDayPlan.conflicts`).
		 *
		 * ABSENT means the conflict pass did not run; EMPTY means it ran and found
		 * nothing. The timeline draws nothing for either and never implies a clean
		 * day from the silence — the two states differ for the caller, not here.
		 *
		 * Spans are wake-unfolded minutes and can exceed 1440, which is why nothing
		 * here draws them: the timeline's axis is clock minutes, and the blocks a
		 * conflict names are already on it. Only `blockUids` is read.
		 */
		conflicts?: PlanConflict[];
		/** CRUD callbacks — when present, blocks become interactive (drag/edit/add). */
		onEdit?: (block: PlanBlock) => void;
		onMove?: (block: PlanBlock, startMin: number) => void;
		onResize?: (block: PlanBlock, startMin: number, durationMin: number) => void;
		onAdd?: (startMin: number) => void;
		/** Quick per-block remove (the × on each block) — removes from this day. */
		onRemove?: (block: PlanBlock) => void;
		/**
		 * Tapping a clash marker hands back the `PlanConflict.id` behind it, and
		 * the container opens whatever resolution surface it owns. The timeline
		 * stays dumb: it knows which blocks fight, never what to do about it.
		 *
		 * Independent of the drag/add `interactive` gate on purpose — a read-only
		 * surface (the onboarding preview, the marketing demo) still shows the
		 * marker, it just is not a button there.
		 */
		onResolveConflict?: (conflictId: string) => void;
		/** Render clock times on a 12-hour clock (AM/PM) instead of 24-hour. */
		hour12?: boolean;
		/** uid of a block to scroll into view + briefly highlight (e.g. from a
		 *  recommendation). Auto-reveals the collapsed early/late hours if needed. */
		focusedUid?: string;
		/** Override how a block's time granularity is decided. Default: the
		 *  block's own `precision`, falling back to its declared register
		 *  (`@pendi/ui/precision`). Pass this when the caller has a better
		 *  derivation than the register alone (e.g. the engine's). */
		precisionOf?: (block: PlanBlock) => BlockPrecision;
		/** Draw a block that sits inside another one as a nested child. Off
		 *  restores the flat side-by-side packing for every overlap. */
		nesting?: boolean;
	} = $props();

	/** Reveal the hours before wake / after sleep (off by default). */
	let showEarly = $state(false);
	let showLate = $state(false);

	/** Vertical scale: how many pixels one minute of the day occupies. */
	const PX_PER_MIN = 1.5;
	const STEP = 15; // minutes between time markers
	const snap = (m: number) => Math.round(m / STEP) * STEP;

	const interactive = $derived(!!(onEdit || onMove || onResize || onAdd));

	// ── Provenance + clashes ─────────────────────────────────────────────────
	// Two per-block reads that have to survive the worst case a block can be in:
	// 32px tall, in a shared lane, beside the very meeting it collides with. So
	// both live in the header row alongside the icon chip — never on their own
	// line, and never behind the `roomy` gate that hides the prose exactly when
	// two blocks are packed side by side, which is precisely when a person needs
	// to know which calendar each one came from.
	const origins = $derived(blocks.map((b) => sourceLabel(b.origin)));
	const clashes = $derived(markDoubleBooked(blocks, conflicts));
	/**
	 * The clash marker's chip.
	 *
	 * Warm amber — the same "worth a glance" register this component already uses
	 * for the sunrise/sunset and easing-awake chips — and deliberately NOT
	 * `destructive`, not red, and not the filled accent the "done" chip owns.
	 * A double-booking is information, not a failure: two things a person said
	 * yes to landed on the same minutes, and Pendi is not going to rewrite either
	 * commitment on its own. It gets its own slot rather than another edge
	 * treatment because this block's borders are already spent on energy, on
	 * window/waiting dashes, and on the running-now ring.
	 */
	const CLASH_CHIP =
		'flex size-5 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400';

	// ── Weather bands: calm tints behind the day, one per forecast stretch ────
	const WX_HUE: Record<WeatherEvent['kind'], number> = {
		cloudy: 260,
		fog: 260,
		drizzle: 235,
		rain: 235,
		showers: 235,
		snow: 250,
		thunderstorm: 300,
		breezy: 150,
		gusty: 150
	};
	const WX_ICON: Record<WeatherEvent['kind'], typeof Cloud> = {
		cloudy: Cloud,
		fog: CloudFog,
		drizzle: CloudDrizzle,
		rain: CloudRain,
		showers: CloudRainWind,
		snow: CloudSnow,
		thunderstorm: CloudLightning,
		breezy: Wind,
		gusty: Wind
	};
	const clockMin = (s: string): number => {
		const [h, m] = s.split(':').map(Number);
		return h * 60 + m;
	};
	const wxSegs = $derived.by(() =>
		weatherEvents
			.map((w) => ({
				...w,
				s: Math.max(clockMin(w.startLocal), win.start),
				e: Math.min(clockMin(w.endLocal), win.end)
			}))
			.filter((w) => w.e - w.s >= 15)
	);
	/** Worst weather hiding in a collapsed region — surfaced on the toggle. */
	const WX_SEVERITY: WeatherEvent['kind'][] = [
		'thunderstorm',
		'snow',
		'showers',
		'rain',
		'drizzle',
		'fog',
		'gusty',
		'breezy',
		'cloudy'
	];
	const hiddenWx = (lo: number, hi: number): WeatherEvent | null => {
		const inRegion = weatherEvents.filter(
			(w) => Math.min(clockMin(w.endLocal), hi) - Math.max(clockMin(w.startLocal), lo) >= 15
		);
		if (!inRegion.length) return null;
		return inRegion.sort((a, b) => WX_SEVERITY.indexOf(a.kind) - WX_SEVERITY.indexOf(b.kind))[0];
	};

	const startMinute = (iso: string): number => {
		const m = /T(\d{2}):(\d{2})/.exec(iso);
		return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
	};
	const toMin = (hm: string | undefined): number | null => {
		const m = hm ? /^(\d{2}):(\d{2})$/.exec(hm) : null;
		return m ? Number(m[1]) * 60 + Number(m[2]) : null;
	};
	const hhmm = (min: number): string => fmtClock(Math.floor(min / 60), min % 60, hour12);
	/** Format an "HH:MM" string (e.g. weather stretches) on the same clock. */
	const fmtHM = (s: string): string => {
		const [h, m] = s.split(':').map(Number);
		return Number.isFinite(h) && Number.isFinite(m) ? fmtClock(h, m, hour12) : s;
	};
	/** Compact label for the narrow time axis: in 12h, the hour shows "7 AM" and
	 *  quarters show "7:15" (the period is implied by the hour above), so labels
	 *  never wrap the gutter. 24h keeps "HH:MM". */
	const axisLabel = (min: number, isHour: boolean): string => {
		if (!hour12) return hhmm(min);
		const hr = ((Math.floor(min / 60) % 24) + 24) % 24;
		const h12 = hr % 12 === 0 ? 12 : hr % 12;
		if (isHour) return `${h12} ${hr < 12 ? 'AM' : 'PM'}`;
		return `${h12}:${String(min % 60).padStart(2, '0')}`;
	};

	const tz = getLocalTimeZone();
	const isToday = $derived(today(tz).toString() === date);
	// The clock ticks: the now-line and time-anchored guidance stay live.
	let clockTick = $state(0);
	$effect(() => {
		const t = setInterval(() => (clockTick += 1), 60_000);
		return () => clearInterval(t);
	});
	const nowMin = $derived.by(() => {
		void clockTick;
		return isToday && showNow ? now(tz).hour * 60 + now(tz).minute : -1;
	});

	const wakeMin = $derived(toMin(wake));
	const sleepMin = $derived(toMin(sleep));
	const sunriseMin = $derived(toMin(sunrise));
	const sunsetMin = $derived(toMin(sunset));
	const recBedMin = $derived(toMin(recBedtime));
	const recWakeMin = $derived(toMin(recWake));

	// A clock window → visible segments; a wrap (e.g. 23:10→01:10) splits
	// at midnight. Shared by the melatonin and grogginess bands.
	const windowSegs = (start: string, end: string) => {
		const s = clockMin(start);
		const e = clockMin(end);
		const raw: [number, number][] =
			s <= e
				? [[s, e]]
				: [
						[s, 1440],
						[0, e]
					];
		return raw
			.map(([a, b]) => ({ s: Math.max(a, win.start), e: Math.min(b, win.end) }))
			.filter((seg) => seg.e - seg.s >= 15);
	};
	const melSegs = $derived(melatonin ? windowSegs(melatonin.start, melatonin.end) : []);
	const groggySegs = $derived(
		groggy.flatMap((g, i) =>
			windowSegs(g.start, g.end).map((seg, j) => ({ ...seg, chip: j === 0, key: `${i}-${seg.s}` }))
		)
	);

	// ── Containment + register granularity ───────────────────────────────────
	// Everything geometric happens on NOMINAL minutes:
	//
	//  1. Containment resolves on them — a project session paired `during` its
	//     commitment is a child of it, and so is a coffee that simply falls
	//     inside the workday. Declared parent first, time second, sibling when
	//     neither holds (see internal/containment.ts).
	//  2. Lanes pack them, so a day of strictly sequential blocks still renders
	//     as one column, the way it always has.
	//
	// A `window` block's roughness is a LABELLING property, not a geometric one:
	// it gets a dashed edge, a part-of-day phrase and no clock, plus a soft halo
	// drawn BEHIND everything showing the stretch it really lives in. Widening
	// the box itself and then computing collisions against the widened box turns
	// a 40-minute lunch into a 2.5-hour obstacle and columns the whole afternoon
	// for nothing — so the halo never touches the packing, and never moves the
	// visible day either (it is clipped to it).
	/** Horizontal indent per nesting level, per side. */
	const NEST_PX = 10;
	/** A window block's fill, faded out over its first and last few pixels so it
	 *  has no crisp horizontal edge for the hour rail to pin a start time to.
	 *  The text starts 8px in (`py-2`), so the fade never touches it. */
	const WINDOW_FILL =
		'background: linear-gradient(to bottom, transparent 0px, color-mix(in oklch, var(--card) 82%, transparent) 6px, color-mix(in oklch, var(--card) 82%, transparent) calc(100% - 6px), transparent 100%)';
	/** The indent may never eat more than this share of a block's own slot, so a
	 *  nested block can shrink but can never invert, vanish, or grow past the
	 *  thing it sits in. See the geometry note on the `<article>` below. */
	const MAX_INDENT_SHARE = 0.3;
	/** Shortest a block may be drawn. */
	const MIN_BLOCK_H_PX = 32;
	/** Everything a block spends ABOVE its prose, so `blockH` minus this is the
	 *  height available for text: 2px of border + 8px of `py-2` + a 24px `size-6`
	 *  icon row + the paragraph's 4px `mt-1`.
	 *
	 *  The CLOSING 8px of `py-2` is deliberately not charged. It is padding, not
	 *  content — a last line settling into it is the breathing room doing its job,
	 *  and billing for it costs a whole line: a 45-minute block measures 64px, and
	 *  charging the far edge left 19px against a 20px line, so a paragraph that
	 *  fits with 6px to spare was suppressed on exactly the blocks this was
	 *  supposed to rescue. */
	const HEADER_H_PX = 38;
	/** One line of block prose: `text-sm` (14px) at `leading-snug` (1.375),
	 *  rounded up. The `Start small:` and phase lines are smaller, so budgeting
	 *  them at this height errs toward showing less — never toward slicing. */
	const PROSE_LINE_PX = 20;

	/**
	 * All of it, or none of it — a block's prose is shown only when the WHOLE
	 * sentence is on screen.
	 *
	 * The line budget above decides how many lines a card can hold, which stops
	 * text being sliced by the card's edge. It cannot know whether the sentence
	 * FITS in those lines, because that depends on where the words wrap, which
	 * depends on a lane width no stylesheet can predict. So the clamp still
	 * truncated: "Ease off with Gaming. Rest is doing…" is a sentence that stops
	 * mid-thought, and a phone full of them reads as clutter rather than help.
	 *
	 * An ellipsis is a promise that there is more, with no way to collect it —
	 * except there is: tapping the block opens the details sheet with the full
	 * text. So the timeline stays quiet and lets the tap do the telling.
	 *
	 * Measured rather than estimated, and re-measured on resize, because the same
	 * sentence fits on a desktop lane and does not on a phone. `data-fits` drives
	 * `visibility` only — the paragraph keeps its box either way, so nothing
	 * reflows when the answer changes and there is no layout flash on first paint.
	 */
	function onlyWhenWhole(node: HTMLElement) {
		// A clamped element reports more content than it can show. +1 absorbs the
		// sub-pixel rounding a fractional line-height leaves behind.
		const measure = () => {
			node.dataset.fits = node.scrollHeight <= node.clientHeight + 1 ? 'true' : 'false';
		};
		// Deferred to the next frame, NEVER read straight from the action. An
		// action runs while the class that does the clamping may not have been
		// applied yet, and an unclamped paragraph reports scrollHeight ===
		// clientHeight — i.e. "it fits", for every paragraph, forever. Measured
		// live: 58 vs 39 on screen while `data-fits` still said true.
		let raf = 0;
		const schedule = () => {
			cancelAnimationFrame(raf);
			raf = requestAnimationFrame(measure);
		};
		schedule();
		const ro = new ResizeObserver(schedule);
		ro.observe(node);
		// The CARD too, not just the paragraph. A clamped box never changes size,
		// so re-wrapping at a new width is invisible to an observer watching only
		// the paragraph — the one thing that must trigger a re-measure is the one
		// thing it could not see.
		const card = node.closest('article');
		if (card) ro.observe(card);
		// Web fonts land after first paint and move every line break without
		// resizing anything the observer is watching.
		document.fonts?.ready.then(schedule).catch(() => {});
		return {
			destroy() {
				cancelAnimationFrame(raf);
				ro.disconnect();
			}
		};
	}
	/** The strip at a container's top that its own header needs. A child never
	 *  starts above this: a sub-goal severed from its parent is the one that
	 *  gets delayed forever (WELLBEING_EVIDENCE §5, "keep the parent visible").
	 *  The arithmetic, so it can be re-derived when the header changes: 1px
	 *  border + 8px of `py-2` + a 24px `size-6` icon row = 33, rounded up so the
	 *  title's descenders and the chips' rounded bottoms clear too. */
	const PARENT_HEADER_PX = 36;
	/** The same two in minutes, because the gutter has to be applied to the SPANS
	 *  and not to the pixels: lanes pack whatever spans they are given, so a
	 *  gutter that exists only at render time lets two children that no longer
	 *  overlap in pixels keep a single shared lane and cover each other. */
	const GUTTER_MIN = PARENT_HEADER_PX / PX_PER_MIN;
	const MIN_SPAN_MIN = (MIN_BLOCK_H_PX + 4) / PX_PER_MIN;
	const nominal = $derived(
		blocks.map((b) => ({
			uid: b.uid,
			parentUid: b.parentUid,
			start: startMinute(b.start),
			end: startMinute(b.end)
		}))
	);
	const containment = $derived(
		resolveContainment(nominal, nesting ? {} : { maxDepth: 0, deriveFromTime: false })
	);
	const precisions = $derived(
		blocks.map((b) => (precisionOf ? precisionOf(b) : resolvePrecision(b)))
	);
	/**
	 * The spans blocks are actually DRAWN at, and the containment that survived
	 * being drawable.
	 *
	 * A child is pushed below its container's header row so the container stays
	 * identifiable — but the shift has to happen HERE, before packing, not at
	 * render time. Lanes pack the spans they are handed: shift only the pixels
	 * and two children starting minutes apart both land on the same clamped top
	 * with `cols: 1`, one covering the other completely. Shift the spans and the
	 * packer sees the collision it now really is, and splits them.
	 *
	 * A container too short to spare a header AND a legible child cannot nest at
	 * all, so that edge is DROPPED and the child renders as a sibling. That is
	 * the same degradation the module takes everywhere else: containment is a
	 * hint, and a hint that cannot be drawn honestly is not drawn.
	 */
	const layout = $derived(
		applyHeaderGutter(nominal, containment, { gutter: GUTTER_MIN, minSpan: MIN_SPAN_MIN })
	);
	/**
	 * Every box is floored to the shortest span that can actually be DRAWN,
	 * before packing — the same rule the gutter follows, and for the same reason.
	 *
	 * `applyHeaderGutter` already floors CHILDREN to `minSpan`; roots kept their
	 * true span and were then clamped to `MIN_BLOCK_H_PX` at render time. Those
	 * are different numbers, and the gap between them is drawn as an overlap: a
	 * 15-minute coffee packs as 15 minutes, so the packer sees no collision with
	 * a session starting the moment it ends and gives both the full width — then
	 * paints the coffee 32px tall, which is ~24 minutes of the rail. The two
	 * boxes land on top of each other at the seam, one covering the other's text.
	 *
	 * Flooring here instead means the packer sees the collision it really is and
	 * lanes them side by side. Nothing moves: a block's START is untouched, so
	 * the hour rail still pins where it always did; only the drawn end extends to
	 * the height it was always going to be given.
	 */
	const boxes = $derived(floorToDrawable(layout.boxes, MIN_SPAN_MIN));
	const drawable = $derived(layout.containment);
	const places = $derived(packGeometry(boxes, drawable));

	const firstBlock = $derived(blocks.length ? Math.min(...nominal.map((s) => s.start)) : 360);
	// The floored end, not the nominal one: a short LAST block would otherwise be
	// drawn past the bottom of the rail it is measured against, and clipped.
	const lastBlock = $derived(blocks.length ? Math.max(...boxes.map((s) => s.end)) : 1080);
	const dataStart = $derived.by(() => {
		const mins = [
			...energyCurve.map((p) => p.minutes),
			...nominal.map((s) => s.start),
			...(sunriseMin != null ? [sunriseMin] : []),
			...(recBedMin != null ? [recBedMin] : []),
			...(recWakeMin != null ? [recWakeMin] : []),
			...weatherEvents.map((w) => clockMin(w.startLocal))
		];
		return mins.length ? Math.max(0, Math.min(...mins)) : 0;
	});
	const dataEnd = $derived.by(() => {
		const mins = [
			...energyCurve.map((p) => p.minutes),
			// Floored, for the same reason `lastBlock` is: the visible day has to
			// reach the bottom of the last box as DRAWN, not as nominally timed.
			...boxes.map((s) => s.end),
			...(sunsetMin != null ? [sunsetMin] : []),
			...(sleepMin != null ? [sleepMin] : []),
			...(recBedMin != null ? [recBedMin] : []),
			...(recWakeMin != null ? [recWakeMin] : []),
			...weatherEvents.map((w) => clockMin(w.endLocal))
		];
		return mins.length ? Math.min(1440, Math.max(...mins)) : 1080;
	});
	// Suggested markers must survive the default collapse: a recommended
	// bedtime later than the profile sleep (or a wake earlier than the
	// profile wake) extends the collapsed window instead of hiding behind
	// "Show late/early hours".
	const collapsedLo = $derived.by(() => {
		const base = wakeMin != null ? Math.min(wakeMin, firstBlock) : Math.max(0, firstBlock - 30);
		const early = [recBedMin, recWakeMin].filter(
			(m): m is number => m != null && wakeMin != null && m < wakeMin && wakeMin - m <= 180
		);
		return early.length ? Math.min(base, ...early) : base;
	});
	const collapsedHi = $derived.by(() => {
		const base = sleepMin != null ? Math.max(sleepMin, lastBlock) : Math.min(1440, lastBlock + 30);
		const late = [recBedMin, recWakeMin].filter(
			(m): m is number => m != null && wakeMin != null && m >= wakeMin
		);
		return late.length ? Math.max(base, ...late) : base;
	});
	const canShowEarly = $derived(dataStart < collapsedLo);
	const canShowLate = $derived(dataEnd > collapsedHi);

	const win = $derived.by(() => {
		if (blocks.length === 0) return { start: 360, end: 1380 };
		const lo = showEarly ? dataStart : collapsedLo;
		const hi = showLate ? dataEnd : collapsedHi;
		return { start: Math.floor(lo / STEP) * STEP, end: Math.ceil(hi / STEP) * STEP };
	});

	const earlyWx = $derived(showEarly ? null : hiddenWx(0, win.start));
	const lateWx = $derived(showLate ? null : hiddenWx(win.end, 1440));
	const totalPx = $derived((win.end - win.start) * PX_PER_MIN);
	const y = (min: number): number => (min - win.start) * PX_PER_MIN;

	const ticks = $derived.by(() => {
		const out: { min: number; isHour: boolean }[] = [];
		for (let m = win.start; m <= win.end; m += STEP) out.push({ min: m, isHour: m % 60 === 0 });
		return out;
	});

	type Mark = {
		min: number;
		Icon: typeof Sunrise;
		label: string;
		sun: boolean;
		/** Rest-colored suggested marker (recommended bedtime/wake). */
		rest?: boolean;
		/** Extra inline suggestion (the bedtime marker's implied wake). */
		hint?: string;
		/** A soft cutoff ("after this, prefer not to") — its own muted styling,
		 *  deliberately quieter than the sun/sleep marks it shares the axis
		 *  with: it is guidance, not a fact about the day. */
		cutoff?: boolean;
		/** Why the line is there, for the marker's tooltip. */
		note?: string;
	};
	const marks = $derived.by(() => {
		const all: Mark[] = [];
		if (sunriseMin != null)
			all.push({ min: sunriseMin, Icon: Sunrise, label: 'Sunrise', sun: true });
		if (wakeMin != null) all.push({ min: wakeMin, Icon: Eye, label: 'Wake', sun: false });
		if (sunsetMin != null) all.push({ min: sunsetMin, Icon: Sunset, label: 'Sunset', sun: true });
		if (sleepMin != null) all.push({ min: sleepMin, Icon: EyeClosed, label: 'Sleep', sun: false });
		if (recBedMin != null)
			all.push({
				min: recBedMin,
				Icon: MoonStar,
				label: 'Bedtime',
				sun: false,
				rest: true,
				hint: recWakeHint ? `→ up ${recWakeHint}` : undefined
			});
		if (recWakeMin != null)
			all.push({ min: recWakeMin, Icon: AlarmClock, label: 'Wake', sun: false, rest: true });
		for (const c of cutoffs) {
			const min = clockMin(c.at);
			all.push({
				min,
				Icon: c.kind === 'caffeine' ? Coffee : UtensilsCrossed,
				label: c.label,
				sun: false,
				cutoff: true,
				note: c.note
			});
		}
		return all.filter((m) => m.min >= win.start && m.min <= win.end);
	});
	// ── Unified label layer ───────────────────────────────────────────────
	// Every chip (weather, melatonin, easing-awake, markers) flows through ONE
	// collision-aware layout: same-minute labels share a row, and rows that
	// would touch get pushed down — labels can never cover each other. Bands
	// and dashed lines stay at their exact positions; only the chips flow.
	type TimelineLabel = {
		min: number;
		Icon: typeof Sunrise;
		text: string;
		cls?: string;
		style?: string;
		/** Hover/long-press explanation (a cutoff's reason). */
		title?: string;
	};
	const LABEL_ROW_H = 20;
	const labelRows = $derived.by(() => {
		const all: TimelineLabel[] = [];
		// Weather is NOT here — it lives in the time axis (see the glyph column
		// below). It is the only marker kind that is a SPAN rather than an instant,
		// so it repeats all day (five chips in six hours is ordinary), and it was
		// the only one already drawn twice: the tinted band behind the blocks
		// carries the same condition as colour and the same text as its `title`.
		// A repeating duplicate is exactly what kept landing on block titles.
		if (melSegs.length) {
			all.push({
				min: melSegs[0].s,
				Icon: Moon,
				text: 'Melatonin window',
				style: 'color: var(--kind-rest-mark)'
			});
		}
		for (const g of groggySegs) {
			if (!g.chip) continue;
			all.push({
				min: g.s,
				Icon: Sunrise,
				text: 'Easing awake',
				cls: 'text-amber-600 dark:text-amber-400'
			});
		}
		for (const m of marks) {
			all.push({
				min: m.min,
				Icon: m.Icon,
				text: `${m.label} ${hhmm(m.min)}${m.hint ? ` ${m.hint}` : ''}${m.rest ? ' · suggested' : ''}`,
				cls: m.sun ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground',
				style: m.rest
					? 'color: var(--kind-rest-mark)'
					: m.cutoff
						? 'color: color-mix(in oklch, var(--kind-break-mark) 80%, var(--muted-foreground))'
						: undefined,
				title: m.note
			});
		}
		all.sort((a, b) => a.min - b.min);

		// Cluster near-simultaneous labels into rows (≤3 across), then pack
		// the rows vertically so none can overlap the previous one.
		const rows: { min: number; items: TimelineLabel[] }[] = [];
		for (const l of all) {
			const last = rows[rows.length - 1];
			if (last && l.min - last.min <= 10 && last.items.length < 3) last.items.push(l);
			else rows.push({ min: l.min, items: [l] });
		}
		let prevBottom = -Infinity;
		return rows.map((r, i) => {
			const top = Math.max(y(r.min) - 10, prevBottom + 2);
			prevBottom = top + LABEL_ROW_H;
			return { ...r, top, key: `lr${i}-${r.min}` };
		});
	});

	const currentId = $derived.by(() => {
		if (nowMin < 0) return null;
		const cur = blocks.find((b) => startMinute(b.start) <= nowMin && nowMin < startMinute(b.end));
		return cur?.id ?? null;
	});
	const showNowLine = $derived(nowMin >= win.start && nowMin <= win.end);

	// Focus a block (e.g. from a recommendation): reveal it if it sits in the
	// collapsed early/late hours, then scroll it into view. The brief highlight
	// pulse is CSS (reduced-motion aware); the scroll honors it too.
	let scrollHost = $state<HTMLElement | null>(null);
	$effect(() => {
		const uid = focusedUid;
		if (!uid) return;
		const b = blocks.find((x) => x.uid === uid);
		if (!b) return;
		if (startMinute(b.start) < collapsedLo) showEarly = true;
		if (startMinute(b.end) > collapsedHi) showLate = true;
		let cancelled = false;
		void tick().then(() => {
			if (cancelled) return;
			const el = scrollHost?.querySelector<HTMLElement>(`[data-uid="${CSS.escape(uid)}"]`);
			const reduce =
				typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
			el?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
		});
		return () => {
			cancelled = true;
		};
	});

	// ── Drag (move / resize), snapped to the 15-minute grid ──────────────────
	let drag = $state<null | {
		id: string;
		mode: 'move' | 'resize';
		baseStart: number;
		baseDur: number;
		pointerStartY: number;
		cur: number; // moved start (move) or new duration (resize)
		moved: boolean;
	}>(null);

	// Live start/end for a block, accounting for an in-progress drag.
	function span(block: PlanBlock): { s: number; e: number } {
		const s0 = startMinute(block.start);
		const dur0 = startMinute(block.end) - s0;
		if (drag?.id === block.id) {
			return drag.mode === 'move'
				? { s: drag.cur, e: drag.cur + dur0 }
				: { s: s0, e: s0 + drag.cur };
		}
		return { s: s0, e: s0 + dur0 };
	}

	/**
	 * Horizontal geometry for a placement: the indent that makes nesting legible,
	 * capped so it can never take more than `MAX_INDENT_SHARE` of the block's own
	 * slot.
	 *
	 * The cap is what makes containment PROVABLE rather than hoped for. A flat
	 * pixel floor (`max(W% - 24px, 44px)`) fails at narrow widths in both
	 * directions at once: it can hand back a negative width, and it can hand back
	 * a width wider than the parent it is supposed to sit inside. With
	 * `min(indent, share·W)` on the left and `min(2·indent, 2·share·W)` off the
	 * width, both mins saturate together (they cross at the same indent), so a
	 * child's left is never left of its parent's, its width never exceeds its
	 * parent's, and its right edge never passes its parent's — at any track width,
	 * at any depth. The block shrinks instead, which is the honest failure.
	 */
	function xStyle(place: { left: number; width: number; depth: number }, gap = 0): string {
		const l = place.left * 100;
		const w = place.width * 100;
		const indent = place.depth * NEST_PX;
		const capL = place.width * MAX_INDENT_SHARE * 100;
		const capW = place.width * MAX_INDENT_SHARE * 2 * 100;
		return (
			`left:calc(${l}% + min(${indent}px, ${capL}%) + ${gap}px); ` +
			`width:calc(${w}% - min(${indent * 2}px, ${capW}%) - ${gap * 2}px)`
		);
	}

	/**
	 * The span a block is DRAWN across: its pre-computed box, or the live pointer
	 * position while it is being dragged (the gutter is not re-derived mid-drag,
	 * so the block follows the finger exactly).
	 */
	function boxSpan(i: number, block: PlanBlock): { s: number; e: number } {
		if (drag?.id === block.id) return span(block);
		const b = boxes[i];
		return b ? { s: b.start, e: b.end } : span(block);
	}

	/**
	 * The soft stretch a `window` block really lives in, drawn as a tint BEHIND
	 * the blocks. Clipped to the visible day and to the block's own container, so
	 * it can neither move the axis nor escape its parent — and it is not part of
	 * any lane calculation, which is the whole point (see the note above the
	 * containment block).
	 */
	function haloSpan(i: number, block: PlanBlock): { start: number; end: number } {
		const live = boxSpan(i, block);
		const p = drawable.parent[i];
		const pb = p == null ? null : boxes[p];
		const bounds = pb
			? { start: Math.max(win.start, pb.start), end: Math.min(win.end, pb.end) }
			: { start: win.start, end: win.end };
		const w = windowFor({ start: live.s, end: live.e }, { bounds });
		return { start: Math.max(win.start, w.start), end: Math.min(win.end, w.end) };
	}

	// Touch needs intent disambiguation: the timeline fills the screen, so an
	// immediate drag would hijack every scroll attempt. Hold still ~350ms to
	// pick a block up; move first and the browser keeps the gesture as a
	// scroll; a quick tap still opens the editor. Mouse/pen drag immediately.
	const HOLD_MS = 350;
	const HOLD_SLOP_PX = 10;
	let pending: null | { block: PlanBlock; mode: 'move' | 'resize'; x: number; y: number } = null;
	let holdTimer: ReturnType<typeof setTimeout> | undefined;

	function clearPending() {
		clearTimeout(holdTimer);
		pending = null;
		window.removeEventListener('pointermove', onPendingMove);
		window.removeEventListener('pointerup', onPendingUp);
		window.removeEventListener('pointercancel', clearPending);
	}
	function onPendingMove(e: PointerEvent) {
		if (!pending) return;
		// Finger travelled before the hold matured → it's a scroll. Let go.
		if (Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > HOLD_SLOP_PX) clearPending();
	}
	function onPendingUp() {
		// Released before the hold matured → a tap. Open the editor.
		const tapped = pending;
		clearPending();
		if (tapped && tapped.mode === 'move') onEdit?.(tapped.block);
	}
	/** While a touch-drag is live, native scrolling must stay out of it. */
	function blockScroll(ev: TouchEvent) {
		if (drag) ev.preventDefault();
	}

	function startDrag(e: PointerEvent, block: PlanBlock, mode: 'move' | 'resize') {
		if (!interactive) return;
		// PENDI NEVER MOVES WHAT IT DOES NOT OWN. An imported block mirrors an
		// event on someone else's calendar; dragging it here would write a local
		// override that silently disagrees with the source, while the meeting had
		// not moved for anybody else in the room. The resolution sheet says as
		// much in words ("the change belongs in Work") and so does the block's
		// detail row — this is what makes those sentences true rather than
		// decorative. Gated at the one entry point so no call site can undo it.
		if (isImported(block)) return;
		if (mode === 'resize' && !onResize) return;
		if (e.pointerType === 'touch') {
			if (pending || drag) return;
			pending = { block, mode, x: e.clientX, y: e.clientY };
			window.addEventListener('pointermove', onPendingMove, { passive: true });
			window.addEventListener('pointerup', onPendingUp);
			window.addEventListener('pointercancel', clearPending);
			holdTimer = setTimeout(() => {
				const armed = pending;
				clearPending();
				if (armed) engage(armed.y, armed.block, armed.mode, true);
			}, HOLD_MS);
			return;
		}
		e.preventDefault();
		engage(e.clientY, block, mode, false);
	}

	function engage(clientY: number, block: PlanBlock, mode: 'move' | 'resize', touch: boolean) {
		const s = startMinute(block.start);
		const dur = startMinute(block.end) - s;
		drag = {
			id: block.id,
			mode,
			baseStart: s,
			baseDur: dur,
			pointerStartY: clientY,
			cur: mode === 'move' ? s : dur,
			moved: false
		};
		window.addEventListener('pointermove', onDragMove);
		window.addEventListener('pointerup', onDragEnd);
		window.addEventListener('pointercancel', onDragEnd);
		if (touch) window.addEventListener('touchmove', blockScroll, { passive: false });
	}
	function onDragMove(e: PointerEvent) {
		if (!drag) return;
		const dy = e.clientY - drag.pointerStartY;
		if (Math.abs(dy) > 4) drag.moved = true;
		const deltaMin = dy / PX_PER_MIN;
		if (drag.mode === 'move') {
			drag.cur = Math.max(0, Math.min(1440 - drag.baseDur, snap(drag.baseStart + deltaMin)));
		} else {
			drag.cur = Math.max(STEP, snap(drag.baseDur + deltaMin));
		}
	}
	function onDragEnd() {
		window.removeEventListener('pointermove', onDragMove);
		window.removeEventListener('pointerup', onDragEnd);
		window.removeEventListener('pointercancel', onDragEnd);
		window.removeEventListener('touchmove', blockScroll);
		const d = drag;
		drag = null;
		if (!d) return;
		const block = blocks.find((b) => b.id === d.id);
		if (!block) return;
		if (!d.moved) {
			onEdit?.(block);
		} else if (d.mode === 'move') {
			onMove?.(block, d.cur);
		} else {
			onResize?.(block, d.baseStart, d.cur);
		}
	}

	function addAt(e: MouseEvent) {
		if (!onAdd || e.target !== e.currentTarget) return;
		const offsetY = (e as MouseEvent & { offsetY: number }).offsetY;
		onAdd(snap(win.start + offsetY / PX_PER_MIN));
	}

	// ── Add-rail: a thin strip on the right edge that adds at ANY time, even ──
	// over occupied slots (clicking a block opens edit, so overlapping events —
	// "a meeting during work" — need their own affordance).
	let railMin = $state<number | null>(null);
	function railMove(e: PointerEvent) {
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const m = snap(win.start + (e.clientY - rect.top) / PX_PER_MIN);
		railMin = Math.max(win.start, Math.min(win.end - STEP, m));
	}
	function railClick() {
		if (railMin != null) onAdd?.(railMin);
	}
</script>

{#if blocks.length === 0}
	<div class="border-border/70 rounded-xl border border-dashed p-8 text-center">
		<p class="text-muted-foreground text-sm">Your day is open.</p>
		<p class="mt-1 text-base font-medium">Let's shape something worth living.</p>
		{#if onAdd}
			<Button class="mt-4" size="sm" onclick={() => onAdd?.(snap(win.start + 180))}
				>Add an event</Button
			>
		{/if}
	</div>
{:else}
	{#if canShowEarly}
		<div class="mb-2 flex items-center justify-center gap-2">
			<Button
				variant="ghost"
				size="sm"
				class="h-7 gap-1.5 text-xs"
				onclick={() => (showEarly = !showEarly)}
			>
				{#if showEarly}<ChevronUp class="size-3.5" /> Hide early hours{:else}<ChevronDown
						class="size-3.5"
					/> Show early hours{/if}
			</Button>
			{#if earlyWx}
				{@const EarlyIcon = WX_ICON[earlyWx.kind]}
				<!-- Weather hiding before wake — visible without expanding. -->
				<span class="text-muted-foreground flex items-center gap-1 text-[10px]">
					<EarlyIcon class="size-3" />
					{earlyWx.label}
					{fmtHM(earlyWx.startLocal)}–{fmtHM(earlyWx.endLocal)}
				</span>
			{/if}
		</div>
	{/if}

	<div class="flex gap-2">
		<!-- Time axis: a marker every 15 minutes, labelled — and, at its left edge,
		     the weather. `w-14` rather than `w-11` buys the 12px that lane costs;
		     the labels stay right-aligned and untouched.

		     This column is the one vertical strip a block can never reach, which is
		     the whole point: weather could not stop colliding with titles while it
		     lived in the same space as the cards. `aria-hidden` moved from this
		     wrapper onto the ticks themselves — the tick text duplicates what every
		     block already states, but a focusable button may never sit inside an
		     aria-hidden subtree. -->
		<div class="relative w-14 shrink-0" style="height:{totalPx}px">
			{#each ticks as t (t.min)}
				<span
					aria-hidden="true"
					class={cn(
						'absolute right-1.5 -translate-y-1/2 text-[10px] whitespace-nowrap tabular-nums',
						t.isHour ? 'text-muted-foreground font-medium' : 'text-muted-foreground/45'
					)}
					style="top:{y(t.min)}px"
				>
					{axisLabel(t.min, t.isHour)}
				</span>
			{/each}
			<!-- One glyph per stretch, at the minute it starts. Pressing it says
			     which weather and for how long — a real tap target at a predictable
			     x, never clipped by a card, unlike the chip sliver it replaces.
			     `InfoHint` is a Popover with `openOnHover`, so this is a tap on a
			     phone and a hover on a desktop without a second affordance. -->
			{#each wxSegs as w (w.kind + w.startLocal)}
				<div class="absolute left-0" style="top:{y(w.s)}px">
					<InfoHint
						icon={WX_ICON[w.kind]}
						side="right"
						align="start"
						class="size-5"
						label="{w.label}, {fmtHM(w.startLocal)} to {fmtHM(w.endLocal)}"
						text="{w.label} · {fmtHM(w.startLocal)}–{fmtHM(w.endLocal)}"
					/>
				</div>
			{/each}
		</div>

		<div class="relative flex flex-1 gap-2" style="height:{totalPx}px">
			<!-- 15-minute gridlines. -->
			<div class="pointer-events-none absolute inset-0" aria-hidden="true">
				{#each ticks as t (t.min)}
					<div
						class={cn(
							'absolute inset-x-0 border-t',
							t.isHour ? 'border-border/60' : 'border-border/25'
						)}
						style="top:{y(t.min)}px"
					></div>
				{/each}
			</div>

			<!-- Weather stretches: tinted bands behind everything, label chip on top. -->
			{#each wxSegs as w (w.kind + w.startLocal)}
				<div
					class="pointer-events-none absolute inset-x-0"
					style="top:{y(w.s)}px; height:{Math.max(
						12,
						(w.e - w.s) * PX_PER_MIN
					)}px; background: oklch(0.62 0.08 {WX_HUE[
						w.kind
					]} / 0.07); border-left: 2px solid oklch(0.62 0.1 {WX_HUE[w.kind]} / 0.4)"
					title="{w.label} {fmtHM(w.startLocal)}–{fmtHM(w.endLocal)}"
				></div>
			{/each}

			<!-- Melatonin window: a drowsy wavy-stripe band over the weather tints
			     (from the observed sleep rhythm; wraps midnight when it must). -->
			{#if melSegs.length || groggySegs.length}
				<svg width="0" height="0" class="absolute" aria-hidden="true">
					<defs>
						<pattern id="melatonin-waves" width="24" height="12" patternUnits="userSpaceOnUse">
							<path
								d="M0 6 Q6 1 12 6 T24 6"
								fill="none"
								stroke="currentColor"
								stroke-width="1.5"
								stroke-linecap="round"
							/>
						</pattern>
					</defs>
				</svg>
			{/if}
			{#each melSegs as seg (seg.s)}
				<div
					class="pointer-events-none absolute inset-x-0"
					style="top:{y(seg.s)}px; height:{Math.max(
						12,
						(seg.e - seg.s) * PX_PER_MIN
					)}px; background: oklch(0.64 0.08 300 / 0.05); border-left: 2px solid color-mix(in oklch, var(--kind-rest) 45%, transparent)"
					title="Melatonin window {melatonin?.start}–{melatonin?.end}"
				>
					<svg
						class="absolute inset-0 size-full opacity-25"
						style="color: var(--kind-rest)"
						aria-hidden="true"
					>
						<rect width="100%" height="100%" fill="url(#melatonin-waves)" />
					</svg>
				</div>
			{/each}

			<!-- Grogginess: wavy amber bands while sleep inertia clears — after
			     the main wake and after long naps. -->
			{#each groggySegs as seg (seg.key)}
				<div
					class="pointer-events-none absolute inset-x-0"
					style="top:{y(seg.s)}px; height:{Math.max(
						12,
						(seg.e - seg.s) * PX_PER_MIN
					)}px; background: oklch(0.75 0.09 75 / 0.06); border-left: 2px solid oklch(0.72 0.12 75 / 0.45)"
					title="Easing awake {hhmm(seg.s)}–{hhmm(seg.e)}"
				>
					<svg
						class="absolute inset-0 size-full text-amber-500 opacity-25 dark:text-amber-400"
						aria-hidden="true"
					>
						<rect width="100%" height="100%" fill="url(#melatonin-waves)" />
					</svg>
				</div>
			{/each}

			<!-- Energy rail. -->
			<div class="relative w-9 shrink-0">
				<div class="bg-muted/40 absolute inset-x-0 inset-y-0 rounded-full"></div>
				<EnergyCurve
					points={energyCurve}
					startMin={win.start}
					endMin={win.end}
					class="relative h-full"
				/>
			</div>

			<!-- Blocks, positioned by time and packed side-by-side when overlapping. -->
			<div class="relative flex-1" bind:this={scrollHost}>
				<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
				<div
					class={cn('absolute inset-y-0 left-0', onAdd ? 'right-4' : 'right-0')}
					class:cursor-copy={!!onAdd}
					onclick={addAt}
				>
					<!-- Window halos: the rough stretch a leisure or break block lives
					     in, drawn behind everything and out of every calculation. It
					     says "somewhere in here" without the box below it ever claiming
					     a start time (WELLBEING_EVIDENCE §4.2).

					     A TINT, with no border. A dashed rounded rectangle is this
					     component's own grammar for "this contains that", and a lunch
					     halo happens to enclose whatever the afternoon put next to it —
					     which would be a containment claim nobody made. -->
					{#each blocks as block, i (block.id)}
						{#if precisions[i] === 'window'}
							{@const halo = haloSpan(i, block)}
							{@const place = places[i] ?? { col: 0, cols: 1, depth: 0, left: 0, width: 1 }}
							{#if halo.end - halo.start >= 15}
								<div
									class="pointer-events-none absolute rounded-lg"
									style="top:{y(halo.start)}px; height:{(halo.end - halo.start) *
										PX_PER_MIN}px; {xStyle(
										place
									)}; background: color-mix(in oklch, var(--muted) 45%, transparent); z-index:0"
									aria-hidden="true"
								></div>
							{/if}
						{/if}
					{/each}

					{#each blocks as block, i (block.id)}
						{@const Icon = block.category ? GOAL_ICON[block.category] : KIND_ICON[block.kind]}
						{@const nom = span(block)}
						{@const place = places[i] ?? { col: 0, cols: 1, depth: 0, left: 0, width: 1 }}
						{@const rough = precisions[i] === 'window'}
						{@const kids = drawable.children[i]?.length ?? 0}
						{@const missed = block.outcome === 'fail'}
						{@const fact = block.uid.startsWith('workout-')}
						{@const imported = isImported(block)}
						{@const bx = boxSpan(i, block)}
						{@const blockTop = y(bx.s)}
						{@const blockH = Math.max((bx.e - bx.s) * PX_PER_MIN - 4, MIN_BLOCK_H_PX)}
						{@const warmPx = (block.phases?.warmUpMin ?? 0) * PX_PER_MIN}
						{@const wrapPx = (block.phases?.wrapUpMin ?? 0) * PX_PER_MIN}
						{@const showPhases =
							!!block.phases && !rough && blockH >= 56 && warmPx + wrapPx <= 0.5 * blockH}
						{@const src = origins[i]}
						{@const clash = block.uid ? clashes.get(block.uid) : undefined}
						<!-- Room for prose: only when this block owns its column AND
						     nothing is nested on top of it. -->
						{@const roomy = place.cols < 2 && kids === 0}
						<!--
							How many lines of prose this block can actually HOLD.

							`roomy` answers a different question — whether prose is
							appropriate (a block sharing its lane, or with things nested on
							top, deliberately stays quiet). It says nothing about size, so a
							45-minute block passed it and rendered a two-line paragraph into
							63px of card: header 40, one line 20, and the rest sliced by the
							card's own `overflow-hidden`. Half a sentence with no ending is
							worse than no sentence, and it was the FIRST thing a phone showed.

							So height decides how much, the way `showPhases` above already
							decides whether. Falls to 0 on its own for a short block, which is
							why nothing here needs a viewport breakpoint.
						-->
						{@const proseLines = roomy
							? Math.max(0, Math.floor((blockH - HEADER_H_PX) / PROSE_LINE_PX))
							: 0}
						<article
							data-uid={block.uid}
							data-depth={place.depth}
							data-via={place.via ?? undefined}
							title={place.parent != null
								? place.via === 'declared'
									? `Part of ${blocks[place.parent]?.title ?? 'the block around it'}`
									: `Falls inside ${blocks[place.parent]?.title ?? 'the block around it'}`
								: undefined}
							class={cn(
								// `@container`: the header row below sizes itself against THIS
								// card, not the window. A block's width is a percentage of a lane
								// it shares with others, so a viewport breakpoint tells it nothing
								// — two blocks side by side on a 1280px desktop are as tight as one
								// block on a phone, and `sm:` calls them both roomy.
								'group @container absolute overflow-hidden rounded-lg border border-l-4 px-3 py-2 transition-colors',
								ENERGY_BORDER[block.energy],
								// A window block wears a dashed edge, and its TOP AND BOTTOM
								// edges are dissolved on purpose: on a 15-minute rail with
								// labelled gridlines, a crisp horizontal edge IS a start time,
								// and a start time alone is the whole §4.2 harm. The only
								// rectangle here with readable horizontal bounds is the halo
								// behind it, whose edges are the rounded rough ones.
								rough ? 'border-y-transparent border-dashed' : 'bg-card',
								place.depth > 0 && 'shadow-sm',
								missed && 'opacity-55',
								block.blockedBy && 'border-dashed opacity-80',
								block.id === currentId && 'ring-primary-mark ring-2 ring-inset',
								block.uid === focusedUid && 'pendi-focus-pulse ring-primary-mark ring-2',
								drag?.id === block.id && 'z-20 scale-[1.02] shadow-lg ring-1 ring-primary-mark/50',
								interactive &&
									!fact &&
									!imported &&
									'hover:ring-primary-mark/40 cursor-grab select-none [-webkit-touch-callout:none] hover:ring-1 active:cursor-grabbing'
							)}
							style="top:{blockTop}px; height:{blockH}px; {xStyle(place, 1)}; z-index:{drag?.id ===
							block.id
								? 20
								: 1 + place.depth}{rough ? `; ${WINDOW_FILL}` : ''}"
							onpointerdown={(e) => {
								if (!fact) startDrag(e, block, 'move');
							}}
						>
							{#if showPhases && warmPx >= 4}
								<!-- §7 ease-in: the scaffold's runway, drawn, never demanded. -->
								<div
									class="border-border bg-muted/60 pointer-events-none absolute inset-x-0 top-0 border-b border-dashed"
									style="height:{warmPx}px"
									title="Easing in until {hhmm(nom.s + (block.phases?.warmUpMin ?? 0))}"
								>
									{#if warmPx >= 12 && roomy}
										<span
											class="text-muted-foreground absolute right-2 bottom-0.5 text-[9px] tracking-wide uppercase"
										>
											ease in · {block.phases?.warmUpMin}m
										</span>
									{/if}
								</div>
							{/if}
							{#if showPhases && wrapPx >= 4}
								<!-- §7 landing: the last minutes close the task out. -->
								<div
									class="border-border bg-muted/60 pointer-events-none absolute inset-x-0 bottom-0 border-t border-dashed"
									style="height:{wrapPx}px"
									title="Wrapping up from {hhmm(nom.e - (block.phases?.wrapUpMin ?? 0))}"
								>
									{#if wrapPx >= 12 && roomy}
										<span
											class="text-muted-foreground absolute top-0.5 right-2 text-[9px] tracking-wide uppercase"
										>
											wrap up · {block.phases?.wrapUpMin}m
										</span>
									{/if}
								</div>
							{/if}
							<div class="flex items-center gap-2">
								<span
									class={cn(
										'flex size-6 shrink-0 items-center justify-center rounded-md',
										KIND_CLASS[block.kind]
									)}
								>
									<Icon class="size-3.5" />
								</span>
								<!--
									THE TITLE COMES FIRST, and it is the one thing here that is
									allowed to take the space it needs.

									It used to sit third, `truncate`, behind a `shrink-0` clock — so
									it was the only element in the row permitted to give way, and on
									a phone "12:30 AM–1:15 AM" spent ~95px of a ~250px card to leave
									the title 60 and render "Wi…". That is backwards: a card that
									cannot say WHAT it is has failed, and the one beside it saying
									WHEN is a fact the gutter is already printing on both of its
									edges.
								-->
								<h3
									class={cn(
										'min-w-0 flex-1 truncate text-sm font-medium',
										missed && 'line-through'
									)}
								>
									{block.title}
								</h3>
								<!--
									WHEN, at the precision the card can afford — measured against the
									CARD (`@container` above), never the viewport, because a block's
									width is a share of a lane it may be splitting with others.

									Narrow keeps the duration and drops the rest. Duration is the one
									fact the timeline cannot already tell you: the card's top and
									bottom edges land on the gutter's own labelled rows, so a range
									is the axis said a third time, while "45m" is new information.
									Both forms are rendered and CSS chooses, so this costs no
									measurement and no layout pass.
								-->
								{#if rough}
									<!-- A window never wears a clock time. A start time alone is
									     enough to turn the thing into an errand and cost the
									     enjoyment it exists for (WELLBEING_EVIDENCE §4.2), so this
									     says WHERE in the day it lives and roughly how long it
									     takes, and holds the person to neither end. Narrow drops the
									     part-of-day, not the duration — vertical position on the
									     timeline is already saying "evening". -->
									<span
										class="text-muted-foreground flex shrink-0 items-center gap-1 text-[11px] whitespace-nowrap"
										title="Sometime in this stretch, not at a set time"
									>
										<Hourglass class="size-3" />
										<span class="@min-[20rem]:hidden">{roughDuration(nom.e - nom.s)}</span>
										<span class="hidden @min-[20rem]:inline">
											{windowLabel({ start: nom.s, end: nom.e }, haloSpan(i, block))}
										</span>
									</span>
								{:else}
									<!-- `shrink-0 whitespace-nowrap`, matching the window branch above:
									     the en-dash is a line-break opportunity, so a squeezed column
									     would otherwise wrap "09:00–11:30" onto a second line inside a
									     32px box and push the title out of sight. -->
									<span
										class="text-muted-foreground shrink-0 text-[11px] whitespace-nowrap tabular-nums"
									>
										<span class="@min-[20rem]:hidden">{roughDuration(nom.e - nom.s)}</span>
										<span class="hidden @min-[20rem]:inline">{hhmm(nom.s)}–{hhmm(nom.e)}</span>
									</span>
								{/if}
								{#if src}
									<!-- Which of your calendars this came from — ALWAYS, not only when
									     there is room for prose. Two names ("Work · Personal") mean one
									     real meeting arrived on both feeds and was kept as one block,
									     which is the whole visible payoff of reconciling them.

									     It still gives way before the title does: the title now holds
									     `flex-1`, so it asks for the leftover space outright, while this
									     keeps only `min-w-0` and shrinks by content width — a short
									     "Work" barely moves, a four-calendar label truncates to an
									     ellipsis and then, on the narrowest lanes, to the glyph alone,
									     which still keeps the `title` a hover/long-press away. `min-w-0`
									     is what lets the inner `truncate` engage at all in a flex row. -->
									<span
										class="text-muted-foreground/85 flex min-w-0 items-center gap-1 text-[11px]"
										title={src.title}
									>
										<CalendarDays class="size-3 shrink-0" />
										<span class="truncate">{src.text}</span>
									</span>
								{/if}
								<span class="ml-auto flex shrink-0 items-center gap-1">
									{#if clash}
										{@const label = conflictMarkLabel(clash, !!onResolveConflict)}
										<!-- Two things the day cannot move sit on the same minutes. The
										     blocks still render side by side — that packing is correct and
										     stays — so this adds only the SEMANTICS the layout cannot say:
										     "these two genuinely fight."

										     Glyph-only, and that is the design, not a shortcut: the chips
										     in this row never shrink, so a word here would eat the title
										     of every block in a shared lane — which is exactly the blocks
										     that carry this mark. -->
										{#if onResolveConflict}
											<button
												type="button"
												class={cn(
													CLASH_CHIP,
													'cursor-pointer transition-colors hover:bg-amber-500/30 focus-visible:ring-2 focus-visible:ring-amber-500/50 focus-visible:outline-none'
												)}
												aria-label={label}
												title={label}
												onpointerdown={(e) => e.stopPropagation()}
												onclick={(e) => {
													e.stopPropagation();
													onResolveConflict?.(clash.id);
												}}
											>
												<CalendarClock class="size-3" />
											</button>
										{:else}
											<span class={CLASH_CHIP} role="img" aria-label={label} title={label}>
												<CalendarClock class="size-3" />
											</span>
										{/if}
									{/if}
									{#if kids > 0 && !rough}
										<!-- This block contains others. They are drawn nested on top of
										     it, so its own prose is suppressed; the count says what is
										     in there rather than leaving the silence unexplained.
										     Never on a window container: a count on leisure-register
										     time is exactly the ungated counter §4.1 rules out of the
										     default. -->
										<span
											class="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-[11px] tabular-nums"
											title="{kids} {kids === 1 ? 'thing sits' : 'things sit'} inside this"
										>
											{kids} inside
										</span>
									{/if}
									{#if block.blockedBy}
										<span
											class="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-[11px]"
											title="Waits on {block.blockedBy}"
										>
											waits
										</span>
									{/if}
									{#if block.outcome}
										<!-- A FILLED chip, not a tinted one, and the fill is why. At
										     11px this label owes 4.5:1, and colour is its only
										     difference from "skipped" — there is no icon and the words
										     are the same length. On a 10% accent tint it measured
										     2.89:1 against the block's own kind-tinted ground, which no
										     member of the mark family can fix: the tint pulls the
										     ground toward the label faster than the label can move.
										     `bg-primary text-primary-foreground` now measures 4.90 and
										     is the same pattern the "skipped" branch on the line below
										     already uses. -->
										<span
											class={cn(
												'rounded-full px-2 py-0.5 text-[11px] font-medium',
												missed
													? 'bg-muted text-muted-foreground'
													: 'bg-primary text-primary-foreground'
											)}
										>
											{missed ? 'skipped' : 'done'}
										</span>
									{/if}
									{#if block.interest && block.interest.toLowerCase() !== block.title.toLowerCase()}
										<span
											class="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-[11px] capitalize"
										>
											{block.interest}
										</span>
									{/if}
									{#if onRemove && !fact}
										<button
											type="button"
											class="text-muted-foreground hover:bg-destructive/10 hover:text-destructive pointer-coarse:opacity-100 flex size-5 items-center justify-center rounded opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
											aria-label="Remove {block.title} from this day"
											title="Remove from this day"
											onpointerdown={(e) => e.stopPropagation()}
											onclick={(e) => {
												e.stopPropagation();
												onRemove?.(block);
											}}
										>
											<X class="size-3.5" />
										</button>
									{/if}
								</span>
							</div>
							{#if proseLines >= 1}
								<!-- Clamped to what is left, not to a constant: two lines only
								     where two lines fit, and the paragraph is the first claim on
								     the budget because it is the one that says WHY. -->
								<p
									use:onlyWhenWhole
									class={cn(
										'text-foreground/75 mt-1 text-sm leading-snug',
										// Whole sentence or nothing — see `onlyWhenWhole`. Tapping the
										// block opens the details sheet, which has the full text.
										'invisible data-[fits=true]:visible',
										proseLines >= 2 ? 'line-clamp-2' : 'line-clamp-1'
									)}
								>
									{block.recommendation}
								</p>
								{#if block.activation?.firstStep && proseLines >= 3}
									<!-- The activation scaffold: a tiny first step, shown only when
									     the engine attached one (docs/ATTENTION_STYLE.md) AND the
									     paragraph above has already been paid for. -->
									<p
										use:onlyWhenWhole
										class="text-muted-foreground invisible mt-0.5 line-clamp-1 text-xs italic data-[fits=true]:visible"
									>
										Start small: {block.activation.firstStep}
									</p>
								{/if}
								{#if (block.phases?.warmUpMin || block.phases?.wrapUpMin) && proseLines >= 4}
									<p class="text-muted-foreground mt-0.5 text-[10px]">
										{[
											block.phases.warmUpMin ? `ease in first ${block.phases.warmUpMin}m` : '',
											block.phases.wrapUpMin ? `land the last ${block.phases.wrapUpMin}m` : ''
										]
											.filter(Boolean)
											.join(' · ')}
									</p>
								{/if}
							{/if}
							{#if !imported && interactive && onResize && !fact && !rough}
								<!-- No resize handle on a window. Moving one is fine and stays:
								     it relocates WHERE IN THE DAY the thing lives, which is the
								     affordance §4.2 endorses, and the block still renders as a
								     window afterwards, so Pendi never shows or holds anyone to a
								     start time. Resizing differs in kind — the edge you would be
								     dragging is the halo's rounded guess, not a real end. The
								     editor still changes its length. -->
								<!-- svelte-ignore a11y_no_static_element_interactions -->
								<div
									class="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize"
									onpointerdown={(e) => {
										e.stopPropagation();
										startDrag(e, block, 'resize');
									}}
								></div>
							{/if}
						</article>
					{/each}
				</div>

				{#if onAdd}
					<!-- Hover indicator for the add-rail: a line + time chip at the snapped slot. -->
					{#if railMin != null}
						<div
							class="border-primary-mark/50 pointer-events-none absolute inset-x-0 z-30 border-t border-dashed"
							style="top:{y(railMin)}px"
						>
							<span
								class="bg-primary text-primary-foreground absolute -top-2.5 right-4 flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium tabular-nums"
							>
								<Plus class="size-2.5" />
								{hhmm(railMin)}
							</span>
						</div>
					{/if}
					<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
					<div
						class="hover:bg-primary/10 absolute inset-y-0 right-0 z-30 w-4 cursor-copy rounded-sm transition-colors"
						title="Add an event here (works over busy time too)"
						onpointermove={railMove}
						onpointerleave={() => (railMin = null)}
						onclick={railClick}
					></div>
				{/if}
			</div>

			<!-- Sunrise/sunset + wake/sleep + suggested bedtime/wake markers:
			     dashed lines per mark; labels clustered per row so markers at
			     the same minute sit side by side instead of overlapping. -->
			{#each marks as m (`${m.label}-${m.rest ? 'rec' : m.cutoff ? 'cut' : 'set'}`)}
				<div
					class={cn(
						'pointer-events-none absolute inset-x-0 border-t border-dashed',
						m.sun ? 'border-amber-400/60' : m.rest || m.cutoff ? '' : 'border-foreground/30'
					)}
					style="top:{y(m.min)}px{m.rest
						? '; border-color: color-mix(in oklch, var(--kind-rest) 55%, transparent)'
						: m.cutoff
							? '; border-color: color-mix(in oklch, var(--kind-break) 45%, transparent)'
							: ''}"
				></div>
			{/each}
			<!--
				The one label layer: collision-free rows, BENEATH the blocks.

				It used to sit at `z-10`, above them, and these chips are wide — "Sunset
				6:42 PM", "Last big meal 10:30 PM" — so on a phone they landed squarely
				across block titles and ate the first word of each ("…ading" for Reading,
				"…ase off" for Ease off). Weather and sun times are AMBIENT: they say what
				the day is like around your plans. A block is the plan. Ambient context
				may never obscure the thing it is context for.

				Nothing is lost by going under. Each marker's dashed RULE is drawn
				separately above and still crosses the full width, so the moment in time
				is still marked; only the pill is covered, and only exactly where a card
				sits on it. On the empty stretches — most of the timeline — it reads
				exactly as before.
			-->
			{#each labelRows as row (row.key)}
				<!-- BOUNDED on both edges. `left-0` alone let a row of nowrap chips grow
				     past the timeline: a long marker ("Bedtime 11:00 PM → up 07:00 ·
				     suggested") pushed the whole PAGE ~37px wide on a 390px phone, which
				     is the horizontal body scroll nothing is allowed to cause. The chips
				     shrink and ellipsize instead; each already carries its full text in
				     `title`, and the icon never squashes. -->
				<div
					class="pointer-events-none absolute inset-x-0 z-0 flex items-center gap-1 overflow-hidden"
					style="top:{row.top}px"
				>
					{#each row.items as l, i (`${row.key}-${i}`)}
						{@const Icon = l.Icon}
						<span
							data-slot="timeline-chip"
							class={cn(
								'bg-background/85 flex min-w-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap backdrop-blur-[2px]',
								l.cls
							)}
							style={l.style ?? ''}
							title={l.title}
						>
							<Icon class="size-3 shrink-0" />
							<span class="truncate">{l.text}</span>
						</span>
					{/each}
				</div>
			{/each}

			<!-- Current time line. -->
			{#if showNowLine}
				<!-- The now-line and its 8px dot are graphical objects carrying meaning
				     on their own, so they take the corrected mark rather than the raw
				     accent, which reads 2.72:1 against the page on the default pairing. -->
				<div
					class="border-primary-mark pointer-events-none absolute inset-x-0 z-10 border-t-2"
					style="top:{y(nowMin)}px"
					aria-label="Current time"
				>
					<span class="bg-primary-mark absolute -top-[5px] -left-1 size-2 rounded-full"></span>
				</div>
			{/if}
		</div>
	</div>

	{#if canShowLate}
		<div class="mt-2 flex items-center justify-center gap-2">
			<Button
				variant="ghost"
				size="sm"
				class="h-7 gap-1.5 text-xs"
				onclick={() => (showLate = !showLate)}
			>
				{#if showLate}<ChevronUp class="size-3.5" /> Hide late hours{:else}<ChevronDown
						class="size-3.5"
					/> Show late hours{/if}
			</Button>
			{#if lateWx}
				{@const LateIcon = WX_ICON[lateWx.kind]}
				<!-- Weather hiding after sleep — visible without expanding. -->
				<span class="text-muted-foreground flex items-center gap-1 text-[10px]">
					<LateIcon class="size-3" />
					{lateWx.label}
					{fmtHM(lateWx.startLocal)}–{fmtHM(lateWx.endLocal)}
				</span>
			{/if}
		</div>
	{/if}
{/if}

<style>
	/* A one-shot pulse for a block scrolled to from a recommendation — distinct
	   from the steady "now" ring, and skipped entirely under reduced motion. */
	@media (prefers-reduced-motion: no-preference) {
		.pendi-focus-pulse {
			animation: pendi-focus-pulse 1.2s ease-out 1;
		}
	}
	@keyframes pendi-focus-pulse {
		0% {
			box-shadow: 0 0 0 0 color-mix(in oklch, var(--primary-mark) 55%, transparent);
		}
		70% {
			box-shadow: 0 0 0 10px transparent;
		}
		100% {
			box-shadow: 0 0 0 0 transparent;
		}
	}
</style>
