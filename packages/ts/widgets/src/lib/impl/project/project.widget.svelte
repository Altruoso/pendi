<script lang="ts">
	// "Project time" — the day's ONE project, at today's layer.
	//
	// It shows: the step today is for, the project it serves (the parent, always
	// visible next to its sub-goal), where in the day that session lives, what the
	// person waits on, and what they have actually put in. That is the whole
	// surface. It never shows a second project, a count of active projects, a
	// completion percentage, a health grade, or a countdown to a target date — see
	// focal.ts for the studies behind each of those omissions
	// (docs/WELLBEING_EVIDENCE.md §4.1, §4.3, §4.4, §4.5, §4.8).
	//
	// Register-aware, like every time-bearing surface: a passion project's session
	// gets a window and no tally, an obligation's gets its clock (§4.2, §4.1).
	//
	// ── The layout ladder (DESIGN.md, "Widgets") ──────────────────────────────
	// ONE composition, sized by the MEASURED box the shell hands it — never by the
	// size token, which is what used to paint the one-row `wide` layout inside the
	// 616 × 300 box a 744 board hands a 2×1 (11% of it covered) and the tile layout
	// inside a 300 × 300 one:
	//
	//   the project      · one truncated line, the parent this step serves
	//   THE STEP         · the headline, in a panel carrying the session's kind
	//                      as an accent, clamped to the lines the box can hold,
	//                      with the person's own note under it wherever it fits
	//   the facts        · `rowsIn` says how many single-line rows fit WHOLE, in
	//                      decision order: when it sits, what it waits on, what
	//                      you put in — then the queue behind it if rows remain
	//
	// The step is the headline and the project the label above it because the step
	// is the actionable fact (rule 2) — the parent stays beside it so the sub-goal
	// is never severed from what it serves, which is the only thing focal.ts asks.
	//
	// ── How the surplus is spent (rule 3/6) ────────────────────────────────────
	// A box is nearly always taller than one project's worth of facts, and there
	// are exactly two wrong answers to that. Stretching the tinted panel gave a
	// 616 × 932 tower one rectangle 642 px tall around a single line of text.
	// Anchoring two groups to the two edges (`justify-between` over a `shrink-0`
	// subject and a `shrink-0` fact block) replaced it with a 600 px HOLE — and
	// passed the gallery's fill probe by construction, because that probe scores
	// the bounding box of the leaves and two edge-pinned lumps span it perfectly.
	// Rule 6 weighs the two the same. So the surplus is spent, in this order:
	//
	//   1. MORE TO SAY. The note, the queue and the facts are gated on the room
	//      that is really there (`rowsIn`), never on the token or on a width flag:
	//      a 159 × 509 column has the height for the road ahead, and the queue
	//      used to be refused it for being one cell wide.
	//   2. BIGGER TO SAY IT. {@link SCALES} is ONE type ramp for the whole
	//      composition and the step on it is CHOSEN BY FITTING — the largest at
	//      which everything still fits whole. A 616 × 616 block ends up with a
	//      36 px headline where the tier table alone said 18, which is the
	//      difference between a panel and a postage stamp in the corner of it.
	//   3. EVENLY, WHAT IS LEFT. The column's children are FLAT — the project
	//      line, the panel, every fact, every queue row — so `justify-between`
	//      hands the true residual to n−1 equal gaps instead of banking it in
	//      one. Nothing is estimated here; CSS divides what is actually left.
	//
	// Everything that leaves a compact box is still on the tile one size up; there
	// is no control here to drop, because the widget's one action is "open this
	// project", which the whole tile performs at every size (the header's chevron
	// affords it, and the body draws its own where the header is too narrow to).
	import type { Component } from 'svelte';
	import type { ProjectStep } from '@pendi/types';
	import type { WidgetProps } from '../../types.js';
	import WidgetShell from '../../widget-shell.svelte';
	import {
		isWide,
		rowsIn,
		tierAtLeast,
		ROW_GAP_PX,
		TIER_BREAKPOINTS,
		type ContentBox,
		type ContentTier
	} from '../../sizes.js';
	import { roughReader, spanOfBlock, ROUGH_HINT } from '../../rough.js';
	import { ChevronRight, Clock3, FolderKanban, Hourglass, Link2, Timer } from '@lucide/svelte';
	import { focalProjectFor, shortDuration } from './focal.js';

	let { ctx, editing, size }: WidgetProps = $props();

	// A minute tick, only so a day with several sessions moves to the one still
	// ahead. Nothing here counts down.
	let tickN = $state(0);
	$effect(() => {
		const t = setInterval(() => (tickN += 1), 60_000);
		return () => clearInterval(t);
	});
	const nowMin = $derived.by(() => {
		void tickN;
		if (!ctx.isToday) return undefined;
		const d = new Date();
		return d.getHours() * 60 + d.getMinutes();
	});

	const focal = $derived(
		focalProjectFor({
			projects: ctx.projects,
			plan: ctx.plan,
			profile: ctx.profile,
			date: ctx.date,
			nowMin
		})
	);
	const hasProjects = $derived((ctx.projects?.list.length ?? 0) > 0);
	const loading = $derived(ctx.planLoading && !ctx.plan);

	// ── When it lives, said in the block's own register ────────────────────────
	const clockOf = (iso: string) => {
		const h = Number(iso.slice(11, 13));
		const m = iso.slice(14, 16);
		if (!ctx.hour12) return `${String(((h % 24) + 24) % 24).padStart(2, '0')}:${m}`;
		const hh = ((h % 24) + 24) % 24;
		return `${hh % 12 === 0 ? 12 : hh % 12}:${m} ${hh < 12 ? 'AM' : 'PM'}`;
	};
	// One reader over the WHOLE day, so a session's rough label is clamped to the
	// same container the timeline clamps it to and the two surfaces cannot name
	// different parts of the day for one block.
	const say = $derived(roughReader(ctx.plan?.blocks ?? []));
	const block = $derived(focal?.block ?? null);
	const sessionMin = $derived.by(() => {
		if (!block) return 0;
		const s = spanOfBlock(block);
		return s.end - s.start;
	});

	const stepTitle = $derived(focal?.step?.title ?? '');
	/** Every blocker, none quietly dropped, and no doubled full stop when a step
	 *  title already ends in one. */
	const blockers = $derived(
		(focal?.blockers ?? []).map((b) => b.replace(/[.\s]+$/, '')).filter(Boolean)
	);
	/** Minutes the person themselves logged — only on a project they declared
	 *  work-register (§4.1): a counter on something done for its own sake costs
	 *  enjoyment, and opting in does not protect against it. */
	const loggedMin = $derived(focal?.measurable ? focal.loggedTodayMin : 0);
	const upcoming = $derived<ProjectStep[]>(focal?.upcoming ?? []);
	/** The step in the person's own words. Their content, not a gloss on ours. */
	const noteText = $derived(focal?.step?.note?.trim() ?? '');

	const emptyLine = $derived(hasProjects ? 'Nothing on a project today.' : 'No projects yet.');

	function openIt() {
		if (editing || !focal) return;
		if (ctx.openProject) ctx.openProject({ projectId: focal.project.id, stepId: focal.step?.id });
		else if (block) ctx.focusBlock?.(block.uid);
	}
	const canOpen = $derived(!!focal && (!!ctx.openProject || !!block));
	/** The opener's accessible name says WHICH of the two things a press does, so
	 *  the affordance is never one gesture meaning two things unannounced. */
	const openLabel = $derived(ctx.openProject ? 'Open the project' : 'Show on the timeline');

	// ── The facts, in decision order ───────────────────────────────────────────

	/** One single-line row under (or beside) the step. */
	interface Fact {
		key: string;
		icon: Component<{ class?: string }>;
		text: string;
		/** Words the narrow form drops from `text` but a screen reader still needs
		 *  (the icon carries them for a sighted reader; nothing carries them for a
		 *  listener). Rendered `sr-only`, ahead of the text. */
		lead?: string;
		/** The same, at the END of `text` — the word a narrow row cuts off rather
		 *  than the one it opens with. */
		tail?: string;
		/** A rough window carries its gloss for a screen reader. */
		rough?: boolean;
		/** The person's own doing rather than the plan's — reads at full contrast. */
		own?: boolean;
	}

	/**
	 * The facts this box can afford to SAY, long form or short.
	 *
	 * `box.wide` (two grid cells across), never the tier: a `rail` outranks a
	 * `strip` on the ladder and is the narrowest box on the board, so asking the
	 * ladder about width puts "1:30 PM–3:00 PM · 1h 30m" inside 98 px.
	 */
	function factsFor(box: ContentBox): Fact[] {
		if (!focal) return [];
		const full = box.wide;
		const rows: Fact[] = [];
		if (block && say.isRough(block)) {
			rows.push({
				key: 'when',
				icon: Hourglass,
				text: full ? say.label(block) : say.where(block),
				rough: true
			});
		} else if (block) {
			const range = `${clockOf(block.start)}–${clockOf(block.end)}`;
			rows.push({
				key: 'when',
				icon: Clock3,
				text: full
					? sessionMin > 0
						? `${range} · ${shortDuration(sessionMin)}`
						: range
					: clockOf(block.start)
			});
		} else {
			// A datum, not a nudge: the session simply has no time on it yet.
			rows.push({ key: 'when', icon: Clock3, text: 'No time set yet' });
		}
		// The dependency is named, not hidden: a step severed from what it waits on
		// is the one that gets delayed forever (§0.0). It takes the SAME long/short
		// split the clock row above it takes, for the same reason: "Waiting on " is
		// 11 characters of an ~98 px line, and spending them on the prefix truncated
		// the blocker's own name away ("Waiting on S…") — a row that costs a row and
		// delivers nothing. Rule 5 governs how a fact is cut, not whether what
		// survives still IS the fact. The `Link2` icon says "waiting on" to a
		// sighted reader; `lead` says it to everyone else.
		if (blockers.length)
			rows.push({
				key: 'waiting',
				icon: Link2,
				text: full ? `Waiting on ${blockers.join(', ')}` : blockers[0],
				...(full ? {} : { lead: 'Waiting on' })
			});
		// "today" is the first word off the end of this row on one cell of width
		// ("45m logged to…"), and losing a row's last word to an ellipsis is the
		// same rule-2 failure as losing the blocker's name to its prefix. It is
		// also the least of the three facts: the board is already showing ONE day
		// and says which in its own header. So a narrow box says the datum and the
		// verb, and a listener still gets the day.
		if (loggedMin > 0)
			rows.push({
				key: 'logged',
				icon: Timer,
				text: `${shortDuration(loggedMin)} logged${ctx.isToday && full ? ' today' : ''}`,
				...(ctx.isToday && !full ? { tail: 'today' } : {}),
				own: true
			});
		return rows;
	}

	// ── Type and geometry ──────────────────────────────────────────────────────
	// ONE ramp for the whole composition, and every step carries the pixels it
	// really is: the fit below is arithmetic, and a class the arithmetic disagrees
	// with is exactly how a layout overflows.

	/** One rung of the ramp — the step title, everything else, and the panel that
	 *  holds them. Line boxes are rounded UP off the step's own leading
	 *  (`leading-snug` = 1.375, `leading-tight` = 1.25): a budget that rounds down
	 *  is a budget that overflows by a fraction of a line. */
	interface Scale {
		/** The step title. */
		head: string;
		headPx: number;
		headLine: number;
		/** The project line, the facts, the queue, the note. */
		body: string;
		bodyPx: number;
		bodyLine: number;
		/** The "Then" label — a notch under `body`, so it stays a label. */
		label: string;
		/** A fact or queue row's box (its line plus air). */
		row: number;
		/** The leading icon on a fact or queue row. */
		icon: string;
		/** The step panel's padding: class, and the pixels per side on each axis. */
		pad: string;
		padX: number;
		padY: number;
	}

	/**
	 * The ramp, smallest → largest. Rungs 0–3 ARE the old per-tier table (a rail's
	 * `text-xs`, a micro's `text-sm`, a card's `text-base`, a rich's `text-lg`), so
	 * every box keeps at least the type it had; 4–7 are what a box the tier ladder
	 * cannot tell apart — a 264 × 404 phone tower and a 616 × 932 iPad one are both
	 * past `card` — gets to grow into.
	 *
	 * Static class strings, so the Tailwind scanner sees every one.
	 */
	const SCALES: Scale[] = [
		{
			head: 'text-xs leading-snug',
			headPx: 12,
			headLine: 17,
			body: 'text-[11px] leading-tight',
			bodyPx: 11,
			bodyLine: 14,
			label: 'text-[10px]',
			row: 16,
			icon: 'size-3',
			pad: 'px-2 py-1',
			padX: 8,
			padY: 4
		},
		{
			head: 'text-sm leading-snug',
			headPx: 14,
			headLine: 20,
			body: 'text-[11px] leading-tight',
			bodyPx: 11,
			bodyLine: 14,
			label: 'text-[10px]',
			row: 16,
			icon: 'size-3',
			pad: 'px-2 py-1.5',
			padX: 8,
			padY: 6
		},
		{
			head: 'text-base leading-snug',
			headPx: 16,
			headLine: 22,
			body: 'text-xs leading-snug',
			bodyPx: 12,
			bodyLine: 17,
			label: 'text-[10px]',
			row: 20,
			icon: 'size-3.5',
			pad: 'px-3 py-2',
			padX: 12,
			padY: 8
		},
		{
			head: 'text-lg leading-snug',
			headPx: 18,
			headLine: 25,
			body: 'text-sm leading-snug',
			bodyPx: 14,
			bodyLine: 20,
			label: 'text-[11px]',
			row: 24,
			icon: 'size-4',
			pad: 'px-3.5 py-2.5',
			padX: 14,
			padY: 10
		},
		{
			head: 'text-2xl leading-snug',
			headPx: 24,
			headLine: 33,
			body: 'text-base leading-snug',
			bodyPx: 16,
			bodyLine: 22,
			label: 'text-xs',
			row: 28,
			icon: 'size-4',
			pad: 'px-4 py-3',
			padX: 16,
			padY: 12
		},
		{
			head: 'text-3xl leading-snug',
			headPx: 30,
			headLine: 42,
			body: 'text-lg leading-snug',
			bodyPx: 18,
			bodyLine: 25,
			label: 'text-sm',
			row: 32,
			icon: 'size-5',
			pad: 'px-5 py-4',
			padX: 20,
			padY: 16
		},
		{
			head: 'text-4xl leading-snug',
			headPx: 36,
			headLine: 50,
			body: 'text-xl leading-snug',
			bodyPx: 20,
			bodyLine: 28,
			label: 'text-base',
			row: 36,
			icon: 'size-5',
			pad: 'px-6 py-5',
			padX: 24,
			padY: 20
		},
		{
			head: 'text-5xl leading-snug',
			headPx: 48,
			headLine: 66,
			body: 'text-2xl leading-snug',
			bodyPx: 24,
			bodyLine: 33,
			label: 'text-lg',
			row: 44,
			icon: 'size-6',
			pad: 'px-7 py-6',
			padX: 28,
			padY: 24
		}
	];

	/** The rung a tier starts on — the type it is entitled to before any box has
	 *  been measured against it. Growth only ever goes UP from here, so no box
	 *  reads smaller than the ladder's own calibration says it should. */
	const SCALE_FLOOR: Record<ContentTier, number> = {
		nano: 0,
		micro: 1,
		strip: 1,
		rail: 0,
		card: 2,
		rich: 3
	};

	/** The clamp, as static classes so the Tailwind scanner can see every one. */
	const CLAMP = [
		'line-clamp-1',
		'line-clamp-2',
		'line-clamp-3',
		'line-clamp-4',
		'line-clamp-5',
		'line-clamp-6'
	];
	/** The lines of the step the QUEUE must leave standing. The queue is context;
	 *  it never buys its own row by truncating the thing the tile is about. */
	const HEAD_MIN_LINES = 2;
	/** The note's own clamp — the person's aside, not a second headline. */
	const NOTE_MAX_LINES = 2;
	/**
	 * How many lines a title may take BEFORE growth stops. Height alone would push
	 * a 159 px column to a 24 px headline broken one word per line — a word ladder,
	 * not a headline — so the width has a vote: a rung is only reachable while the
	 * title still reads as a few lines rather than a stack of orphans.
	 */
	const HEAD_GROW_LINES = 3;
	/**
	 * Average glyph advance as a share of the type size, for estimating where a
	 * title wraps without measuring it.
	 *
	 * Deliberately GENEROUS (Inter measures ~0.5 for this copy; the app also ships
	 * Atkinson and OpenDyslexic, which are materially wider). Erring wide can only
	 * over-count lines, which can only choose a SMALLER rung — so a bad estimate
	 * under-fills by a step and can never clip. The clamp the panel is finally
	 * given is computed from the room that is really left, not from this.
	 */
	const AVG_ADVANCE = 0.62;
	/** The kind bar plus its gap, when a session placed one. */
	const BAR_PX = 10;
	/** The split layout's own geometry: `gap-3` between two columns, the queue on
	 *  `basis-[38%]`, so the step's column is what is left. */
	const SPLIT_GAP_PX = 12;
	const SPLIT_MAIN = 0.62;

	/** Lines `text` takes at `fontPx` in `widthPx`. See {@link AVG_ADVANCE}. */
	const wrapLines = (text: string, fontPx: number, widthPx: number): number =>
		text ? Math.max(1, Math.ceil((text.length * fontPx * AVG_ADVANCE) / Math.max(1, widthPx))) : 0;

	const NO_STEP = 'No step picked yet';

	interface Layout {
		/** The facts that fit whole, in decision order. */
		facts: Fact[];
		/** The queue behind this step — the last thing in, the first thing out. */
		queue: ProjectStep[];
		/** Lines of the step title this box can show whole. */
		lines: number;
		/** The step's own note fits under the title. */
		note: boolean;
		/** The queue sits BESIDE the step rather than under the facts. */
		split: boolean;
		/** The rung this box ended up on — every class in the body comes from it. */
		s: Scale;
	}

	/**
	 * Rule 2 as arithmetic, then rule 3 as arithmetic.
	 *
	 * FIRST what to say: how many rows fit WHOLE once the project line and the
	 * step's own minimum are paid for. `reserve` is everything else in this body —
	 * `box.h` is the whole body, so a bare `rowsThatFit(box.h, …)` would budget the
	 * step's height twice.
	 *
	 * THEN how big to say it: the largest rung of {@link SCALES} at which all of
	 * that still fits. The content is decided at the tier's own rung and held
	 * fixed, so growing the type can never cost a fact — the box gets bigger words
	 * for the same information, which is the only honest way to fill a 616 × 616
	 * block with one project's worth of it.
	 */
	function layoutFor(box: ContentBox): Layout {
		const gap = ROW_GAP_PX;
		const base = SCALES[SCALE_FLOOR[box.tier]];
		// Beside, not under, only when BOTH columns get a real grid cell of width
		// (`TIER_BREAKPOINTS.cell` is the ladder's own "this is two cells" line) —
		// otherwise a 264 px strip would split into two columns of truncation.
		const split = box.landscape && box.w >= 2 * TIER_BREAKPOINTS.cell && upcoming.length > 0;

		// ── What to say ──────────────────────────────────────────────────────────
		// TWO floors under the step, because the facts and the queue do not outrank
		// it equally. A box two grid cells across renders a normal step title on ONE
		// line, so on a 264 × 124 strip the facts may have the second — reserving two
		// there buys 40 px of empty panel and leaves no room to say when the session
		// is (49% of the box covered). Below two cells a title always wraps, so two
		// lines is the floor. The QUEUE, ranked last, always leaves two standing.
		const floorLines = box.wide ? 1 : HEAD_MIN_LINES;
		const panelFloor = (n: number) => base.row + gap + (n * base.headLine + 2 * base.padY) + gap;
		const budget = rowsIn(box, { reserve: panelFloor(floorLines), rowPx: base.row });
		const facts = factsFor(box).slice(0, budget);
		// The queue is context, not action: beside the step it gets its own column's
		// full height; under the facts it takes what is left of the stricter budget,
		// so it is the first thing a small box drops. Gated on the ROOM, never on
		// `box.wide` — a 159 × 509 column is one cell across and has height for the
		// road ahead, and refusing it there is what left 66% of that box empty.
		const room =
			(split
				? rowsIn(box, { rowPx: base.row })
				: rowsIn(box, { reserve: panelFloor(HEAD_MIN_LINES), rowPx: base.row }) - facts.length) - 1;
		let queue = room > 0 ? upcoming.slice(0, room) : [];
		/** Rows that sit under the panel in THIS column, for a queue of `q` (the
		 *  split moves the queue into its own column, where it costs nothing here). */
		const rowsFor = (q: number) => facts.length + (split || !q ? 0 : q + 1);

		// ── How big to say it ────────────────────────────────────────────────────
		/** The height the whole composition occupies on rung `s`. */
		const measure = (s: Scale, withNote: boolean, stacked: number) => {
			const colW = split ? (box.w - SPLIT_GAP_PX) * SPLIT_MAIN : box.w;
			const textW = Math.max(24, colW - 2 * s.padX - (block ? BAR_PX : 0));
			const titleLines = Math.min(CLAMP.length, wrapLines(stepTitle || NO_STEP, s.headPx, textW));
			// The note is budgeted at its CLAMP, never at the estimate. Every other
			// box in this layout is bounded — the rows carry an explicit height, and
			// `lines` below is derived from the room that is left — so the note is
			// the one term a wrong guess could overflow, and {@link AVG_ADVANCE} is
			// calibrated on Inter while OpenDyslexic is half again as wide. Reserving
			// the clamp costs a line of budget on a short note and cannot clip on any
			// face the app ships.
			const noteLines = withNote ? NOTE_MAX_LINES : 0;
			const panel =
				2 * s.padY + titleLines * s.headLine + (noteLines ? gap + noteLines * s.bodyLine : 0);
			const under = stacked ? gap + stacked * s.row + (stacked - 1) * gap : 0;
			return { h: s.row + gap + panel + under, titleLines, noteLines };
		};

		// The note is the step in the person's own words — content, so it is decided
		// before any type step and it OUTRANKS THE QUEUE, which this file has always
		// called the last thing in and the first thing out: a note about the thing
		// you are doing beats one more line of the road behind it. So the queue gives
		// rows back until the note fits, and only then does the note give up.
		// (It can only get harder as the type grows, so the tier's own rung is the
		// whole question.) The old gate asked for `card` AND two title lines' worth
		// of room it then did not use, which dropped it from a 334 × 334 block whose
		// panel was two thirds empty.
		let note = false;
		if (noteText && stepTitle) {
			for (let q = queue.length; q >= 0; q--) {
				if (measure(base, true, rowsFor(q)).h <= box.h) {
					note = true;
					queue = queue.slice(0, q);
					break;
				}
			}
		}
		const stacked = rowsFor(queue.length);

		let i = SCALE_FLOOR[box.tier];
		for (let n = i + 1; n < SCALES.length; n++) {
			const m = measure(SCALES[n], note, stacked);
			if (m.titleLines > HEAD_GROW_LINES || m.h > box.h) break;
			i = n;
		}
		const s = SCALES[i];
		const m = measure(s, note, stacked);

		// The clamp is a CEILING the box can really afford, computed from the room
		// that is left rather than from the estimate above — so a title the estimate
		// got wrong still fits, and every line it allows is a line that fits whole.
		const under = stacked ? gap + stacked * s.row + (stacked - 1) * gap : 0;
		const inner =
			box.h - s.row - gap - under - 2 * s.padY - (m.noteLines ? gap + m.noteLines * s.bodyLine : 0);
		const lines = Math.max(floorLines, Math.min(CLAMP.length, Math.floor(inner / s.headLine)));
		return { facts, queue, lines, note, split, s };
	}

	/**
	 * The rung the EMPTY state reads at. One short line is all it may say (rule 3),
	 * so the only lever it has on rule 6 is the size of that line — and a 12 px
	 * sentence in the middle of a 616 × 932 box is the dead-40% failure with
	 * nothing else on the tile to hide behind. Same ramp, same fit.
	 *
	 * Two brakes, because this line is a quiet aside and not a headline: it stays
	 * on ONE line (a wrapped "No projects yet." reads as an announcement), and it
	 * never takes more than a quarter of the height it sits in.
	 */
	const EMPTY_MAX_SHARE = 4;
	function emptyScale(box: ContentBox): Scale {
		let i = SCALE_FLOOR[box.tier];
		for (let n = i + 1; n < SCALES.length; n++) {
			const s = SCALES[n];
			if (wrapLines(emptyLine, s.bodyPx, Math.max(24, box.w)) > 1) break;
			if (s.bodyLine * EMPTY_MAX_SHARE > box.h) break;
			i = n;
		}
		return SCALES[i];
	}

	/** The shell suppresses its header below `strip` (its `headerFrom` default),
	 *  so those tiers get the widget's icon on the project line instead — and it
	 *  drops the chevron on any single-cell-wide header, so those draw their own.
	 *  Both mirror the shell rather than guessing at it. */
	const headless = (t: ContentTier) => !tierAtLeast(t, 'strip');
