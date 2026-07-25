<script lang="ts">
	// The availability heatmap: days as columns (x axis on top, three at a view,
	// arrows to page), the day's 24 hours running down as a matrix of 15-minute
	// cells. Two DIFFERENT things are drawn here, and keeping them apart is what
	// makes the graph readable:
	//
	//   · the TINT is how people's days fall out — each person's computed
	//     day-plan gaps (shown only for those who share their free time). It
	//     strengthens with how many of the people here are open then. Ambient
	//     information: nobody did anything to produce it.
	//   · a BAR with someone's face is time they set aside on purpose. Mine is
	//     draggable (avatar at its end, × at its start); everyone else's sits
	//     read-only in its own lane beside it. Someone deciding to make room for
	//     you is the one thing on this graph that took intent, so it never gets
	//     averaged into the wash — it stays a bar, with a face, at full strength.
	//
	// Planned hangouts wash their cells in the accent color underneath. Drag
	// empty space to draw, drag the bar to move it, tap a cell to pin who's free
	// there. Keyboard works too: Enter/Space on a day plants a default evening
	// mark, arrows nudge the bar, Delete clears.
	import type { AvailabilityMark, PublicUser } from '@pendi/types';
	import { getLocalTimeZone, parseDate } from '@internationalized/date';
	import { ChevronLeft, ChevronRight, X } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import Loader from '@pendi/ui/loader';
	import InfoHint from '@pendi/ui/info-hint';
	import AvatarChip from './avatar-chip.svelte';
	import { localDateStr } from '$lib/local-date.js';
	import { formatClock } from '$lib/time-format.js';

	let {
		me,
		others,
		load,
		loadFree,
		save,
		clear,
		version = 0,
		events = []
	}: {
		/** The signed-in user — the one lane that can be drawn, moved and cleared. */
		me: PublicUser;
		/** Everyone else on this surface (the friend, or the circle's members). */
		others: PublicUser[];
		/** Fetch the hand-drawn marks for [from, from+days) — the editable layer
		 *  (my own drives the draggable bar). The page owns the api + scope. */
		load: (from: string, days: number) => Promise<AvailabilityMark[]>;
		/** Fetch each visible person's COMPUTED free time (schedule gaps within
		 *  open hours) for the window — this, and only this, is the tint. Shown
		 *  only for people who share. Omit for a purely manual surface. */
		loadFree?: (from: string, days: number) => Promise<AvailabilityMark[]>;
		save: (mark: { date: string; start: string; end: string }) => Promise<void>;
		clear: (date: string) => Promise<void>;
		/** Bump to refetch (the page's availability.changed live handler). */
		version?: number;
		/** Planned hangouts/meetups — an accent wash under the heat cells. */
		events?: { date: string; start: string; end: string; label: string }[];
	} = $props();

	const DAYS = 3;
	const SNAP = 15; // the interaction grid: 15-minute cells
	const CELLS = 1440 / SNAP; // 96 rows per day
	const ROW_PX = 8; // 96 cells × 8px = a 768px day column
	const DAY_PX = CELLS * ROW_PX;
	// The tint ramps from "someone is free here" to "everyone is". It starts at a
	// FLOOR rather than at zero: in a circle of eight, one person free is 1/8 of
	// the way up the ramp, and a pure proportion would paint them at 4% — a cell
	// you cannot see is the same as a cell that isn't there.
	const ALPHA_MIN = 9;
	const ALPHA_MAX = 30; // a full house mixes ~30% foreground into the cell
	const BAR_X = 14; // where my bar sits inside its day column
	const LANE_X = 34; // the first lane for someone ELSE's drawn mark…
	const LANE_PX = 13; // …and the step between those lanes
	const MAX_LANES = 5; // how many of them fit in a day column before "+N"

	// ── The visible window ────────────────────────────────────────────────────
	const pad = (n: number) => String(n).padStart(2, '0');
	const shiftDay = (iso: string, n: number) => parseDate(iso).add({ days: n }).toString();
	const today = localDateStr();
	let anchor = $state(localDateStr());
	const dates = $derived(Array.from({ length: DAYS }, (_, i) => shiftDay(anchor, i)));
	const dayLabel = (iso: string) => {
		const dt = parseDate(iso).toDate(getLocalTimeZone());
		return {
			weekday: dt.toLocaleDateString('en', { weekday: 'short' }),
			day: dt.toLocaleDateString('en', { month: 'short', day: 'numeric' })
		};
	};
	function page(n: number) {
		anchor = shiftDay(anchor, n);
		hover = null;
		pinned = null;
	}

	// ── Data (fetch on window/version change; optimistic on my edits) ─────────
	// Two layers, kept apart end to end: hand-drawn `marks` (drawn as bars — my
	// own is the draggable one) and computed `free` (each sharing person's
	// schedule gaps, drawn as the tint). Only the chip reads both, and it says
	// which is which.
	let marks = $state<AvailabilityMark[]>([]);
	let free = $state<AvailabilityMark[]>([]);
	// A load that fails is NOT the same as "nobody's free": if we conflate them,
	// a broken backend (e.g. a table that doesn't exist) reads as an empty
	// schedule and the whole surface quietly lies. Track the failure so the UI
	// can say "couldn't load" instead of painting a confident empty matrix.
	let loadFailed = $state(false);
	// An in-flight matrix is not an empty one either. The computed layer is the
	// slow half by a wide margin: the server generates a day plan per person per
	// day, and a cold one waits on a weather call for each (place, date) — a
	// second or more, against about ten milliseconds for the marks. Painting
	// bare columns meanwhile makes the same false promise a failed load does.
	//
	// Each layer records WHICH window its rows describe, so "we have nothing
	// truthful to show for these three days" is a fact rather than a guess.
	// Both must have answered: the marks landing first must not clear the
	// notice while the slow half is still out, which is exactly the moment the
	// graph would otherwise sit there looking like an answer.
	// Both start pending: the fetch effect below runs on mount and immediately
	// settles the computed half when this surface has no computed layer at all.
	let marksPending = $state(true);
	let freePending = $state(true);
	let marksWindow = $state<string | null>(null);
	let freeWindow = $state<string | null>(null);
	const loading = $derived(marksPending || freePending);
	const stale = $derived(marksWindow !== anchor || (loadFree ? freeWindow !== anchor : false));
	let loadSeq = 0; // guards the editable marks (bumped by optimistic edits)
	let freeSeq = 0; // guards the computed layer (independent of my edits)
	$effect(() => {
		const from = anchor;
		void version; // live pokes refetch the same window
		const mine = ++loadSeq;
		marksPending = true;
		void load(from, DAYS).then(
			(rows) => {
				if (mine !== loadSeq) return;
				marks = rows;
				loadFailed = false;
				marksPending = false;
				marksWindow = from;
			},
			() => {
				// Keep the last good view, but flag it so we don't claim "nobody free".
				if (mine !== loadSeq) return;
				loadFailed = true;
				marksPending = false;
				marksWindow = from; // answered, badly — the failure notice takes over
			}
		);
		const mineFree = ++freeSeq;
		if (loadFree) {
			freePending = true;
			void loadFree(from, DAYS).then(
				(rows) => {
					if (mineFree !== freeSeq) return;
					free = rows;
					freePending = false;
					freeWindow = from;
				},
				() => {
					/* computed layer is best-effort; the manual layer still stands */
					if (mineFree !== freeSeq) return;
					freePending = false;
					freeWindow = from;
				}
			);
		} else {
			freePending = false;
		}
	});

	const people = $derived([me, ...others.filter((p) => p.id !== me.id)]);
	const nameOf = (p: PublicUser) => (p.id === me.id ? 'You' : p.name);
	const markOf = (userId: string, date: string) =>
		marks.find((m) => m.user === userId && m.date === date);
	// The two layers stay SEPARATE, and the distinction is the whole point.
	// Computed free time is the shape of someone's day — it belongs in the tint,
	// which is ambient by nature. A hand-drawn mark is someone deciding to make
	// room for you, and folding that into the same wash would gloss over the one
	// thing on this graph that took intent: it would read as one more slightly
	// darker cell. So marks never touch the tint; they get a bar with a face.
	const derivedSegsOf = (userId: string, date: string) =>
		free.filter((m) => m.user === userId && m.date === date);

	// Everyone ELSE who has drawn a mark on this date, each given its own lane
	// beside mine. Only hand-drawn marks earn a bar: computed free time is an
	// inference about someone's day, while a mark is something they said.
	const otherBars = (date: string) => {
		const drawn = people
			.filter((p) => p.id !== me.id)
			.map((user) => ({ user, mark: markOf(user.id, date) }))
			.filter((r): r is { user: PublicUser; mark: AvailabilityMark } => r.mark != null);
		return {
			lanes: drawn.slice(0, MAX_LANES).map((r, i) => ({ ...r, x: LANE_X + i * LANE_PX })),
			overflow: Math.max(0, drawn.length - MAX_LANES)
		};
	};

	const toMin = (v: string) => {
		const [h, m] = v.split(':').map(Number);
		return h * 60 + m;
	};
	const toHHMM = (n: number) => `${pad(Math.floor(n / 60))}:${pad(n % 60)}`;
	const yOf = (min: number) => (min / SNAP) * ROW_PX;
	const snapMin = (min: number) => Math.max(0, Math.min(1440, Math.round(min / SNAP) * SNAP));
	const cellOf = (min: number) => Math.max(0, Math.min(CELLS - 1, Math.floor(min / SNAP)));

	// ── The heatmap: per day, 96 cell alphas folded into contiguous runs ──────
	// The tint answers ONE question — how many people's days are open here — so
	// it reads only the computed layer. Free tint is a foreground mix (never
	// literal white) so every theme reads: alpha climbs from the floor toward
	// full with how many of the people here are free. In a DM that's out of two,
	// so my own open afternoon alone sits low on the ramp and both-of-us-open is
	// full — the "when are we both free" answer, shown not told. I count too:
	// being free myself has to move the tint, or the graph reads as if I'm not
	// even here. Each person is folded into a per-cell boolean FIRST, so two
	// overlapping segments never count them twice.
	type HeatRun = { top: number; height: number; alpha: number };
	const heat = $derived.by(() => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const byDate = new Map<string, HeatRun[]>();
		for (const date of dates) {
			const alphas = new Array<number>(CELLS).fill(0);
			const counts = new Array<number>(CELLS).fill(0);
			for (const p of people) {
				const covered = new Array<boolean>(CELLS).fill(false);
				for (const seg of derivedSegsOf(p.id, date)) {
					const s = cellOf(toMin(seg.start));
					const e = Math.min(CELLS, Math.ceil(toMin(seg.end) / SNAP));
					for (let c = s; c < e; c++) covered[c] = true;
				}
				for (let c = 0; c < CELLS; c++) if (covered[c]) counts[c] += 1;
			}
			for (let c = 0; c < CELLS; c++) {
				if (counts[c] === 0) continue;
				alphas[c] = Math.round(ALPHA_MIN + (counts[c] / people.length) * (ALPHA_MAX - ALPHA_MIN));
			}
			const runs: HeatRun[] = [];
			for (let i = 0; i < CELLS; ) {
				const a = alphas[i];
				let j = i + 1;
				while (j < CELLS && alphas[j] === a) j++;
				if (a > 0) runs.push({ top: i * ROW_PX, height: (j - i) * ROW_PX, alpha: a });
				i = j;
			}
			byDate.set(date, runs);
		}
		return byDate;
	});

	// ── Touch model: long-press to arm, so the page still scrolls ─────────────
	// Mouse/pen gestures begin on pointerdown, as ever. Touch must NOT steal
	// the page scroll (the columns are deliberately not `touch-none`), so a
	// touch only ARMS after a ~300ms long-press held within an ~8px slop: until
	// then nothing is captured or prevented and the browser scrolls normally —
	// the scroll's pointercancel, or a finger drifting past the slop, just
	// clears the timer. When the timer fires (finger still down, still within
	// slop) we capture the pointer and run the exact same draft/move as mouse.
	// `touch-action` can't change mid-gesture, so the non-passive touchmove
	// listener below is what actually suppresses scrolling once armed.
	const LONG_PRESS_MS = 300;
	const SLOP_PX = 8;
	let press: { x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null;
	function cancelPress() {
		if (press) {
			clearTimeout(press.timer);
			press = null;
		}
	}
	function armLater(e: PointerEvent, arm: () => void) {
		cancelPress();
		press = {
			x: e.clientX,
			y: e.clientY,
			timer: setTimeout(() => {
				press = null;
				arm();
			}, LONG_PRESS_MS)
		};
	}
	/** While a long-press is pending: cancel it once the finger drifts. */
	function pressSlop(e: PointerEvent): boolean {
		if (!press) return false;
		if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP_PX) cancelPress();
		return true;
	}
	/** Svelte action: a non-passive touchmove listener that eats scrolling
	 * only while a draft/move gesture is live. */
	function gestureScrollLock(node: HTMLElement) {
		const eat = (ev: TouchEvent) => {
			if (draft || move) ev.preventDefault();
		};
		node.addEventListener('touchmove', eat, { passive: false });
		return { destroy: () => node.removeEventListener('touchmove', eat) };
	}

	// ── Drawing (a vertical drag on empty space; Enter/Space plants a mark) ───
	let draft = $state<{ date: string; a: number; b: number; cell: number } | null>(null);
	function armDraw(el: HTMLElement, pointerId: number, clientY: number, date: string) {
		flushPending();
		const rect = el.getBoundingClientRect();
		const raw = ((clientY - rect.top) / rect.height) * 1440;
		draft = { date, a: snapMin(raw), b: snapMin(raw), cell: cellOf(raw) };
		try {
			el.setPointerCapture(pointerId);
		} catch {
			/* the pointer is already gone */
		}
	}
	function colPointerDown(e: PointerEvent, date: string) {
		const el = e.currentTarget as HTMLElement;
		if (e.pointerType === 'touch') {
			armLater(e, () => armDraw(el, e.pointerId, e.clientY, date));
			return;
		}
		e.preventDefault();
		armDraw(el, e.pointerId, e.clientY, date);
	}
	function colPointerMove(e: PointerEvent, date: string) {
		if (pressSlop(e)) return;
		moveDraw(e);
		trackHover(e, date);
	}
	function moveDraw(e: PointerEvent) {
		if (!draft) return;
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		draft = { ...draft, b: snapMin(((e.clientY - rect.top) / rect.height) * 1440) };
	}
	function colPointerUp(e: PointerEvent, date: string) {
		if (press) {
			// A quick touch tap (lifted before the long-press armed): pin here.
			cancelPress();
			const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
			togglePin(date, cellOf(((e.clientY - rect.top) / rect.height) * 1440));
			return;
		}
		void endDraw();
	}
	async function endDraw() {
		if (!draft) return;
		const start = Math.min(draft.a, draft.b);
		const end = Math.max(draft.a, draft.b);
		const { date, cell } = draft;
		draft = null;
		if (end - start < SNAP) {
			// A tap, not a drawing: pin (or unpin) the who's-free chip here.
			togglePin(date, cell);
			return;
		}
		await commitMark({ date, start: toHHMM(start), end: toHHMM(Math.min(end, 1439)) });
	}
	// Optimistic write + save with a full rollback: the pre-existing mark (if
	// any) is captured BEFORE the write and restored on failure. Invalidate any
	// in-flight fetch first — a slow page-load GET resolving after this would
	// otherwise clobber the freshly drawn bar with stale rows.
	async function commitMark(mark: { date: string; start: string; end: string }) {
		const prev = markOf(me.id, mark.date);
		loadSeq++;
		marks = [
			...marks.filter((m) => !(m.user === me.id && m.date === mark.date)),
			{ user: me.id, ...mark }
		];
		try {
			await save(mark);
		} catch {
			marks = marks.filter((m) => !(m.user === me.id && m.date === mark.date));
			if (prev) marks = [...marks, prev];
			toast.error("Couldn't save that availability.");
		}
	}
	// The non-drag way in: Enter/Space on an unmarked day plants a default
	// evening mark, which the arrow keys can then nudge from the bar.
	function colKeydown(e: KeyboardEvent, date: string) {
		if ((e.key !== 'Enter' && e.key !== ' ') || markOf(me.id, date)) return;
		e.preventDefault();
		void commitMark({ date, start: '18:00', end: '19:00' });
	}
	async function cancelMark(date: string) {
		dropPending(); // a clear supersedes any queued nudge
		loadSeq++; // same stale-read guard as commitMark
		const prev = markOf(me.id, date);
		marks = marks.filter((m) => !(m.user === me.id && m.date === date));
		try {
			await clear(date);
		} catch {
			if (prev) marks = [...marks, prev];
			toast.error("Couldn't clear that.");
		}
	}

	// ── Moving (a drag on MY bar slides the whole window, duration kept) ──────
	let move = $state<{
		date: string;
		dur: number;
		origStart: number;
		curStart: number;
		fromY: number;
	} | null>(null);
	function armMove(
		el: HTMLElement,
		pointerId: number,
		clientY: number,
		date: string,
		m: AvailabilityMark
	) {
		flushPending();
		const s = toMin(m.start);
		const eMin = toMin(m.end) >= 1439 ? 1440 : toMin(m.end); // 23:59 is a full-day cap
		move = { date, dur: Math.max(eMin - s, SNAP), origStart: s, curStart: s, fromY: clientY };
		try {
			el.setPointerCapture(pointerId);
		} catch {
			/* the pointer is already gone */
		}
	}
	function barPointerDown(e: PointerEvent, date: string, m: AvailabilityMark) {
		e.stopPropagation(); // never also start a draw underneath
		const el = e.currentTarget as HTMLElement;
		if (e.pointerType === 'touch') {
			armLater(e, () => armMove(el, e.pointerId, e.clientY, date, m));
			return;
		}
		e.preventDefault();
		armMove(el, e.pointerId, e.clientY, date, m);
	}
	function barPointerMove(e: PointerEvent) {
		if (pressSlop(e)) return;
		moveMove(e);
	}
	function moveMove(e: PointerEvent) {
		if (!move) return;
		const delta = Math.round((((e.clientY - move.fromY) / DAY_PX) * 1440) / SNAP) * SNAP;
		move = { ...move, curStart: Math.max(0, Math.min(1440 - move.dur, move.origStart + delta)) };
	}
	function barPointerUp() {
		if (press) {
			cancelPress(); // a touch tap on the bar is a no-op, as a mouse tap is
			return;
		}
		void endMove();
	}
	async function endMove() {
		if (!move) return;
		const { date, dur, origStart, curStart } = move;
		move = null;
		if (curStart === origStart) return;
		const prev = markOf(me.id, date);
		const mark = { date, start: toHHMM(curStart), end: toHHMM(Math.min(curStart + dur, 1439)) };
		loadSeq++; // the stale-read guard covers moves too
		marks = [
			...marks.filter((m) => !(m.user === me.id && m.date === date)),
			{ user: me.id, ...mark }
		];
		try {
			await save(mark);
		} catch {
			marks = marks.filter((m) => !(m.user === me.id && m.date === date));
			if (prev) marks = [...marks, prev];
			toast.error("Couldn't move that.");
		}
	}

	// ── Keyboard nudges on the bar, folded into one debounced save ────────────
	// Each arrow press moves the mark optimistically; the save flushes ~600ms
	// after the last one (and on blur, unmount, or the start of any pointer
	// gesture) so a held key doesn't fire a request per repeat. `prev` is
	// captured before the FIRST write of a burst so a failed save rolls the
	// whole burst back.
	const NUDGE_SAVE_MS = 600;
	let nudgeTimer: ReturnType<typeof setTimeout> | undefined;
	let pending: {
		mark: { date: string; start: string; end: string };
		prev: AvailabilityMark | undefined;
	} | null = null;
	function queueSave(mark: { date: string; start: string; end: string }) {
		if (pending && pending.mark.date !== mark.date) flushPending();
		const prev = pending ? pending.prev : markOf(me.id, mark.date);
		loadSeq++; // the same stale-read guard as pointer edits
		marks = [
			...marks.filter((m) => !(m.user === me.id && m.date === mark.date)),
			{ user: me.id, ...mark }
		];
		pending = { mark, prev };
		if (nudgeTimer !== undefined) clearTimeout(nudgeTimer);
		nudgeTimer = setTimeout(flushPending, NUDGE_SAVE_MS);
	}
	function flushPending() {
		if (nudgeTimer !== undefined) {
			clearTimeout(nudgeTimer);
			nudgeTimer = undefined;
		}
		const p = pending;
		if (!p) return;
		pending = null;
		void save(p.mark).catch(() => {
			marks = marks.filter((m) => !(m.user === me.id && m.date === p.mark.date));
			if (p.prev) marks = [...marks, p.prev];
			toast.error("Couldn't save that availability.");
		});
	}
	function dropPending() {
		if (nudgeTimer !== undefined) {
			clearTimeout(nudgeTimer);
			nudgeTimer = undefined;
		}
		pending = null;
	}
	$effect(() => () => flushPending()); // never lose a queued nudge on unmount
	function barKeydown(e: KeyboardEvent, date: string, m: AvailabilityMark) {
		if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
			e.preventDefault();
			const step = (e.shiftKey ? 60 : SNAP) * (e.key === 'ArrowUp' ? -1 : 1);
			const s = toMin(m.start);
			const eMin = toMin(m.end) >= 1439 ? 1440 : toMin(m.end);
			const dur = Math.max(eMin - s, SNAP);
			const start = Math.max(0, Math.min(1440 - dur, s + step));
			if (start !== s)
				queueSave({ date, start: toHHMM(start), end: toHHMM(Math.min(start + dur, 1439)) });
		} else if (e.key === 'Delete' || e.key === 'Backspace') {
			e.preventDefault();
			void cancelMark(date);
		}
	}

	// ── The who's-free chip (hover shows it, a tap pins it) ───────────────────
	let hover = $state<{ date: string; cell: number } | null>(null);
	let pinned = $state<{ date: string; cell: number } | null>(null);
	function togglePin(date: string, cell: number) {
		pinned = pinned?.date === date && pinned.cell === cell ? null : { date, cell };
	}
	// A pinned chip dismisses on the next tap anywhere OUTSIDE the matrix
	// (taps inside the columns already toggle or move the pin themselves).
	let matrixEl = $state<HTMLElement | null>(null);
	function dismissPinned(e: PointerEvent) {
		if (pinned && matrixEl && !matrixEl.contains(e.target as Node)) pinned = null;
	}
	function trackHover(e: PointerEvent, date: string) {
		if (draft || move) return;
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const cell = cellOf(((e.clientY - rect.top) / rect.height) * 1440);
		if (hover?.date !== date || hover.cell !== cell) hover = { date, cell };
	}
	const activeCell = $derived(draft || move ? null : (pinned ?? hover));
	const chip = $derived.by(() => {
		if (!activeCell) return null;
		const di = dates.indexOf(activeCell.date);
		if (di === -1) return null;
		const s = activeCell.cell * SNAP;
		const e = s + SNAP;
		// Whoever set time aside here is named FIRST and said out loud — the chip
		// is where the tint's ambiguity gets resolved, so "they made time for
		// this" must not arrive looking like "their calendar happens to be empty".
		const spans = (seg: { start: string; end: string }) =>
			toMin(seg.start) < e && toMin(seg.end) > s;
		const marked = people.filter((p) => {
			const m = markOf(p.id, activeCell.date);
			return m != null && spans(m);
		});
		const open = people.filter(
			(p) => !marked.includes(p) && derivedSegsOf(p.id, activeCell.date).some(spans)
		);
		const names = [...marked.map((p) => `${nameOf(p)} made time`), ...open.map((p) => nameOf(p))];
		const ev = events.find(
			(x) => x.date === activeCell.date && toMin(x.start) < e && toMin(x.end) > s
		);
		// "Nobody free then" is a claim, and it can only be made once the answer
		// is in. While the computed layer is still coming, say so instead.
		const who = names.length
			? names.join(', ')
			: freePending
				? "Still working out who's free…"
				: 'Nobody free then';
		return {
			di,
			top: Math.max(4, Math.min(activeCell.cell * ROW_PX + 10, DAY_PX - 36)),
			text:
				`${formatClock(toHHMM(s))}–${formatClock(toHHMM(Math.min(e, 1439)))} · ` +
				who +
				(ev ? ` · ${ev.label}` : '')
		};
	});
	const chipX = (di: number) =>
		di === 0 ? 'left:6px' : di === DAYS - 1 ? 'right:6px' : 'left:50%;transform:translateX(-50%)';

	// Marks carry their own label (each bar is named), but a TINT is invisible to
	// a screen reader with nothing to hang a label on — so the computed layer is
	// written out per visible day.
	const daySummary = (date: string) => {
		const l = dayLabel(date);
		const derived = people
			.filter((p) => free.some((f) => f.user === p.id && f.date === date))
			.map(nameOf);
		return `${l.weekday} ${l.day}. Free in their day: ${
			derived.length ? derived.join(', ') : freePending ? 'still loading' : 'nobody sharing'
		}.`;
	};

	// The placeholder bands, in the same minute space as everything else. They
	// sit over the waking part of the day only because a column pulsing at 3am
	// looks broken, and they are staggered so the column breathes rather than
	// blinking as one slab.
	const SKELETON = [
		{ from: 7 * 60, to: 9 * 60, delay: 0 },
		{ from: 10 * 60, to: 13 * 60, delay: 120 },
		{ from: 14 * 60, to: 16 * 60, delay: 240 },
		{ from: 17 * 60, to: 21 * 60, delay: 360 }
	].map(({ from, to, delay }) => ({
		top: (from / SNAP) * ROW_PX,
		height: ((to - from) / SNAP) * ROW_PX,
		delay
	}));

	const HOURS = [0, 3, 6, 9, 12, 15, 18, 21];
	const HOUR_LINES = Array.from({ length: 23 }, (_, i) => i + 1);
