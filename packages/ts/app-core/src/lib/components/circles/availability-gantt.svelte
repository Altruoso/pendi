<script lang="ts">
	// The availability heatmap: three days as columns, each day's 24 hours running
	// down as 15-minute cells. DESIGN.md §"A worked example: the availability
	// graph" is the calibration of record for the geometry below.
	//
	// TWO layers, and never one: the TINT is computed day-plan gaps, ambient
	// information nobody did anything to produce; a BAR with a face is time
	// somebody set aside on purpose. Averaging the second into the first would
	// gloss over the only thing on this graph that took intent, so marks never
	// touch the tint. The gestures the ⓘ hint lists are the contract with the
	// user; that hint, not this header, is where they are described.
	import { mergeClockWindows } from '@pendi/types';
	import type {
		AvailabilityMark,
		ClockWindow,
		PublicUser,
		SaveAvailabilityMarkRequest,
		SavedAvailabilityMark
	} from '@pendi/types';
	import { getLocalTimeZone, parseDate } from '@internationalized/date';
	import { ChevronLeft, ChevronRight, Eraser, X } from '@lucide/svelte';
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
		remove,
		clear,
		version = 0,
		events = []
	}: {
		/** The signed-in user — the one lane that can be drawn, moved and cleared. */
		me: PublicUser;
		others: PublicUser[];
		/** The hand-drawn layer for [from, from+days). `SavedAvailabilityMark`, not
		 *  `AvailabilityMark`: every row here was persisted and so is addressable,
		 *  and a bar the user can see but cannot delete is what the weaker type
		 *  would buy. */
		load: (from: string, days: number) => Promise<SavedAvailabilityMark[]>;
		/** Each visible person's COMPUTED free time — this, and only this, is the
		 *  tint. Omit for a purely manual surface. */
		loadFree?: (from: string, days: number) => Promise<AvailabilityMark[]>;
		/** Draw ONE window. An absent `id` ADDS one to the date; a present `id`
		 *  re-draws that window, and sending it is the whole difference between
		 *  moving a bar and stacking a second one where it used to be, because the
		 *  server merges whatever it is given into the date's other windows.
		 *
		 *  Resolves to the date's windows after that merge, or `null` from a server
		 *  that does not hand the day back — in which case re-read the date rather
		 *  than leave a guess standing as the truth. */
		save: (mark: SaveAvailabilityMarkRequest) => Promise<SavedAvailabilityMark[] | null>;
		/** Idempotent server-side: an id naming nothing is a no-op, not an error. */
		remove: (id: string) => Promise<void>;
		clear: (date: string) => Promise<void>;
		/** Bump to refetch (the page's availability.changed live handler). */
		version?: number;
		events?: { date: string; start: string; end: string; label: string }[];
	} = $props();

	const DAYS = 3;
	const SNAP = 15; // the interaction grid: 15-minute cells
	const CELLS = 1440 / SNAP; // 96 rows per day
	const ROW_PX = 8; // 96 cells × 8px = a 768px day column
	const DAY_PX = CELLS * ROW_PX;
	// A FLOOR, not zero: in a circle of eight a pure proportion paints one free
	// person at 4%, and a cell you cannot see is a cell that isn't there.
	const ALPHA_MIN = 9;
	const ALPHA_MAX = 30;
	const BAR_X = 14;
	const LANE_X = BAR_X + 20;
	const LANE_PX = 13;
	const MAX_LANES = 5;
	// Below this the face stops being a resize grip and becomes a second place to
	// grab the MOVE, because the body left above it (`h − GRIP_PX/2`) has run out.
	// A grip that swallowed a short bar would take the move away instead.
	const RESIZE_MIN_PX = 48;
	const GRIP_PX = 22;
	// The × deliberately shares the first OTHER person's lane rather than the
	// bar's own column: a 24px button on a 16px column swallows the 8px bar a
	// 15-minute window draws, and it cannot be nudged clear vertically either
	// because the next window may start 8px away. One name, not two that happen to
	// agree — written as its own `BAR_X + 20` the two drifted into looking
	// independent while being identical.
	const X_LANE = LANE_X;
	const X_HALF = 12;
	/** Clamped off the column's top edge, so a window starting at midnight still
	 *  shows a whole ×. */
	const xAt = (top: number) => Math.max(top, X_HALF);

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

	// A mark of mine can be in `marks` before it exists on the server — that is
	// the optimistic paint — and such a window has NO id, which is exactly what an
	// absent id means (`AvailabilityMark.id`). Nothing reads an id off a rendered
	// bar for that reason: the write path looks the window up by its BOUNDS,
	// inside a job that runs after the previous write settled the date.
	let marks = $state<AvailabilityMark[]>([]);
	let free = $state<AvailabilityMark[]>([]);
	// Neither a failed load nor an in-flight one is "nobody's free", and both look
	// exactly like it if left unsaid — a broken backend would read as an empty
	// schedule and the surface would quietly lie. The computed layer is the slow
	// half by a wide margin (a day plan per person per day, cold ones waiting on a
	// weather call), so the marks landing first must not clear the notice while it
	// is still out. Each layer records WHICH window its rows describe, so "nothing
	// truthful to show for these three days" is a fact rather than a guess.
	let loadFailed = $state(false);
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
				// A load is a server answer too, so it is where these days' ids come
				// from until a write of mine replaces them (see `canonical`).
				for (let i = 0; i < DAYS; i++) {
					const d = shiftDay(from, i);
					canonical.set(
						d,
						rows.filter((m) => m.user === me.id && m.date === d)
					);
				}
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
	// Earliest first. The server re-merges a date on every write, so these normally
	// arrive disjoint — but two tabs writing one date are not serialized, so a read
	// can catch an overlap and nothing here may divide by disjointness. Overlapping
	// bars simply draw over one another until the next write settles the date.
	const windowsOf = (userId: string, date: string) =>
		marks
			.filter((m) => m.user === userId && m.date === date)
			.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
	const myWindows = (date: string) => windowsOf(me.id, date);
	const derivedSegsOf = (userId: string, date: string) =>
		free.filter((m) => m.user === userId && m.date === date);

	// A lane is a PERSON, not a window, so somebody's morning and their evening
	// stack in the same column and stay legible as theirs.
	const otherBars = (date: string) => {
		const drawn = people
			.filter((p) => p.id !== me.id)
			.map((user) => ({ user, windows: windowsOf(user.id, date) }))
			.filter((r) => r.windows.length > 0);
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
	/** A window's end in minutes, reading the 23:59 cap as the end of the day —
	 *  "HH:MM" cannot say 24:00, so a window drawn to midnight is stored one
	 *  minute short and must not read back as one minute short. */
	const endMinOf = (m: { end: string }) => (toMin(m.end) >= 1439 ? 1440 : toMin(m.end));
	const yOf = (min: number) => (min / SNAP) * ROW_PX;
	/** Where a window's bar sits, floored at one row so the shortest window the
	 *  grid can hold is still a bar. ONE definition, used both to lay the bar out
	 *  and to decide which window the pointer is over: two of those drifting apart
	 *  is a × that answers for a different bar than the one under the cursor. */
	const barBox = (m: { start: string; end: string }) => {
		const top = yOf(toMin(m.start));
		return { top, h: Math.max(yOf(endMinOf(m)) - top, ROW_PX) };
	};
	const snapMin = (min: number) => Math.max(0, Math.min(1440, Math.round(min / SNAP) * SNAP));
	const cellOf = (min: number) => Math.max(0, Math.min(CELLS - 1, Math.floor(min / SNAP)));

	// A foreground mix rather than literal white, so every theme reads. I count
	// among `people`: being free myself has to move the tint, or the graph reads as
	// if I am not here. Each person folds into a per-cell BOOLEAN first, so two
	// overlapping segments of theirs never count them twice.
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

	// Touch must NOT steal the page scroll, so a touch gesture only ARMS after a
	// long-press held within the slop; until then nothing is captured or prevented
	// and the browser scrolls normally. Mouse and pen still begin on pointerdown.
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
	/** True while a long-press is still pending, which is every caller's signal to
	 *  do nothing yet. Drifting past the slop cancels it. */
	function pressSlop(e: PointerEvent): boolean {
		if (!press) return false;
		if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP_PX) cancelPress();
		return true;
	}
	/** `touch-action` cannot change mid-gesture, so this non-passive listener is
	 *  what actually suppresses scrolling once a gesture has armed. */
	function gestureScrollLock(node: HTMLElement) {
		const eat = (ev: TouchEvent) => {
			if (draft || grab) ev.preventDefault();
		};
		node.addEventListener('touchmove', eat, { passive: false });
		return { destroy: () => node.removeEventListener('touchmove', eat) };
	}

	// Every edit to MY windows lands here, and SERIALIZED is not tidiness. The
	// server re-merges the whole date from a read in an earlier round trip: the
	// write is atomic but NOT isolated, so two of my writes to one date in flight
	// together each compute against the other's pre-write snapshot and one is
	// silently undone. Serializing also hands every job a settled day to read,
	// which is what lets a gesture find its window by the BOUNDS it grabbed — an
	// optimistic window has no id, and an id-less edit is a CREATE that the server
	// merges with where the bar used to be.
	let queue: Promise<void> = Promise.resolve();
	function run(job: () => Promise<void>): Promise<void> {
		const next = queue.then(job, job);
		queue = next.then(
			() => {},
			() => {}
		);
		return next;
	}

	/** Replace MY windows on one date, leaving everyone else's alone. */
	function setMine(date: string, rows: readonly AvailabilityMark[]) {
		marks = [...marks.filter((m) => !(m.user === me.id && m.date === date)), ...rows];
	}

	// The day the SERVER last described, per date. Real ids live only here: a
	// painted window has none, so an edit BEGINNING on one — a nudge onto a bar
	// the nudge before it merged — would have nothing to address and land as a
	// create, stacking onto what it meant to move.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const canonical = new Map<string, AvailabilityMark[]>();
	/** Land the server's answer for a date, with ONE exception on the rendering
	 *  half: a keyboard burst has already painted past this answer, so re-landing
	 *  it bare would snap the focused bar back for the rest of the burst. The ids
	 *  still come from the server untouched; only the pixels stay with the burst,
	 *  and only while its window can still be FOUND in what the server described —
	 *  a burst that cannot be placed is one whose paint would be a guess. */
	function landDay(date: string, rows: readonly AvailabilityMark[]) {
		const day = rows.filter((m) => m.user === me.id && m.date === date);
		canonical.set(date, day);
		setMine(date, day);
		if (pending && pending.date === date) {
			const held = pickAt(day, pending.at);
			if (held) setMine(date, mergedDay(date, day, pending.next, held));
		}
	}

	/** The window a gesture grabbed, found by where it was when it started:
	 *  exactly, or else the window that CONTAINS those bounds because a write in
	 *  between merged it into a wider one — that wider bar is the one the user is
	 *  holding, so it is the one to re-draw. */
	function pickAt(day: readonly AvailabilityMark[], at: ClockWindow) {
		return (
			day.find((m) => m.start === at.start && m.end === at.end) ??
			day.find((m) => m.start <= at.start && m.end >= at.end)
		);
	}

	/** My day as it will look once `next` is drawn — the same `mergeClockWindows`
	 *  the server runs, so the bar the user let go of lands where it will stay. A
	 *  window whose bounds survive the merge keeps its id, exactly as the server
	 *  keeps it; every other window in the result does not exist yet, and an absent
	 *  id is how this shape says "not addressable" (`AvailabilityMark.id`). */
	function mergedDay(
		date: string,
		base: readonly AvailabilityMark[],
		next: ClockWindow,
		from?: AvailabilityMark
	): AvailabilityMark[] {
		const rest = base.filter((m) => m !== from);
		return mergeClockWindows([...rest, next]).map((w) => ({
			id: rest.find((m) => m.start === w.start && m.end === w.end)?.id,
			user: me.id,
			date,
			start: w.start,
			end: w.end
		}));
	}

	/** A server that answers without the merged day leaves a guess standing whose
	 *  windows have no ids, and a window with no id cannot be deleted — so re-read
	 *  the one date rather than live with it. */
	async function settle(date: string, day: SavedAvailabilityMark[] | null) {
		if (day) {
			landDay(date, day);
			return;
		}
		try {
			landDay(date, await load(date, 1));
		} catch {
			/* keep the paint standing; the next load or live poke corrects it */
		}
	}

	/**
	 * Draw one window. `at` is where the window being re-drawn was when the gesture
	 * began — absent for a brand new one, which is why a drag on empty space ADDS
	 * rather than replaces the day. Its id is what makes an edit an edit: omitted,
	 * a move comes back as one long bar from the old start to the new end.
	 */
	function writeWindow(date: string, next: ClockWindow, at?: ClockWindow): Promise<void> {
		// So this job opens on a settled day. Pointer gestures already flush when
		// they arm; this covers the keyboard's add, which has no arming step.
		void flushPending();
		return run(async () => {
			const base = myWindows(date);
			const from = at ? pickAt(base, at) : undefined;
			loadSeq++; // a page-load GET still in flight must not clobber this
			setMine(date, mergedDay(date, base, next, from));
			try {
				await settle(date, await save({ id: from?.id, date, start: next.start, end: next.end }));
			} catch {
				setMine(date, base);
				toast.error("Couldn't save that availability.");
			}
		});
	}

	/** The id is read INSIDE the job, after everything queued ahead of it has said
	 *  what the date now holds: a window moved a moment ago carries a NEW id (the
	 *  server re-creates a row whose bounds changed), and a delete addressed to an
	 *  id that names nothing is a silent no-op — the × would just look broken. */
	function removeWindow(date: string, at: ClockWindow): Promise<void> {
		void flushPending(); // a queued nudge lands first: it is what gives this
		// window the id this job is about to look up
		return run(async () => {
			const base = myWindows(date);
			const target = pickAt(base, at);
			if (!target) return; // already gone — which is what was asked for
			if (!target.id) {
				toast.error("Couldn't remove that just now.");
				return;
			}
			const left = base.filter((m) => m !== target);
			loadSeq++;
			setMine(date, left);
			try {
				await remove(target.id);
				// The day the server describes has to lose the row too, or an id naming
				// a deleted window could still be handed to a later edit.
				canonical.set(date, left);
			} catch {
				setMine(date, base);
				toast.error("Couldn't remove that.");
			}
		});
	}

	function clearDay(date: string): Promise<void> {
		dropPending(); // a clear supersedes any queued nudge
		return run(async () => {
			const base = myWindows(date);
			loadSeq++;
			setMine(date, []);
			try {
				await clear(date);
				canonical.set(date, []); // same reason as the per-window delete
			} catch {
				setMine(date, base);
				toast.error("Couldn't clear that.");
			}
		});
	}

	let draft = $state<{ date: string; a: number; b: number; cell: number } | null>(null);
	function armDraw(el: HTMLElement, pointerId: number, clientY: number, date: string) {
		void flushPending();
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
		// For the gesture whose bar went away under it, so the release landed on the
		// day instead. Without this the edit is silently dropped AND `grab` stays
		// set, which freezes the hover chip and leaves `gestureScrollLock` eating
		// touch-scrolls over the whole matrix.
		void endGrab();
	}
	async function endDraw() {
		if (!draft) return;
		const start = Math.min(draft.a, draft.b);
		const end = Math.max(draft.a, draft.b);
		const { date, cell } = draft;
		draft = null;
		if (end - start < SNAP) {
			// A tap, not a drawing.
			togglePin(date, cell);
			return;
		}
		// No `at`, so this is a NEW window.
		await writeWindow(date, { start: toHHMM(start), end: toHHMM(Math.min(end, 1439)) });
	}
	// The first hour still free from 18:00 on, wrapping past midnight — the
	// keyboard's equivalent of a drag.
	//
	// TWO passes, and the first treats merely TOUCHING as occupied: the merge folds
	// touching windows together, so an hour picked flush against 18:00–19:00 comes
	// back as 18:00–20:00 and the keyboard could only ever grow one block, never
	// make the second window a drag can make. The second pass takes a mergeable
	// hour anyway, because extending a block still beats a key that does nothing.
	function plantSlot(date: string): ClockWindow | null {
		const mine = myWindows(date);
		const hours = Array.from({ length: 24 }, (_, i) => {
			const s = ((18 + i) % 24) * 60;
			return { s, e: Math.min(s + 60, 1439) };
		});
		const slot =
			hours.find(({ s, e }) => !mine.some((m) => toMin(m.start) <= e && endMinOf(m) >= s)) ??
			hours.find(({ s, e }) => !mine.some((m) => toMin(m.start) < e && endMinOf(m) > s));
		return slot ? { start: toHHMM(slot.s), end: toHHMM(slot.e) } : null;
	}
	function colKeydown(e: KeyboardEvent, date: string) {
		// My bars and their ×s live INSIDE this column, so their keys bubble here:
		// without this, Enter on a bar — or on the × that just removed one — would
		// also plant a window, every time.
		if (e.target !== e.currentTarget) return;
		if (e.key !== 'Enter' && e.key !== ' ') return;
		e.preventDefault();
		const slot = plantSlot(date);
		if (slot) void writeWindow(date, slot);
	}

	// The window's bounds at grab time travel with the gesture as `at`, which is
	// how the write finds which window it is re-drawing.
	let grab = $state<{
		kind: 'move' | 'resize';
		date: string;
		at: ClockWindow;
		start: number; // the window's start in minutes — a resize never moves it
		dur: number;
		cur: number; // a move's new start; a resize's new end
		fromY: number;
	} | null>(null);
	function armGrab(
		el: HTMLElement,
		pointerId: number,
		clientY: number,
		kind: 'move' | 'resize',
		date: string,
		m: AvailabilityMark
	) {
		void flushPending();
		const s = toMin(m.start);
		const eMin = endMinOf(m);
		grab = {
			kind,
			date,
			at: { start: m.start, end: m.end },
			start: s,
			dur: Math.max(eMin - s, SNAP),
			cur: kind === 'move' ? s : eMin,
			fromY: clientY
		};
		try {
			el.setPointerCapture(pointerId);
		} catch {
			/* the pointer is already gone */
		}
	}
	function barPointerDown(
		e: PointerEvent,
		kind: 'move' | 'resize',
		date: string,
		m: AvailabilityMark
	) {
		e.stopPropagation(); // never also start a draw underneath
		const el = e.currentTarget as HTMLElement;
		if (e.pointerType === 'touch') {
			armLater(e, () => armGrab(el, e.pointerId, e.clientY, kind, date, m));
			return;
		}
		e.preventDefault();
		armGrab(el, e.pointerId, e.clientY, kind, date, m);
	}
	function barPointerMove(e: PointerEvent) {
		if (pressSlop(e)) return;
		moveGrab(e);
	}
	function moveGrab(e: PointerEvent) {
		if (!grab) return;
		const delta = Math.round((((e.clientY - grab.fromY) / DAY_PX) * 1440) / SNAP) * SNAP;
		const cur =
			grab.kind === 'move'
				? Math.max(0, Math.min(1440 - grab.dur, grab.start + delta))
				: // A resize can shorten the window to one cell but never past its
					// own start: a zero-width window covers nothing, and the server
					// refuses it rather than reading it as "delete this".
					Math.max(grab.start + SNAP, Math.min(1440, grab.start + grab.dur + delta));
		grab = { ...grab, cur };
	}
	function barPointerUp(date: string, w: AvailabilityMark) {
		if (press) {
			// Touch has no hover, so a tap is how a finger asks for the window — it
			// pins the first row, which is what puts the × on screen. Without it the
			// one gesture a finger would try on a bar is the one that does nothing.
			cancelPress();
			togglePin(date, cellOf(toMin(w.start)));
			return;
		}
		void endGrab();
	}
	async function endGrab() {
		if (!grab) return;
		const g = grab;
		grab = null;
		if (g.kind === 'move' ? g.cur === g.start : g.cur === g.start + g.dur) return;
		const start = g.kind === 'move' ? g.cur : g.start;
		const end = g.kind === 'move' ? g.cur + g.dur : g.cur;
		await writeWindow(
			g.date,
			{ start: toHHMM(start), end: toHHMM(Math.min(end, 1439)) },
			g.at // …which carries the id: this is a re-draw of THAT window
		);
	}

	// Arrow presses repaint at once and save once, after the last of them, so a
	// held key does not fire a request per repeat. A burst carries the day as it
	// stood BEFORE its first press and recomputes every repaint from that, so the
	// tenth press nudges the window by ten cells rather than nudging an
	// already-nudged window — and one failed save rolls the whole burst back.
	const NUDGE_SAVE_MS = 600;
	let nudgeTimer: ReturnType<typeof setTimeout> | undefined;
	let pending: {
		date: string;
		at: ClockWindow;
		before: AvailabilityMark[];
		next: ClockWindow;
	} | null = null;
	function queueNudge(date: string, w: AvailabilityMark, next: ClockWindow) {
		// The same burst continues while the bar being nudged is the one the last
		// press produced; anything else (another window, another day) closes the
		// burst and saves it before starting the next.
		const burst =
			pending &&
			pending.date === date &&
			pending.next.start === w.start &&
			pending.next.end === w.end
				? pending
				: null;
		if (!burst) void flushPending();
		const at = burst ? burst.at : { start: w.start, end: w.end };
		const before = burst ? burst.before : myWindows(date);
		loadSeq++; // the same stale-read guard as pointer edits
		setMine(date, mergedDay(date, before, next, pickAt(before, at)));
		pending = { date, at, before, next };
		if (nudgeTimer !== undefined) clearTimeout(nudgeTimer);
		nudgeTimer = setTimeout(() => void flushPending(), NUDGE_SAVE_MS);
	}
	function flushPending(): Promise<void> {
		if (nudgeTimer !== undefined) {
			clearTimeout(nudgeTimer);
			nudgeTimer = undefined;
		}
		const p = pending;
		if (!p) return Promise.resolve();
		pending = null;
		return run(async () => {
			// `p.before` can itself be a paint — a burst that began on a bar the burst
			// before it had just merged — and a painted window has no id. By the time
			// this job runs the write ahead of it HAS settled, so `canonical` carries
			// the same bounds with a real id on them.
			const snap = pickAt(p.before, p.at);
			const id = snap?.id ?? pickAt(canonical.get(p.date) ?? [], p.at)?.id;
			loadSeq++;
			setMine(p.date, mergedDay(p.date, p.before, p.next, snap));
			try {
				await settle(
					p.date,
					await save({ id, date: p.date, start: p.next.start, end: p.next.end })
				);
			} catch {
				setMine(p.date, p.before);
				toast.error("Couldn't save that availability.");
			}
		});
	}
	function dropPending() {
		if (nudgeTimer !== undefined) {
			clearTimeout(nudgeTimer);
			nudgeTimer = undefined;
		}
		pending = null;
	}
	$effect(() => () => void flushPending()); // never lose a queued nudge on unmount
	function barKeydown(e: KeyboardEvent, date: string, m: AvailabilityMark) {
		if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
			e.preventDefault();
			const step = (e.shiftKey ? 60 : SNAP) * (e.key === 'ArrowUp' ? -1 : 1);
			const s = toMin(m.start);
			const eMin = endMinOf(m);
			if (e.altKey) {
				// The keyboard's resize — the same edit as dragging the face at the
				// bar's end, so neither input is the only way to shorten a window.
				const end = Math.max(s + SNAP, Math.min(1440, eMin + step));
				if (end !== eMin) queueNudge(date, m, { start: m.start, end: toHHMM(Math.min(end, 1439)) });
				return;
			}
			const dur = Math.max(eMin - s, SNAP);
			const start = Math.max(0, Math.min(1440 - dur, s + step));
			if (start !== s)
				queueNudge(date, m, { start: toHHMM(start), end: toHHMM(Math.min(start + dur, 1439)) });
		} else if (e.key === 'Delete' || e.key === 'Backspace') {
			// THIS window, not the day — the eraser beside the date is the day's own
			// gesture and its own tab stop.
			e.preventDefault();
			void removeWindow(date, { start: m.start, end: m.end });
		}
	}

	let hover = $state<{ date: string; cell: number } | null>(null);
	let pinned = $state<{ date: string; cell: number } | null>(null);
	function togglePin(date: string, cell: number) {
		pinned = pinned?.date === date && pinned.cell === cell ? null : { date, cell };
	}
	// Only OUTSIDE the matrix: taps inside the columns already toggle or move the
	// pin themselves.
	let matrixEl = $state<HTMLElement | null>(null);
	function dismissPinned(e: PointerEvent) {
		if (pinned && matrixEl && !matrixEl.contains(e.target as Node)) pinned = null;
	}
	function trackHover(e: PointerEvent, date: string) {
		if (draft || grab) return;
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const cell = cellOf(((e.clientY - rect.top) / rect.height) * 1440);
		if (hover?.date !== date || hover.cell !== cell) hover = { date, cell };
	}
	const activeCell = $derived(draft || grab ? null : (pinned ?? hover));
	// Which window of mine is offering its ×. AT MOST ONE, and that is what makes
	// the × placeable at all: two of my windows can be 15 minutes apart, which is
	// 8px, so a 24px button drawn on every bar would cover its neighbour whichever
	// way it was nudged. (A × the keyboard has focused shows too, from CSS, so a
	// tab stop is never invisible — the one way two can be on screen.)
	const revealed = $derived.by(() => {
		const c = activeCell;
		if (!c) return null;
		const y = c.cell * ROW_PX;
		const rows = myWindows(c.date);
		// STRICT first, NEAR second, and the order is the whole thing. `near` grows a
		// bar by the ×'s half height at each end, because the × hangs past a short
		// bar in both directions and a reveal stopping at the window's own rows would
		// switch off under the pointer as it travelled to the button it had just
		// offered. But grown bands OVERLAP when two windows sit 15 minutes apart, and
		// taking the first of those would hand the later window its neighbour's ×,
		// 16px above it. Strict first means a bar always answers for itself.
		const inside = (m: AvailabilityMark) => {
			const { top, h } = barBox(m);
			return y + ROW_PX > top && y < top + h;
		};
		const near = (m: AvailabilityMark) => {
			const { top, h } = barBox(m);
			return y + ROW_PX > top - X_HALF && y < top + h + X_HALF;
		};
		const w = rows.find(inside) ?? rows.find(near);
		return w ? { date: c.date, start: w.start, end: w.end } : null;
	});
	const revealsX = (date: string, w: AvailabilityMark) =>
		revealed !== null &&
		revealed.date === date &&
		revealed.start === w.start &&
		revealed.end === w.end;
	const chip = $derived.by(() => {
		if (!activeCell) return null;
		const di = dates.indexOf(activeCell.date);
		if (di === -1) return null;
		const s = activeCell.cell * SNAP;
		const e = s + SNAP;
		// The chip is where the tint's ambiguity gets resolved, so whoever set time
		// aside is named FIRST and said out loud: "they made time for this" must not
		// arrive looking like "their calendar happens to be empty".
		const spans = (seg: { start: string; end: string }) =>
			toMin(seg.start) < e && toMin(seg.end) > s;
		const marked = people.filter((p) => windowsOf(p.id, activeCell.date).some(spans));
		const open = people.filter(
			(p) => !marked.includes(p) && derivedSegsOf(p.id, activeCell.date).some(spans)
		);
		const names = [...marked.map((p) => `${nameOf(p)} made time`), ...open.map((p) => nameOf(p))];
		const ev = events.find(
			(x) => x.date === activeCell.date && toMin(x.start) < e && toMin(x.end) > s
		);
		// "Nobody free then" is a claim, and it can only be made once the answer is
		// in.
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

	// Each bar carries its own label, but a TINT has nothing to hang one on, so the
	// computed layer is written out per visible day.
	const daySummary = (date: string) => {
		const l = dayLabel(date);
		const derived = people
			.filter((p) => free.some((f) => f.user === p.id && f.date === date))
			.map(nameOf);
		return `${l.weekday} ${l.day}. Free in their day: ${
			derived.length ? derived.join(', ') : freePending ? 'still loading' : 'nobody sharing'
		}.`;
	};

	// Over the waking part of the day only, because a column pulsing at 3am looks
	// broken; staggered so it breathes rather than blinking as one slab.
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
				<div class="relative text-center">
					<p class="text-xs font-medium {date === today ? 'text-primary' : ''}">{l.weekday}</p>
					<p class="text-[11px] text-muted-foreground">{l.day}</p>
					<!-- Out of the matrix entirely, so it can never eat a drag, and so it
					     cannot be mistaken for a per-window ×. Always visible while the day
					     holds anything, unlike the ×: a gesture that empties a day has to
					     be findable without hunting for the window that reveals it. -->
					{#if myWindows(date).length}
						<button
							type="button"
							aria-label="Clear your availability on {date}"
							title="Clear the free time you drew on {l.weekday} {l.day}"
							class="absolute top-1/2 right-0 flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground/70 transition-colors before:absolute before:-inset-1.5 hover:text-destructive focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
							onclick={() => void clearDay(date)}
						>
							<Eraser class="size-3" />
						</button>
					{/if}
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
				<li>Draw as many windows on a day as you have — ones that overlap or meet join up.</li>
				<li>
					Drag one of your bars to move it — on a taller one, the face at its end changes when it
					ends (Alt+arrows do that on any bar).
				</li>
				<li>
					Point at one of your bars — or tap it — for the × that removes just that window; the
					eraser by a date clears the whole day.
				</li>
				<li>
					With a keyboard: Enter adds an hour, arrows nudge it, Alt+arrows change where it ends,
					Delete removes it.
				</li>
			</ul>
		</InfoHint>
	</div>

	<!-- IN FLOW because it persists and the view under it is real (the last good
	     one), so it deserves the room. "Still working" floats instead — in flow it
	     pushes the graph down and lets it snap back the moment the answer arrives,
	     a jump on every load to say something about to stop being true. -->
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
				{@const mine = myWindows(date)}
				{@const theirs = otherBars(date)}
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
						grab = null; // …including a bar gesture whose cancel arrived here
					}}
					onpointerleave={() => (hover = null)}
					onkeydown={(e) => colKeydown(e, date)}
				>
					{#each HOUR_LINES as h (h)}
						<div
							class="pointer-events-none absolute inset-x-0 border-t {h % 3 === 0
								? 'border-border/50'
								: 'border-border/20'}"
							style="top:{yOf(h * 60)}px"
						></div>
					{/each}

					<!-- The accent wash goes UNDER the free tint. -->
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

					<!-- The shapes are arbitrary on purpose: a placeholder that guessed at
					     someone's waking hours would be read as an answer. -->
					{#if loading && stale}
						{#each SKELETON as band (band.top)}
							<div
								class="pointer-events-none absolute inset-x-1 animate-pulse rounded-sm bg-muted-foreground/15"
								style="top:{band.top}px; height:{band.height}px; animation-delay:{band.delay}ms"
							></div>
						{/each}
					{/if}

					<!-- Contiguous same-count runs, not 96 nodes a day. -->
					{#each runs as run (run.top)}
						<div
							class="pointer-events-none absolute inset-x-0"
							style="top:{run.top}px; height:{run.height}px; background:color-mix(in oklch, var(--foreground) {run.alpha}%, transparent)"
						></div>
					{/each}

					<!-- `pointer-events-none` throughout, so the column underneath still
					     draws, hovers and pins straight through them. -->
					{#each theirs.lanes as lane (lane.user.id)}
						{#each lane.windows as w, wi (wi)}
							{@const top = yOf(toMin(w.start))}
							{@const h = Math.max(yOf(endMinOf(w)) - top, 8)}
							<div
								role="img"
								aria-label="{lane.user.name} marked free {formatClock(w.start)}–{formatClock(
									w.end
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
					{/each}
					{#if theirs.overflow}
						<span
							class="pointer-events-none absolute z-10 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
							style="left:{LANE_X + MAX_LANES * LANE_PX}px; top:4px"
						>
							+{theirs.overflow}
						</span>
					{/if}

					<!-- The face and the × render as SIBLINGS of the bar, so no interactive
					     element nests inside the bar's button. -->
					{#each mine as w, wi (wi)}
						{@const g =
							grab && grab.date === date && grab.at.start === w.start && grab.at.end === w.end
								? grab
								: null}
						{@const sMin = g?.kind === 'move' ? g.cur : toMin(w.start)}
						{@const eMin = g ? (g.kind === 'move' ? g.cur + g.dur : g.cur) : endMinOf(w)}
						{@const top = yOf(sMin)}
						{@const h = Math.max(yOf(eMin) - top, 8)}
						<!-- The STORED height, never the one a drag is currently painting.
						     The face holds the pointer capture during a resize, so a live
						     height crossing RESIZE_MIN_PX would swap it for the other branch
						     mid-gesture — and removing the capture target releases the capture
						     implicitly, so the drag stops tracking, the release never reaches
						     `endGrab`, the edit is thrown away and `grab` is left set.
						     Shortening a two-hour window is the ordinary case here. -->
						{@const stableH = barBox(w).h}
						{@const span = `${formatClock(toHHMM(sMin))}–${formatClock(
							toHHMM(Math.min(eMin, 1439))
						)}`}
						<div
							role="button"
							tabindex="0"
							aria-label="Move your free time {span} on {date}"
							class="absolute z-10 w-4 -translate-x-1/2 cursor-grab rounded-full focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none active:cursor-grabbing"
							style="left:{BAR_X}px; top:{top}px; height:{h}px"
							onpointerdown={(e) => barPointerDown(e, 'move', date, w)}
							onpointermove={barPointerMove}
							onpointerup={() => barPointerUp(date, w)}
							onpointercancel={() => {
								cancelPress();
								grab = null;
							}}
							onlostpointercapture={() => void endGrab()}
							onkeydown={(e) => barKeydown(e, date, w)}
							onblur={() => void flushPending()}
						>
							<div
								class="absolute inset-y-0 left-1/2 w-1 -translate-x-1/2 rounded-full bg-primary"
							></div>
						</div>
						{#if stableH >= RESIZE_MIN_PX}
							<!-- Deliberately NOT a tab stop, because Alt+arrows on the bar make
							     the same edit and a day of windows would otherwise cost three
							     stops each. -->
							<div
								role="presentation"
								class="absolute z-10 flex w-6 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize items-center justify-center"
								style="left:{BAR_X}px; top:{top + h}px; height:{GRIP_PX}px"
								onpointerdown={(e) => barPointerDown(e, 'resize', date, w)}
								onpointermove={barPointerMove}
								onpointerup={() => barPointerUp(date, w)}
								onpointercancel={() => {
									cancelPress();
									grab = null;
								}}
								onlostpointercapture={() => void endGrab()}
							>
								<AvatarChip user={me} class="size-5 ring-2 ring-background" />
							</div>
						{:else}
							<!-- Too short to hold a resize grip AND a body to grab, so the face
							     takes the other job: on the shortest bar it is most of what
							     there is to aim at. Shortening such a window is Alt+arrows. -->
							<span
								role="presentation"
								class="absolute z-10 -translate-x-1/2 -translate-y-1/2 cursor-grab active:cursor-grabbing"
								style="left:{BAR_X}px; top:{top + h}px"
								onpointerdown={(e) => barPointerDown(e, 'move', date, w)}
								onpointermove={barPointerMove}
								onpointerup={() => barPointerUp(date, w)}
								onpointercancel={() => {
									cancelPress();
									grab = null;
								}}
								onlostpointercapture={() => void endGrab()}
							>
								<AvatarChip user={me} class="size-5 ring-2 ring-background" />
							</span>
						{/if}
						<!-- Stays MOUNTED when it isn't showing — transparent and inert,
						     never absent — so it keeps its place in the tab order and in the
						     accessibility tree, and focus brings it back into view for anyone
						     arriving without a pointer. One at a time, and off the bar's own
						     column: see X_LANE. -->
						<button
							type="button"
							aria-label="Remove your free time {span} on {date}"
							class="absolute z-20 flex size-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-background/80 text-muted-foreground/70 ring-1 ring-border/60 transition before:absolute before:-inset-0.5 hover:bg-background hover:text-destructive hover:ring-border focus:pointer-events-auto focus:opacity-100 focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none {revealsX(
								date,
								w
							)
								? 'pointer-events-auto opacity-100'
								: 'pointer-events-none opacity-0'}"
							style="left:{X_LANE}px; top:{xAt(top)}px"
							onpointerdown={(e) => e.stopPropagation()}
							onclick={() => void removeWindow(date, { start: w.start, end: w.end })}
						>
							<X class="size-3" />
						</button>
						{#if g}
							<p
								class="pointer-events-none absolute inset-x-0 z-20 -translate-y-full text-center text-[10px] font-medium text-primary"
								style="top:{top}px"
							>
								{span}
							</p>
						{/if}
					{/each}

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

			<!-- Pointer-transparent, so a drag started over it still draws on the day
			     underneath. -->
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
