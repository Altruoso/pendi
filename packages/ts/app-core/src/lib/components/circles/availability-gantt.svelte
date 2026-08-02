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
	//   · a BAR with someone's face is time they set aside on purpose. A day
	//     holds AS MANY of those as the person drew — free before work and free
	//     again after dinner is one ordinary Tuesday — so each window is its own
	//     bar. Mine are draggable, with the face at each one's end; pointing at
	//     one — or tapping it — offers the × that removes that window, standing
	//     clear of MY bars' column so it never covers the window it belongs to.
	//     It does land on the first other person's lane while it is showing —
	//     there is no third column to put it in (see X_LANE) — but only for as
	//     long as one of my own windows is pointed at. Everyone else's sit
	//     read-only in that person's own lane beside mine. Someone deciding to make room for you is the one thing on
	//     this graph that took intent, so it never gets averaged into the wash —
	//     it stays a bar, with a face, at full strength.
	//
	// Planned hangouts wash their cells in the accent color underneath. Drag
	// empty space to draw ANOTHER window, drag a bar to move it, and — on a bar
	// tall enough to still leave a body to grab — drag the face at its end to
	// change when it ends; on a shorter one the face is a second place to grab
	// the move, and Alt+arrows are how it gets shortened. Tap a cell to pin who's
	// free there. Overlapping or touching windows join into one, here and on the
	// server, through the same `mergeClockWindows`. Keyboard works too:
	// Enter/Space on a day adds an hour, arrows nudge the focused bar, Alt+arrows
	// change where it ends, Delete removes it; the eraser beside a date clears
	// everything drawn there.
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
		/** Everyone else on this surface (the friend, or the circle's members). */
		others: PublicUser[];
		/** Fetch the hand-drawn marks for [from, from+days) — the editable layer
		 *  (my own drive the draggable bars). The page owns the api + scope.
		 *  Every row here was persisted, so every row is addressable:
		 *  `SavedAvailabilityMark`, not `AvailabilityMark`. A bar the user can see
		 *  and cannot delete is the failure that would buy. */
		load: (from: string, days: number) => Promise<SavedAvailabilityMark[]>;
		/** Fetch each visible person's COMPUTED free time (schedule gaps within
		 *  open hours) for the window — this, and only this, is the tint. Shown
		 *  only for people who share. Omit for a purely manual surface. */
		loadFree?: (from: string, days: number) => Promise<AvailabilityMark[]>;
		/** Draw ONE window. `id` absent adds a window to that date; `id` present
		 *  re-draws THAT window — a move, a resize — and sending it is the whole
		 *  difference between moving a bar and stacking a second one on top of
		 *  where it used to be, because the server merges what it is given into
		 *  the date's other windows.
		 *
		 *  Resolves to the date's windows AFTER that merge — the canonical answer,
		 *  which is what gets rendered — or `null` from a server that doesn't hand
		 *  the day back, in which case we ask for the date rather than leave a
		 *  guess standing as if it were the truth. */
		save: (mark: SaveAvailabilityMarkRequest) => Promise<SavedAvailabilityMark[] | null>;
		/** Remove ONE window by the opaque id it came back with. Idempotent
		 *  server-side: an id naming nothing is a no-op, not an error. */
		remove: (id: string) => Promise<void>;
		/** Clear EVERY window I drew on a date — the day's own gesture, kept
		 *  alongside the per-window × because losing it would be a regression. */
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
	const BAR_X = 14; // where my bars sit inside their day column
	// The first lane for someone ELSE's drawn marks. Deliberately the same x as
	// the × (see X_LANE): a day column is a third of the width on a phone, and
	// the five lanes plus their "+N" chip already reach its right edge, so there
	// is no third column to move either one into. The × wins while it shows —
	// it is z-20 over the lane's z-10 — and it only shows while one of MY windows
	// is pointed at. Derived rather than written as 34 so that nudging the ×
	// cannot silently start covering more of the lane than this.
	const LANE_X = BAR_X + 20;
	const LANE_PX = 13; // …and the step between those lanes
	const MAX_LANES = 5; // how many of them fit in a day column before "+N"
	// TWO targets share one of my bars: the face at its end — 22px tall and
	// centred there, so 11px of it lies back over the bar — and whatever body is
	// left above it to grab for a move. That body is `h − 11`, so it runs out on
	// a short bar (5px at half an hour, none at 15 minutes). 48px, an hour and a
	// half, keeps 37px of it: a target rather than a sliver. Below that the face
	// stops being a resize grip and becomes a second place to grab the MOVE, with
	// Alt+arrows doing the shortening. A grip that swallowed a short bar would
	// take the move away instead, which is the worse trade.
	const RESIZE_MIN_PX = 48;
	const GRIP_PX = 22; // the face-as-handle's box, centred on the window's end
	// The × does NOT share that column. Its hit box is 24px (a 20px button inside
	// a 2px ring of bleed) and it stands 20px to the right of the bar, so its
	// left edge lands exactly where the bar's 16px-wide hit strip ends: every
	// window keeps its whole stem, 18 of its face's 20px and 20 of the grip's
	// 24px to be grabbed by, AT ANY HEIGHT — including the 8px a 15-minute window
	// draws, where a × on the bar's own column swallowed the bar, the face and
	// every way of picking the window up. Moving it up or down instead cannot
	// work: two of my windows may sit 15 minutes apart, so the room a 24px button
	// would need is room a neighbouring bar is already standing in.
	// It sits level with the window's START, clamped away from the column's top
	// edge so a window beginning at midnight still shows a whole ×.
	// 24px is under the 36px floor DESIGN.md sets for a tile's tap targets, and
	// it is the largest box this surface can hold: the whole vocabulary here is a
	// 16px bar on an 8px grid, so a target big enough to satisfy that floor would
	// have to cover the bars it belongs to. Growing it vertically instead only
	// looks free — the reveal band has to grow with it, and a wider band hands
	// rows to the window ABOVE, which shrinks what is hittable on the tightest
	// days rather than growing it.
	// One number, not two that happen to agree: this is the first lane's column,
	// and the × shares it on purpose (the note at LANE_X says why there is
	// nowhere else). Writing it as its own `BAR_X + 20` is what let the two drift
	// into looking independent while being identical.
	const X_LANE = LANE_X;
	const X_HALF = 12;
	const xAt = (top: number) => Math.max(top, X_HALF);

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
	// Two layers, kept apart end to end: hand-drawn `marks` (drawn as bars, one
	// per window — mine are the draggable ones) and computed `free` (each sharing
	// person's schedule gaps, drawn as the tint). Only the chip reads both, and
	// it says which is which.
	//
	// A mark of mine can be in `marks` before it exists on the server — that is
	// what the optimistic paint is — and such a window has NO id, which is
	// exactly what an absent id means (`AvailabilityMark.id`). Nothing reads an
	// id straight off a rendered bar for that reason: the write path looks the
	// window up by its bounds, inside a job that runs after the previous write
	// settled the date.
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
	// Every window this person drew on this date, earliest first — a date holds
	// as many as they drew. The server re-merges a date on every write, so these
	// normally arrive disjoint and non-touching; nothing here divides by that.
	// Two tabs writing one date are not serialized, so a read can catch an
	// overlap, and the answer is that overlapping bars simply draw over one
	// another until the next write settles the date.
	const windowsOf = (userId: string, date: string) =>
		marks
			.filter((m) => m.user === userId && m.date === date)
			.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
	const myWindows = (date: string) => windowsOf(me.id, date);
	// The two layers stay SEPARATE, and the distinction is the whole point.
	// Computed free time is the shape of someone's day — it belongs in the tint,
	// which is ambient by nature. A hand-drawn mark is someone deciding to make
	// room for you, and folding that into the same wash would gloss over the one
	// thing on this graph that took intent: it would read as one more slightly
	// darker cell. So marks never touch the tint; they get a bar with a face.
	const derivedSegsOf = (userId: string, date: string) =>
		free.filter((m) => m.user === userId && m.date === date);

	// Everyone ELSE who has drawn on this date, each given ONE lane beside mine —
	// a lane is a person, not a window, so their evening and their morning stack
	// in the same column of the graph and stay legible as theirs. Only hand-drawn
	// marks earn a bar: computed free time is an inference about someone's day,
	// while a mark is something they said.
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
	/** Where a window's bar sits, from its STORED bounds, floored at one row so
	 *  the shortest window the grid can hold is still a bar. One definition, used
	 *  both to lay the bar out and to decide which window the pointer is over —
	 *  two of those drifting apart is a × that answers for a different bar than
	 *  the one under the cursor. */
	const barBox = (m: { start: string; end: string }) => {
		const top = yOf(toMin(m.start));
		return { top, h: Math.max(yOf(endMinOf(m)) - top, ROW_PX) };
	};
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
			if (draft || grab) ev.preventDefault();
		};
		node.addEventListener('touchmove', eat, { passive: false });
		return { destroy: () => node.removeEventListener('touchmove', eat) };
	}

	// ── Writing: one queued path for everything that changes MY windows ───────
	// A draw, a move, a resize, a keyboard nudge, a per-window delete and the
	// day's clear all land here, and each does the same three things in the same
	// order: paint the answer we expect, ask the server, render what the server
	// actually said. The paint runs the SAME `mergeClockWindows` the server runs,
	// so the bar the user let go of lands where it will stay — but it is a mirror
	// of a decision made elsewhere, never the decision, which is what the third
	// step is for.
	//
	// They are SERIALIZED, and that is not tidiness. The server re-merges the
	// whole date from a read in an earlier round trip: the write is atomic but
	// NOT isolated, so two of my own writes to one date in flight together can
	// each compute against the other's pre-write snapshot and one of them is
	// silently undone. One queue means this client never races itself. It says
	// nothing about a second tab — hence, again, rendering the answer.
	//
	// Serializing also hands every job a settled day to read, which is what lets
	// a gesture find the window it is editing by the BOUNDS it grabbed: an
	// optimistic window has no id (nothing has written it yet), so an edit begun
	// before the previous save landed would otherwise send no id — and an id-less
	// edit is a CREATE, which the server merges with where the bar used to be.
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

	// The day the SERVER last described, per date it has answered for. Ids live
	// only here: a painted window has not been written, so it has none, and an
	// edit that BEGINS on a painted window — a nudge onto a bar that the nudge
	// before it merged — would otherwise have nothing to address and land as a
	// create, stacking onto what it meant to move. Every job runs after the one
	// ahead of it settled, so an id read here inside a job is the one the server
	// handed back for the state that job is looking at.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const canonical = new Map<string, AvailabilityMark[]>();
	/** The server's answer for a date: what to render, and the ids to address.
	 *
	 *  With ONE exception on the rendering half. A keyboard burst paints on every
	 *  keypress and saves ~600ms after the last one, so a burst can begin while an
	 *  earlier save is still out — and that save's answer, when it lands, is older
	 *  than what the burst has already put on screen. Landing it bare would snap
	 *  the focused bar back for the rest of the burst. The ids still come from the
	 *  server (`canonical` is its answer, untouched); only the pixels stay with the
	 *  burst, until its own flush settles the date for real — and only while the
	 *  burst's window can still be found in what the server described, because a
	 *  burst we cannot place is one whose paint we would be guessing at. */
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

	/** My day as it will look once `next` is drawn: the same merge the server
	 *  performs, over the same windows. A window whose bounds come through the
	 *  merge untouched keeps its id, exactly as the server keeps it; every other
	 *  window in the result is one that does not exist yet, and an absent id is
	 *  how this shape says "not addressable" (`AvailabilityMark.id`). */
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

	/** Render what the SERVER says the date holds, in place of the paint. A
	 *  server that answers without the merged day leaves us holding a guess whose
	 *  windows have no ids — and a window with no id cannot be deleted — so ask
	 *  for that one date rather than live with it. */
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
	 * Draw one window. `at` is where the window being re-drawn was when the
	 * gesture began — absent for a brand new one, which is why a drag on empty
	 * space ADDS rather than replaces the day.
	 *
	 * Its id is what makes an edit an edit. Sent, the server re-draws that
	 * window; omitted, the server adds a window and merges it with the one still
	 * sitting at the old position, so a move would come back as one long bar
	 * running from the old start to the new end.
	 */
	function writeWindow(date: string, next: ClockWindow, at?: ClockWindow): Promise<void> {
		// Any queued nudge goes first, so this job opens on a settled day. Pointer
		// gestures already flush when they arm; this covers the keyboard's add,
		// which has no arming step.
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

	/** Remove ONE window — the × beside that bar, or Delete while it has focus. The
	 *  id is read inside the job, after everything queued ahead of it has landed
	 *  and said what the date now holds: a window moved a moment ago carries a
	 *  NEW id (the server re-creates a row whose bounds changed), and a delete
	 *  addressed to an id that names nothing is a silent no-op — the × would
	 *  simply look broken. */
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
				// Nothing here merges, so the paint IS the answer — but the day the
				// server describes has to lose the row too, or an id that names a
				// deleted window could still be handed to a later edit.
				canonical.set(date, left);
			} catch {
				setMine(date, base);
				toast.error("Couldn't remove that.");
			}
		});
	}

	/** Clear the whole day: every window I drew on it, in one gesture. */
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

	// ── Drawing (a vertical drag on empty space ADDS a window) ────────────────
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
		// A bar gesture normally ends on the bar (whose pointerup bubbles here with
		// nothing left to do). This is the other case: a gesture whose element went
		// away under it, so the release landed on the day instead. Committing it
		// here is what keeps that edit from being silently dropped — and keeps
		// `grab` from staying set, which would freeze the hover chip and leave
		// `gestureScrollLock` eating touch-scrolls over the whole matrix.
		void endGrab();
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
		// No `at`, so this is a NEW window: a drag on the day adds one. It takes
		// nothing away — where it overlaps or touches what is already there, the
		// two join into one wider window rather than the day being replaced.
		await writeWindow(date, { start: toHHMM(start), end: toHHMM(Math.min(end, 1439)) });
	}
	// The non-drag way in: Enter/Space on a day adds an hour of free time — the
	// first hour still free from 18:00 on, wrapping past midnight.
	//
	// It looks for an hour that STANDS APART first, and only then for one that
	// merely doesn't overlap. Touching counts as occupied on that first pass
	// because the merge folds touching windows together: an hour picked flush
	// against 18:00–19:00 would come back as 18:00–20:00, so the keyboard could
	// only ever grow one block and never make the second window a drag can make.
	// Skipping the abutting hour puts press two at 20:00–21:00, which stands as
	// its own bar. Only when nothing free is left standing apart does the second
	// pass take an hour that will merge — extending a block still beats a key
	// that does nothing — and a day covered end to end does nothing.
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
		// Only the day itself. My bars and their ×s live INSIDE this column, so
		// their keys bubble up here: without this, Enter on a bar — or on the ×
		// that just removed one — would also plant a window, every time.
		if (e.target !== e.currentTarget) return;
		if (e.key !== 'Enter' && e.key !== ' ') return;
		e.preventDefault();
		const slot = plantSlot(date);
		if (slot) void writeWindow(date, slot);
	}

	// ── Moving and resizing (a drag on one of MY bars) ────────────────────────
	// Grabbing a bar's BODY moves that window and keeps its length; grabbing the
	// face at its END changes when it ends and leaves its start alone. Either
	// way the window's bounds at grab time travel with the gesture as `at`: that
	// is how the write finds which window it is re-drawing, and sending that
	// window's id is the whole difference between moving a bar and stacking a
	// second one where it used to be.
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
			// A touch tap on the bar moves nothing — it asks for the window, the
			// way a mouse asks by hovering it: pin this window's first row, which
			// is what puts its × on screen (and names the window in the chip).
			// Touch has no hover, so without this the one gesture a finger would
			// try on a bar is the one that does nothing.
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

	// ── Keyboard nudges on a bar, folded into one debounced save ──────────────
	// Each arrow press repaints the window optimistically; the save flushes
	// ~600ms after the last one (and on blur, unmount, or the start of any
	// pointer gesture) so a held key doesn't fire a request per repeat. A burst
	// carries the day as it stood BEFORE its first press: every repaint is
	// computed from that, so the tenth press nudges the window by ten cells
	// rather than nudging an already-nudged window, and one failed save rolls
	// the whole burst back. It carries the window's bounds at that moment too —
	// that is what the flush looks the window (and its id) up by.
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
			// The window this burst is re-drawing — and the part that matters, its
			// id. `p.before` is the day the burst opened on, which can itself be a
			// paint: a burst that began on a bar the burst before it had just
			// merged. A painted window has no id, and by the time this job runs the
			// write ahead of it HAS settled, so the day the server last described
			// carries the same bounds with a real id on them.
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
				// Alt: change where the window ENDS — the keyboard's resize, the
				// same edit as dragging the face at the bar's end, so neither
				// input is the only way to shorten a window.
				const end = Math.max(s + SNAP, Math.min(1440, eMin + step));
				if (end !== eMin) queueNudge(date, m, { start: m.start, end: toHHMM(Math.min(end, 1439)) });
				return;
			}
			const dur = Math.max(eMin - s, SNAP);
			const start = Math.max(0, Math.min(1440 - dur, s + step));
			if (start !== s)
				queueNudge(date, m, { start: toHHMM(start), end: toHHMM(Math.min(start + dur, 1439)) });
		} else if (e.key === 'Delete' || e.key === 'Backspace') {
			// Delete removes THIS window, not the day — the day's own clear is the
			// eraser beside its date, which is a tab stop of its own.
			e.preventDefault();
			void removeWindow(date, { start: m.start, end: m.end });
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
		if (draft || grab) return;
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const cell = cellOf(((e.clientY - rect.top) / rect.height) * 1440);
		if (hover?.date !== date || hover.cell !== cell) hover = { date, cell };
	}
	const activeCell = $derived(draft || grab ? null : (pinned ?? hover));
	// Which window of mine is offering its ×: the one the pointer is over, or the
	// one a tap pinned. AT MOST ONE, and that is what makes the × placeable at
	// all — two of my windows can be 15 minutes apart, which is 8px, so a 24px
	// button drawn on every bar would cover its neighbour whichever way it was
	// nudged. (A × the keyboard has focused shows as well, from CSS, so that a
	// tab stop is never invisible; that is the one way two can be on screen.)
	// It answers for the same rows `activeCell` already tracks, so hovering
	// anywhere across the day at the window's height offers it, not just the
	// 16px of bar; and it goes quiet mid-gesture, because `activeCell` does.
	const revealed = $derived.by(() => {
		const c = activeCell;
		if (!c) return null;
		const y = c.cell * ROW_PX;
		const rows = myWindows(c.date);
		// A window the pointer's row is actually IN answers first, and only then
		// one it is merely near. The near test grows a bar by the ×'s half height
		// at each end, because the × hangs past a short bar in both directions —
		// 24px of button on 8px of window — and a reveal that stopped at the
		// window's own rows would switch off under the pointer as it travelled to
		// the button it had just offered. But grown bands overlap when two windows
		// sit 15 minutes apart, and taking the first of those would offer a bar
		// the × of its neighbour: pointing at the later window would put a remove
		// button 16px above it, belonging to the earlier one. Strict first, so a
		// bar always answers for itself; near second, so the button stays live all
		// the way to the pointer.
		const inside = (m: AvailabilityMark) => {
			const { top, h } = barBox(m);
			return y + ROW_PX > top && y < top + h;
		};
		const near = (m: AvailabilityMark) => {
			const { top, h } = barBox(m);
			return y + ROW_PX > top - X_HALF && y < top + h + X_HALF;
		};
		// Two windows of mine can be read overlapping (nothing serializes two tabs
		// writing one date); the first one wins, which is one × either way, so
		// nothing here divides by them being disjoint.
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
		// Whoever set time aside here is named FIRST and said out loud — the chip
		// is where the tint's ambiguity gets resolved, so "they made time for
		// this" must not arrive looking like "their calendar happens to be empty".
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
				<div class="relative text-center">
					<p class="text-xs font-medium {date === today ? 'text-primary' : ''}">{l.weekday}</p>
					<p class="text-[11px] text-muted-foreground">{l.day}</p>
					<!-- Clearing the whole day belongs to the DAY, so it lives beside
					     the date rather than in the matrix — a per-window × beside a bar
					     removes that window and nothing else, and the two would be
					     indistinguishable sitting among each other. Out of the matrix
					     entirely, so it can never eat a drag; absolutely positioned, so
					     appearing doesn't shift the header. It is always visible while
					     the day holds anything, unlike the per-window ×: a gesture that
					     empties a day has to be findable without hunting for the window
					     that reveals it. -->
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

					<!-- Everyone else's drawn marks: ONE LANE PER PERSON, holding every
					     window they drew that day, each with their face at its end.
					     `pointer-events-none` throughout, so the column underneath still
					     draws, hovers and pins straight through them. Two of someone's
					     windows can briefly be read overlapping (nothing serializes two
					     writers on a date); they just draw over each other, which is why
					     nothing here divides by them being disjoint. -->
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

					<!-- My windows: one bar each, and they stay put while a new one is
					     being drawn beside them — a drag adds a window, it doesn't
					     replace the day. Dragging a bar's body moves that window;
					     dragging the face at its end changes when it ends, or moves the
					     window when the bar is too short to give the face that job; the ×
					     beside its start removes that window alone. The face at its end
					     and that × render as SIBLINGS of the bar, so no interactive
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
						<!-- What the face IS gets decided by the window as STORED, never by
						     the height a drag is currently painting. The face is the element
						     holding the pointer capture during a resize, and a live height
						     that crossed RESIZE_MIN_PX would swap it for the other branch
						     mid-gesture: removing the capture target releases the capture
						     implicitly, so the drag stops tracking and the release never
						     reaches `endGrab` — the edit is silently thrown away and `grab`
						     is left set. Shortening a two-hour window is the ordinary case of
						     this gesture, so it has to be the stored height that decides. -->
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
							<!-- The window's end, as a handle: dragging the face moves only
							     where this window ends. Deliberately not a tab stop — a day
							     of windows would otherwise be three stops each — because
							     Alt+arrows on the bar itself make the same edit. -->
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
							<!-- Too short to hold a resize grip AND a body to grab, so the
							     face takes the other job: it is where a short bar is picked
							     up, and on the shortest one it is most of what there is to
							     aim at — 20px of face over 8px of bar. It only holds that
							     job because the × stands in its own column: 18 of those
							     20px are clear of it at every height. Shortening such a
							     window is Alt+arrows, which is the same edit from the
							     keyboard and is offered on every bar. -->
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
						<!-- Removing ONE window, offered by the window being pointed at (or
						     tapped) and level with where it starts. Two reasons it is not
						     simply drawn on every bar. The quiet one: a day holds several,
						     and a column of hard-edged buttons reads as a list of things to
						     undo rather than as time someone set aside. The load-bearing
						     one: a 24px button cannot live in the bar's own 16px column
						     without swallowing the 8px bar and the face a 15-minute window
						     is picked up by, and it cannot be nudged clear vertically
						     either, because the next window may start 8px away. Clear of my
						     bars' column, one at a time, is what leaves every window of
						     MINE whole — and it is bought by covering ~20px of the first
						     other person's lane while it shows, which is the trade named
						     at X_LANE.
						     It stays MOUNTED when it isn't showing — transparent and inert,
						     never absent — so it keeps its place in the tab order and in
						     the accessibility tree, and focus brings it back into view for
						     anyone arriving without a pointer. Delete on the bar is the
						     same edit for anyone who would rather not go looking. -->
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