</script>

<!-- The road ahead. "Then", never "Behind" — `ProjectHealth` already spends that
     word on lateness, and a queue heading must not read as one.
     Every row is a DIRECT child of the column that renders it, so the column's
     `justify-between` divides the residual between all of them rather than
     banking it in one band above a grouped block (rule 6). -->
{#snippet queueRows(s: Scale, steps: ProjectStep[])}
	<span
		class="flex min-w-0 shrink-0 items-center {s.label} font-medium tracking-wide text-muted-foreground/80 uppercase"
		style="height:{s.row}px">Then</span
	>
	{#each steps as step (step.id)}
		<span
			class="flex min-w-0 shrink-0 items-center gap-1.5 {s.body} text-muted-foreground"
			style="height:{s.row}px"
		>
			<span class="size-1.5 shrink-0 rounded-full bg-muted-foreground/40"></span>
			<span class="min-w-0 flex-1 truncate">{step.title}</span>
		</span>
	{/each}
{/snippet}

<WidgetShell
	title="Project time"
	icon={FolderKanban}
	chevron
	{size}
	{editing}
	onActivate={canOpen ? openIt : undefined}
	label={openLabel}
>
	{#snippet children(box)}
		{#if loading}
			<!-- Shaped like what is coming: a label, the step, a fact under it. -->
			<div class="flex h-full min-h-0 w-full flex-col gap-1">
				<div class="h-3 w-2/5 shrink-0 animate-pulse rounded bg-muted/60"></div>
				<div class="min-h-0 w-full flex-1 animate-pulse rounded-lg bg-muted/40"></div>
				<div class="h-3 w-3/5 shrink-0 animate-pulse rounded bg-muted/60"></div>
			</div>
		{:else if !focal}
			{@const e = emptyScale(box)}
			<!-- Quiet on purpose. A stalled or finished project earns no red state,
			     no overdue marker and no "start something" nudge (§4.5). One short
			     line, and it OWNS the height rather than floating in the middle. -->
			<div class="flex h-full min-h-0 w-full flex-col items-center gap-1.5 text-muted-foreground">
				{#if headless(box.tier) && tierAtLeast(box.tier, 'micro')}
					<!-- Only where the shell has no header to carry the icon; above that
					     it would be the same glyph twice, floating over the line, and
					     below it the 20 px is the difference between the line fitting
					     and not. -->
					<FolderKanban class="size-5 shrink-0 text-primary/60" />
				{/if}
				<p class="flex min-h-0 w-full flex-1 items-center justify-center text-center {e.body}">
					{emptyLine}
				</p>
			</div>
		{:else}
			{@const L = layoutFor(box)}
			{@const s = L.s}
			<div class="flex h-full min-h-0 w-full {L.split ? 'flex-row gap-3' : 'flex-col'}">
				<!-- The step, the parent it serves, and the facts under it. `min-w-0`
				     twice over, because without it on the flex ancestor `truncate`
				     does nothing.
				     FLAT children — the project line, the panel, every fact, every
				     queue row — so `justify-between` divides the residual between all
				     of them. Two `shrink-0` GROUPS pinned to the two edges saturated
				     the gallery's reach probe by construction while leaving a 600 px
				     hole in the middle of a 932 px tower; rule 6 weighs that the same
				     as the tinted rectangle it replaced. -->
				<div class="flex min-h-0 min-w-0 flex-1 flex-col justify-between gap-1">
					<div
						class="flex min-w-0 shrink-0 items-center gap-1 {s.body} font-medium text-muted-foreground"
						style="height:{s.row}px"
					>
						{#if headless(box.tier)}
							<FolderKanban class="{s.icon} shrink-0 text-primary" />
						{/if}
						<span class="min-w-0 flex-1 truncate">{focal.project.title}</span>
						{#if canOpen && !isWide(box.tier)}
							<ChevronRight class="{s.icon} shrink-0 text-muted-foreground/70" />
						{/if}
					</div>

					<!-- The accent is the SESSION's kind. With no session placed there
					     is no kind to take one from, and painting work blue over a
					     project the person calls leisure would be the surface
					     asserting a register they never declared.
					     It is a bar INSIDE the panel rather than a left border on it:
					     a 2 px border on a `rounded-lg` box paints as a stray arc at
					     the corners, and the bar stretches to whatever the title and
					     note really need. -->
					<div class="flex min-w-0 shrink-0 items-center gap-2 rounded-lg bg-muted/40 {s.pad}">
						{#if block}
							<span
								class="w-0.5 shrink-0 self-stretch rounded-full"
								style="background: var(--kind-{block.kind})"
							></span>
						{/if}
						{#if stepTitle}
							<span class="flex min-w-0 flex-1 flex-col gap-1">
								<span
									class="{CLAMP[L.lines - 1]} {s.head} font-medium text-foreground {tierAtLeast(
										box.tier,
										'card'
									)
										? 'font-display font-semibold tracking-tight'
										: ''}">{stepTitle}</span
								>
								{#if L.note}
									<span class="line-clamp-2 {s.body} text-muted-foreground">{noteText}</span>
								{/if}
							</span>
						{:else}
							<span class="min-w-0 flex-1 truncate {s.head} text-muted-foreground">{NO_STEP}</span>
						{/if}
					</div>

					{#each L.facts as f (f.key)}
						{@const Icon = f.icon}
						<span
							class="flex min-w-0 shrink-0 items-center gap-1.5 {s.body} {f.own
								? 'text-foreground'
								: 'text-muted-foreground'}"
							style="height:{s.row}px"
						>
							<Icon class="{s.icon} shrink-0 opacity-70" />
							{#if f.lead}<span class="sr-only">{f.lead} </span>{/if}
							<span class="min-w-0 flex-1 truncate">{f.text}</span>
							{#if f.tail}<span class="sr-only"> {f.tail}</span>{/if}
							{#if f.rough}<span class="sr-only">, {ROUGH_HINT}</span>{/if}
						</span>
					{/each}
					{#if !L.split && L.queue.length}
						{@render queueRows(s, L.queue)}
					{/if}
				</div>

				{#if L.split && L.queue.length}
					<!-- Two columns only where both get a real cell of width, so the road
					     ahead uses the room a 616 × 300 board cell really has. It spreads
					     over its own column exactly as the step's does, so the two read
					     as one baseline grid rather than one stack and one lump. -->
					<div class="flex min-w-0 shrink-0 basis-[38%] flex-col justify-between gap-1">
						{@render queueRows(s, L.queue)}
					</div>
				{/if}
			</div>
		{/if}
	{/snippet}
</WidgetShell>