</script>

<svelte:window onpointerdowncapture={dismissPinned} />

<div class="select-none">
	<!-- X axis on top: the visible days, with paging arrows and the how-to ⓘ. -->
	<div class="mb-1 flex items-center gap-1">
		<Button
			variant="ghost"
			size="icon"
			aria-label="Earlier days"
			class="size-8 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
			onclick={() => page(-DAYS)}
		>
			<ChevronLeft class="size-4" />
		</Button>
		<div class="grid flex-1 grid-cols-3 gap-px pl-10">
			{#each dates as date (date)}
				{@const l = dayLabel(date)}
				<div class="text-center">
					<p class="text-xs font-medium {date === today ? 'text-primary' : ''}">{l.weekday}</p>
					<p class="text-[11px] text-muted-foreground">{l.day}</p>
				</div>
			{/each}
		</div>
		<Button
			variant="ghost"
			size="icon"
			aria-label="Later days"
			class="size-8 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
			onclick={() => page(DAYS)}
		>
			<ChevronRight class="size-4" />
		</Button>
		<InfoHint side="bottom" align="end" label="How the availability graph works">
			<ul class="list-disc space-y-1 pl-4">
				<li>The tint is open time in people's days: stronger means more of you are open.</li>
				<li>It comes from each person's day plan, shared with the switch above.</li>
				<li>A bar with someone's face is time they set aside on purpose.</li>
				<li>Drag on a day to set aside time of your own; on touch, press and hold first.</li>
				<li>Drag your bar to move it; × clears the day.</li>
				<li>With a keyboard: Enter plants a mark, arrows nudge it, Delete clears.</li>
			</ul>
		</InfoHint>
	</div>

	<!-- Three states the matrix must never conflate: still working, couldn't
	     load, and genuinely nobody free. The first two both look exactly like
	     the third if left unsaid.
	     The failure sits IN FLOW because it persists and the view under it is
	     real (the last good one), so it deserves the room. "Still working" is
	     transient and floats over the columns instead: in flow it pushed the
	     whole graph down and let it snap back the moment the answer arrived —
	     a jump on every load, to say something that is about to stop being
	     true. There is nothing under it worth seeing yet anyway. -->
	{#if loadFailed}
		<p
			class="mb-1 rounded-lg bg-muted/60 px-2.5 py-1.5 text-center text-xs text-muted-foreground"
			role="status"
		>
			Couldn't load availability just now. This shows the last view, not who's free.
		</p>
	{/if}

	<div class="flex">
		<!-- Hour gutter -->
		<div class="relative w-10 shrink-0" style="height:{DAY_PX}px">
			{#each HOURS as h (h)}
				<span
					class="absolute right-1.5 -translate-y-1/2 text-[10px] tabular-nums text-muted-foreground"
					style="top:{yOf(h * 60)}px"
				>
					{formatClock(`${pad(h)}:00`)}
				</span>
			{/each}
		</div>

		<!-- Day columns -->
		<div
			bind:this={matrixEl}
			use:gestureScrollLock
			class="relative grid flex-1 grid-cols-3 overflow-hidden rounded-xl border"
		>
			{#each dates as date, di (date)}
				{@const runs = heat.get(date) ?? []}
				{@const dayEvents = events.filter((x) => x.date === date)}
				{@const myM = markOf(me.id, date)}
				{@const theirs = otherBars(date)}
				{@const mv = move?.date === date ? move : null}
				<div
					role="button"
					tabindex="0"
					aria-label="Drag to mark when you're free on {date}"
					class="relative focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary focus-visible:outline-none {di >
					0
						? 'border-l'
						: ''} {date === today ? 'bg-primary/[0.03]' : ''}"
					style="height:{DAY_PX}px; cursor: crosshair"
					onpointerdown={(e) => colPointerDown(e, date)}
					onpointermove={(e) => colPointerMove(e, date)}
					onpointerup={(e) => colPointerUp(e, date)}
					onpointercancel={() => {
						cancelPress();
						draft = null;
					}}
					onpointerleave={() => (hover = null)}
					onkeydown={(e) => colKeydown(e, date)}
				>
					<!-- Hour gridlines: firmer every 3h, faint every hour -->
					{#each HOUR_LINES as h (h)}
						<div
							class="pointer-events-none absolute inset-x-0 border-t {h % 3 === 0
								? 'border-border/50'
								: 'border-border/20'}"
							style="top:{yOf(h * 60)}px"
						></div>
					{/each}

					<!-- Planned hangouts: the accent wash UNDER the free tint -->
					{#each dayEvents as ev, i (i)}
						{@const top = yOf(Math.max(0, toMin(ev.start)))}
						{@const h = yOf(Math.min(1440, toMin(ev.end))) - top}
						{#if h > 0}
							<div
								class="pointer-events-none absolute inset-x-0"
								style="top:{top}px; height:{h}px; background:color-mix(in oklch, var(--primary) 22%, transparent)"
							></div>
						{/if}
					{/each}

					<!-- Nothing truthful to draw for this window yet: pulse where the
					     tint will land rather than leave the day looking answered. The
					     shapes are arbitrary on purpose — a placeholder that guessed at
					     waking hours would be read as an answer. -->
					{#if loading && stale}
						{#each SKELETON as band (band.top)}
							<div
								class="pointer-events-none absolute inset-x-1 animate-pulse rounded-sm bg-muted-foreground/15"
								style="top:{band.top}px; height:{band.height}px; animation-delay:{band.delay}ms"
							></div>
						{/each}
					{/if}

					<!-- The heatmap: contiguous same-count runs, not 96 nodes -->
					{#each runs as run (run.top)}
						<div
							class="pointer-events-none absolute inset-x-0"
							style="top:{run.top}px; height:{run.height}px; background:color-mix(in oklch, var(--foreground) {run.alpha}%, transparent)"
						></div>
					{/each}

					<!-- Everyone else's drawn marks: one read-only bar per person, their
					     face at its end. `pointer-events-none` throughout, so the column
					     underneath still draws, hovers and pins straight through them. -->
					{#each theirs.lanes as lane (lane.user.id)}
						{@const top = yOf(toMin(lane.mark.start))}
						{@const h = Math.max(yOf(toMin(lane.mark.end)) - top, 8)}
						<div
							role="img"
							aria-label="{lane.user.name} marked free {formatClock(lane.mark.start)}–{formatClock(
								lane.mark.end
							)} on {date}"
							class="pointer-events-none absolute z-10 w-4 -translate-x-1/2"
							style="left:{lane.x}px; top:{top}px; height:{h}px"
						>
							<div
								class="absolute inset-y-0 left-1/2 w-1 -translate-x-1/2 rounded-full bg-foreground/75"
							></div>
							<span class="absolute left-1/2 -translate-x-1/2 -translate-y-1/2" style="top:{h}px">
								<AvatarChip user={lane.user} class="size-5 ring-2 ring-background" />
							</span>
						</div>
					{/each}
					{#if theirs.overflow}
						<span
							class="pointer-events-none absolute z-10 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
							style="left:{LANE_X + MAX_LANES * LANE_PX}px; top:4px"
						>
							+{theirs.overflow}
						</span>
					{/if}

					<!-- My bar: dragging it moves the whole window; arrows nudge it. The
					     × and avatar sit at its ends but render as SIBLINGS so no
					     interactive element nests inside the bar's button. -->
					{#if myM && draft?.date !== date}
						{@const sMin = mv ? mv.curStart : toMin(myM.start)}
						{@const eMin = mv ? mv.curStart + mv.dur : toMin(myM.end)}
						{@const top = yOf(sMin)}
						{@const h = Math.max(yOf(eMin) - top, 8)}
						<div
							role="button"
							tabindex="0"
							aria-label="Move your availability on {date}"
							class="absolute z-10 w-4 -translate-x-1/2 cursor-grab rounded-full focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none active:cursor-grabbing"
							style="left:{BAR_X}px; top:{top}px; height:{h}px"
							onpointerdown={(e) => barPointerDown(e, date, myM)}
							onpointermove={barPointerMove}
							onpointerup={barPointerUp}
							onpointercancel={() => {
								cancelPress();
								move = null;
							}}
							onkeydown={(e) => barKeydown(e, date, myM)}
							onblur={flushPending}
						>
							<div
								class="absolute inset-y-0 left-1/2 w-1 -translate-x-1/2 rounded-full bg-primary"
							></div>
						</div>
						<button
							type="button"
							aria-label="Clear your availability on {date}"
							class="absolute z-10 flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-sm transition-colors before:absolute before:-inset-1.5 hover:text-destructive focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
							style="left:{BAR_X}px; top:{top}px"
							onpointerdown={(e) => e.stopPropagation()}
							onclick={() => void cancelMark(date)}
						>
							<X class="size-3.5" />
						</button>
						<span
							role="presentation"
							class="absolute z-10 -translate-x-1/2 -translate-y-1/2"
							style="left:{BAR_X}px; top:{top + h}px"
							onpointerdown={(e) => e.stopPropagation()}
						>
							<AvatarChip user={me} class="size-5 ring-2 ring-background" />
						</span>
						{#if mv}
							<p
								class="pointer-events-none absolute inset-x-0 z-10 -translate-y-full text-center text-[10px] font-medium text-primary"
								style="top:{top}px"
							>
								{formatClock(toHHMM(sMin))}–{formatClock(toHHMM(Math.min(eMin, 1439)))}
							</p>
						{/if}
					{/if}

					<!-- The in-progress drawing. -->
					{#if draft && draft.date === date}
						{@const top = yOf(Math.min(draft.a, draft.b))}
						{@const h = Math.max(yOf(Math.abs(draft.b - draft.a)), 4)}
						<div
							class="pointer-events-none absolute z-10 w-1 -translate-x-1/2 rounded-full bg-primary/60"
							style="left:{BAR_X}px; top:{top}px; height:{h}px"
						></div>
						<p
							class="pointer-events-none absolute inset-x-0 -translate-y-full text-center text-[10px] font-medium text-primary"
							style="top:{top}px"
						>
							{formatClock(toHHMM(Math.min(draft.a, draft.b)))}–{formatClock(
								toHHMM(Math.max(draft.a, draft.b))
							)}
						</p>
					{/if}
				</div>
			{/each}

			<!-- Still working: floats over the columns it is about, so the graph
			     never moves when the answer arrives. Pointer-transparent, so a
			     drag started over it still draws on the day underneath. -->
			{#if loading && stale && !loadFailed}
				<p
					class="pointer-events-none absolute top-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border bg-popover/95 px-3 py-1.5 text-xs text-muted-foreground shadow-sm"
					role="status"
				>
					<Loader size="sm" />
					Working out when everyone's free…
				</p>
			{/if}

			<!-- The who's-free chip: hover shows it, a tap pins it, clamped inside. -->
			{#if chip}
				<div
					class="pointer-events-none absolute z-20 max-w-[70%] rounded-md border bg-popover px-2 py-1 text-[11px] leading-snug text-popover-foreground shadow-md"
					style="top:{chip.top}px;{chipX(chip.di)}"
				>
					{chip.text}
				</div>
			{/if}
		</div>
	</div>

	<!-- The same answer in words, for anyone who can't read a tint. -->
	<div class="sr-only" role="status">
		{#each dates as date (date)}
			<p>{daySummary(date)}</p>
		{/each}
	</div>
</div>
