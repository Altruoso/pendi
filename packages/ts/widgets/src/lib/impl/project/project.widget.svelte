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
	// are three wrong answers to that. Stretching the tinted panel gave a
	// 616 × 932 tower one rectangle 642 px tall around a single line of text.
	// Anchoring two groups to the two edges (`justify-between` over a `shrink-0`
	// subject and a `shrink-0` fact block) replaced it with a 600 px HOLE — and
	// passed the gallery's fill probe by construction, because that probe scores
	// the bounding box of the leaves and two edge-pinned lumps span it perfectly.
	// Spreading FLAT children with `justify-between` fixed the hole and broke the
	// composition instead: the residual went to every leaf equally, so "Then" sat
	// as far from its own first step as two unrelated facts sat from each other,
	// and a heading that far from its list is not a heading. DESIGN.md § Layout
	// is explicit the other way — section gaps > intra-section gaps. So the
	// surplus is spent, in this order:
	//
	//   1. MORE TO SAY. The note, the queue and the facts are gated on the room
	//      that is really there (`rowsIn`), never on the token or on a width flag:
	//      a 159 × 509 column has the height for the road ahead, and the queue
	//      used to be refused it for being one cell wide.
	//   2. BIGGER TO SAY IT. {@link SCALES} is ONE type ramp for the whole
	//      composition and the step on it is CHOSEN BY FITTING — the largest at
	//      which everything still fits whole, on BOTH axes ({@link oneLiners}).
	//      A 616 × 616 block ends up with a 36 px headline where the tier table
	//      alone said 18, which is the difference between a panel and a postage
	//      stamp in the corner of it.
	//   3. THE AIR, DIVIDED BY THE ROW — not poured into two holes. The body is
	//      three blocks: the subject (project line + panel), the facts, the road
	//      ahead ("Then" + its steps). Handing the whole residual to the two group
	//      BOUNDARIES filled the box on paper and produced a 300 × 932 column that
	//      was 68% ink-free gutter — two 320 px voids with three tiny clusters
	//      marooned between them, which the reach probe scores 100% and the band
	//      probe under-reads because it only reports the TALLEST single strip.
	//      Capping the gutters is not the answer either: the remainder then falls
	//      at the bottom as one void bigger than either it replaced.
	//      So every ROW grows too. Each row and each gutter takes an equal share of
	//      the free space (`flex-grow`, so CSS divides what is really left rather
	//      than what this file predicted): a row's text stays centred in a taller
	//      box, and because a row's growth lands half above and half below its
	//      text, a group boundary ends up almost exactly TWICE an intra-group gap
	//      — the ratio DESIGN.md § Layout asks for, arrived at rather than
	//      asserted. Nothing is capped, so nothing is left over.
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
	const projectTitle = $derived(focal?.project.title ?? '');
	/** A step title as it is COMPARED and displayed — no trailing punctuation, so
	 *  "Shoot the process photos." and "Shoot the process photos" are one step. */
	const plain = (s: string) => s.replace(/[.\s]+$/, '');
	/** Every blocker, none quietly dropped, and no doubled full stop when a step
	 *  title already ends in one. */
	const blockers = $derived((focal?.blockers ?? []).map(plain).filter(Boolean));
	/** Minutes the person themselves logged — only on a project they declared
	 *  work-register (§4.1): a counter on something done for its own sake costs
	 *  enjoyment, and opting in does not protect against it. */
	const loggedMin = $derived(focal?.measurable ? focal.loggedTodayMin : 0);
	/**
	 * The road ahead, MINUS whatever is already named as a blocker.
	 *
	 * `focal.blockers` are step titles read off the block, and `focal.upcoming` is
	 * every unstarted non-focal step — so the step you are waiting on is BOTH the
	 * "Waiting on X" fact and, without this, the first "Then" row. That is the
	 * same string printed twice on a 159 px column where it costs two of seven
	 * rows, and rule 2 asks for the top N FACTS: a repeated string is not a second
	 * fact. The blocker keeps the higher-ranked row it already has; the road ahead
	 * starts after it.
	 */
	const upcoming = $derived<ProjectStep[]>(
		(focal?.upcoming ?? []).filter((s) => !blockers.includes(plain(s.title)))
	);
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

	/** One single-line row under (or beside) the step, in both of the forms it
	 *  knows how to say itself. */
	interface Fact {
		key: string;
		icon: Component<{ class?: string }>;
		/** The fullest form — the datum with its framing. */
		long: string;
		/** What the row says when `long` will not fit on ONE line: the same datum
		 *  with the framing dropped. Absent when the fact has only one form. */
		short?: string;
		/** Words `short` drops from the FRONT of `long` but a screen reader still
		 *  needs (the icon carries them for a sighted reader; nothing carries them
		 *  for a listener). Rendered `sr-only`, ahead of the text. */
		lead?: string;
		/** The same, at the END — the word a narrow row cuts off rather than the
		 *  one it opens with. */
		tail?: string;
		/** A rough window carries its gloss for a screen reader. */
		rough?: boolean;
		/** The person's own doing rather than the plan's — reads at full contrast. */
		own?: boolean;
	}

	/** A fact resolved against the rung and column it will really be drawn in. */
	interface Row extends Omit<Fact, 'long' | 'short'> {
		text: string;
	}

	/**
	 * The facts, both ways round. WHICH form a row uses is decided later, by
	 * whether the long one fits on one line in the column it lands in
	 * ({@link layoutFor}) — never by a width flag. `box.wide` was a proxy for
	 * "is there room for the framing", and a proxy that answers on the cell's
	 * width cannot see that the type has since grown: it is what put
	 * "Waiting on Shoot th…" on a 300 px column while the 300 px TILE above it
	 * showed the same fact whole.
	 */
	const factsOf = $derived.by<Fact[]>(() => {
		if (!focal) return [];
		const rows: Fact[] = [];
		if (block && say.isRough(block)) {
			rows.push({
				key: 'when',
				icon: Hourglass,
				long: say.label(block),
				short: say.where(block),
				rough: true
			});
		} else if (block) {
			const range = `${clockOf(block.start)}–${clockOf(block.end)}`;
			rows.push({
				key: 'when',
				icon: Clock3,
				long: sessionMin > 0 ? `${range} · ${shortDuration(sessionMin)}` : range,
				short: clockOf(block.start)
			});
		} else {
			// A datum, not a nudge: the session simply has no time on it yet.
			rows.push({ key: 'when', icon: Clock3, long: 'No time set yet' });
		}
		// The dependency is named, not hidden: a step severed from what it waits on
		// is the one that gets delayed forever (§0.0). Its short form drops the
		// PREFIX and never a blocker: "Waiting on " is 11 characters of an ~98 px
		// line, and spending them on the framing truncated the blocker's own name
		// away ("Waiting on S…") — a row that costs a row and delivers nothing.
		// Rule 5 governs how a fact is cut, not whether what survives still IS the
		// fact. The `Link2` icon says "waiting on" to a sighted reader; `lead` says
		// it to everyone else.
		if (blockers.length)
			rows.push({
				key: 'waiting',
				icon: Link2,
				long: `Waiting on ${blockers.join(', ')}`,
				short: blockers.join(', '),
				lead: 'Waiting on'
			});
		// "today" is the first word off the end of this row on one cell of width
		// ("45m logged to…"), and losing a row's last word to an ellipsis is the
		// same rule-2 failure as losing the blocker's name to its prefix. It is
		// also the least of the three facts: the board is already showing ONE day
		// and says which in its own header. So a narrow row says the datum and the
		// verb, and a listener still gets the day.
		if (loggedMin > 0) {
			const logged = `${shortDuration(loggedMin)} logged`;
			rows.push({
				key: 'logged',
				icon: Timer,
				long: ctx.isToday ? `${logged} today` : logged,
				...(ctx.isToday ? { short: logged, tail: 'today' } : {}),
				own: true
			});
		}
		return rows;
	});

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
		/** The leading icon on a fact or queue row: class, and the pixels it takes
		 *  off the row's text width (a rung whose arithmetic disagrees with its own
		 *  class is exactly how a row ellipsises the datum it exists to show). */
		icon: string;
		iconPx: number;
		/** The gap WITHIN a group of rows. Section gaps are `2 ×` this — DESIGN.md
		 *  § Layout: "section gaps > intra-section gaps". It grows with the type,
		 *  because 4 px between two 44 px rows is not air, it is a collision. */
		gap: number;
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
			iconPx: 12,
			gap: 4,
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
			iconPx: 12,
			gap: 4,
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
			iconPx: 14,
			gap: 4,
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
			iconPx: 16,
			gap: 6,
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
			iconPx: 16,
			gap: 6,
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
			iconPx: 20,
			gap: 8,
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
			iconPx: 20,
			gap: 8,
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
			iconPx: 24,
			gap: 10,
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
	 * HEADING wraps without measuring it.
	 *
	 * Deliberately GENEROUS (Inter measures ~0.50 for this copy; the app also ships
	 * Atkinson and OpenDyslexic, which measure ~0.75). Erring wide can only
	 * over-count lines, which can only choose a SMALLER rung — so a bad estimate
	 * under-fills by a step and can never clip. The clamp the panel is finally
	 * given is computed from the room that is really left, not from this. The step
	 * title also renders in `font-display` above `card`, a different face again,
	 * which is the other reason this one stays an estimate: it is a height budget
	 * with a safe direction to be wrong in, not a verdict about a row's text.
	 *
	 * A ROW'S FIT is not estimated at all — see {@link fitProbes}.
	 */
	const AVG_ADVANCE = 0.62;
	/** The kind bar plus its gap, when a session placed one. */
	const BAR_PX = 10;
	/** `gap-1.5` — between a row's icon (or bullet) and its text. */
	const ROW_ICON_GAP_PX = 6;
	/** `size-1.5` — a queue row's bullet. */
	const BULLET_PX = 6;
	/** `gap-1` — between the project line's own parts. */
	const LEAD_GAP_PX = 4;
	/** The split layout's own geometry: `gap-3` between two columns and the queue
	 *  on `basis-[38%]`, so the step's column is everything else. Both columns are
	 *  computed the way flexbox really lays them out — `basis` is a share of the
	 *  WHOLE row and the gap comes off the flexible column, not off both. */
	const SPLIT_GAP_PX = 12;
	const SPLIT_QUEUE = 0.38;

	/** Lines `text` takes at `fontPx` in `widthPx`. See {@link AVG_ADVANCE}. */
	const wrapLines = (text: string, fontPx: number, widthPx: number): number =>
		text ? Math.max(1, Math.ceil((text.length * fontPx * AVG_ADVANCE) / Math.max(1, widthPx))) : 0;

	/**
	 * A ROW'S FIT IS MEASURED, NEVER ESTIMATED — every candidate string, in the
	 * face the person is reading, at the type class the row will really be drawn
	 * in.
	 *
	 * An average advance cannot answer this question, and no slack constant can
	 * rescue it, because THE ERROR IS PER STRING RATHER THAN GLOBAL. A sample
	 * mixing narrow and wide letters measured ~4% lighter than "Waiting on Shoot
	 * the process photos", so a sample-derived advance said a 334 px row fitted
	 * when it missed by a character and a half: the 334 × 509 tower printed
	 * "Waiting on Shoot the process phot…" while the 334 × 334 block ABOVE it
	 * printed the same fact whole. That is the rule-2 inversion this gate exists to
	 * stop — a taller box showing less — and widening the slack to cover it costs
	 * Inter the framing on rows with room to spare, while narrowing it costs
	 * OpenDyslexic the blocker's name. Both directions are wrong at once because
	 * the quantity being approximated is not a constant.
	 *
	 * So the strings are asked instead of modelled. Each renders once per type
	 * class the ramp can put it on, in a hidden zero-box probe, and the layout
	 * reads back real widths — a ResizeObserver catches the person switching faces
	 * in settings and `document.fonts.ready` catches a webfont landing after first
	 * paint. Until any of that has happened {@link PRE_MEASURE_ADVANCE} stands, so
	 * SSR and the first frame still render something sane.
	 */
	interface FitProbe {
		text: string;
		/** The project line is `font-medium`; a fact row is not, and 500-weight is
		 *  measurably wider than 400 at the same size — measuring the wrong weight
		 *  is just a subtler version of the estimate this replaces. */
		bold: boolean;
	}
	const fitProbes = $derived.by<FitProbe[]>(() => {
		const out: FitProbe[] = [];
		const add = (text: string, bold: boolean) => {
			if (!text || out.some((p) => p.text === text && p.bold === bold)) return;
			out.push({ text, bold });
		};
		add(projectTitle, true);
		for (const f of factsOf) {
			add(f.long, false);
			if (f.short) add(f.short, false);
		}
		for (const q of upcoming) add(q.title, false);
		return out;
	});
	/** One probe per distinct body CLASS the ramp can put a row on — the class and
	 *  not the pixel size, because a Tailwind type step may carry letter-spacing
	 *  with it and a string measured without that is measured wrong. */
	const BODY_CLASSES = [...new Set(SCALES.map((s) => s.body))];
	const fitKey = (cls: string, text: string, bold: boolean) =>
		`${cls}\u0000${bold ? 'b' : 'r'}${text}`;
	let probeEl = $state<HTMLElement | null>(null);
	/** Keyed by {@link fitKey} — a plain record, replaced wholesale, so the layout
	 *  never reads a half-written table. */
	let fitW = $state<Record<string, number>>({});
	$effect(() => {
		const root = probeEl;
		// Read so the probe is re-observed when the copy itself changes (a new
		// minute's clock string, a step edited under the tile).
		const probes = fitProbes;
		if (!root) return;
		const read = () => {
			const next: Record<string, number> = {};
			let n = 0;
			for (const el of root.querySelectorAll<HTMLElement>('[data-fit]')) {
				const [ci, pi] = (el.dataset.fit ?? '').split('-').map(Number);
				const cls = BODY_CLASSES[ci];
				const p = probes[pi];
				if (!cls || !p) continue;
				const w = el.getBoundingClientRect().width;
				if (w > 0) {
					next[fitKey(cls, p.text, p.bold)] = w;
					n++;
				}
			}
			if (n) fitW = next;
		};
		read();
		document.fonts?.ready.then(read).catch(() => {});
		if (typeof ResizeObserver === 'undefined') return;
		const ro = new ResizeObserver(read);
		for (const el of root.querySelectorAll('[data-fit]')) ro.observe(el);
		return () => ro.disconnect();
	});

	/**
	 * The pre-measure fallback, for the one frame before the probe has reported (and
	 * for SSR). Erring WIDE on purpose: the widest face the app ships measures
	 * ~0.75, so 0.8 can only over-state a string, and over-stating can only pick the
	 * shorter form or the smaller rung — never truncate one.
	 */
	const PRE_MEASURE_ADVANCE = 0.8;
	/** Half a pixel of rounding guard. Layout resolves in 1/64ths and the column's
	 *  width descends from a `clientWidth`, so a row judged EXACTLY equal to its
	 *  column is a coin flip. Not slack: it does not scale with the string, so it
	 *  cannot swallow a per-string error the way a percentage did. */
	const FIT_EPSILON = 0.5;
	/** Does this row still say itself on ONE line at this rung, in the face the
	 *  person is actually reading? */
	const oneLine = (text: string, bold: boolean, s: Scale, widthPx: number): boolean => {
		if (!text) return true;
		const avail = Math.max(1, widthPx);
		const w = fitW[fitKey(s.body, text, bold)];
		return w === undefined
			? text.length * s.bodyPx * PRE_MEASURE_ADVANCE <= avail
			: w + FIT_EPSILON <= avail;
	};

	const NO_STEP = 'No step picked yet';

	interface Layout {
		/** The facts that fit whole, in decision order, each already resolved to the
		 *  form its column can really hold. */
		facts: Row[];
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
		const base = SCALES[SCALE_FLOOR[box.tier]];
		// Beside, not under, only when BOTH columns get a real grid cell of width
		// (`TIER_BREAKPOINTS.cell` is the ladder's own "this is two cells" line) —
		// otherwise a 264 px strip would split into two columns of truncation.
		const split = box.landscape && box.w >= 2 * TIER_BREAKPOINTS.cell && upcoming.length > 0;
		/** The column the step, its facts and (unsplit) the road ahead live in, and
		 *  the one the split hands the queue. */
		const mainW = split ? box.w * (1 - SPLIT_QUEUE) - SPLIT_GAP_PX : box.w;
		const queueW = split ? box.w * SPLIT_QUEUE : box.w;

		// ── What to say ──────────────────────────────────────────────────────────
		// TWO floors under the step, because the facts and the queue do not outrank
		// it equally. A box two grid cells across renders a normal step title on ONE
		// line, so on a 264 × 124 strip the facts may have the second — reserving two
		// there buys 40 px of empty panel and leaves no room to say when the session
		// is (49% of the box covered). Below two cells a title always wraps, so two
		// lines is the floor. The QUEUE, ranked last, always leaves two standing.
		const floorLines = box.wide ? 1 : HEAD_MIN_LINES;
		/** A section gap is TWICE an intra-group one, and the body pays one for each
		 *  group boundary below the subject. */
		const section = (s: Scale) => 2 * s.gap;
		const panelFloor = (n: number) =>
			base.row + base.gap + (n * base.headLine + 2 * base.padY) + section(base);
		const budget = rowsIn(box, {
			reserve: panelFloor(floorLines),
			rowPx: base.row,
			gap: base.gap
		});
		const facts = factsOf.slice(0, budget);
		// The queue is context, not action: beside the step it gets its own column's
		// full height; under the facts it takes what is left of the stricter budget,
		// so it is the first thing a small box drops. Gated on the ROOM, never on
		// `box.wide` — a 159 × 509 column is one cell across and has height for the
		// road ahead, and refusing it there is what left 66% of that box empty.
		const room =
			(split
				? rowsIn(box, { rowPx: base.row, gap: base.gap })
				: rowsIn(box, {
						reserve: panelFloor(HEAD_MIN_LINES) + section(base),
						rowPx: base.row,
						gap: base.gap
					}) - facts.length) - 1;
		let queue = room > 0 ? upcoming.slice(0, room) : [];
		/** The road-ahead group's rows — its "Then" heading and its steps — as they
		 *  cost height in THIS column (the split moves them into their own, where
		 *  they cost this one nothing). */
		const roadRows = (q: number) => (split || !q ? 0 : q + 1);

		// ── How big to say it ────────────────────────────────────────────────────
		/** A group of `n` single-line rows, welded at the intra-group gap. */
		const groupH = (s: Scale, n: number) => (n ? n * s.row + (n - 1) * s.gap : 0);
		/** The height the whole composition occupies on rung `s`. */
		const measure = (s: Scale, withNote: boolean, nFacts: number, nRoad: number) => {
			const textW = Math.max(24, mainW - 2 * s.padX - (block ? BAR_PX : 0));
			const titleLines = Math.min(CLAMP.length, wrapLines(stepTitle || NO_STEP, s.headPx, textW));
			// The note is budgeted at its CLAMP, never at the estimate. Every other
			// box in this layout is bounded — the rows carry an explicit height, and
			// `lines` below is derived from the room that is left — so the note is
			// the one term a wrong guess could overflow, and {@link AVG_ADVANCE} sits
			// well under the widest face the app ships. Reserving
			// the clamp costs a line of budget on a short note and cannot clip on any
			// face the app ships.
			const noteLines = withNote ? NOTE_MAX_LINES : 0;
			const panel =
				2 * s.padY + titleLines * s.headLine + (noteLines ? s.gap + noteLines * s.bodyLine : 0);
			const under =
				(nFacts ? section(s) + groupH(s, nFacts) : 0) + (nRoad ? section(s) + groupH(s, nRoad) : 0);
			return { h: s.row + s.gap + panel + under, titleLines, noteLines, under };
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
				if (measure(base, true, facts.length, roadRows(q)).h <= box.h) {
					note = true;
					queue = queue.slice(0, q);
					break;
				}
			}
		}
		const nRoad = roadRows(queue.length);

		/**
		 * Rule 2 on the OTHER axis: does every row this rung will draw still say
		 * itself on ONE line?
		 *
		 * Height alone used to decide growth, so a TALLER box at the SAME width
		 * showed LESS — a 300 × 932 column ellipsised "Waiting on Shoot th…" while
		 * the 300 × 300 tile above it printed the whole fact, and OpenDyslexic lost
		 * the blocker's name outright. Growth may buy bigger words; it may not buy
		 * them by cutting the datum. Truncation a rung ALREADY has at the tier's own
		 * floor is rule 5 working as designed and never vetoes growth — what is
		 * forbidden is truncation that growth CREATES.
		 *
		 * The verdict is the string's REAL width in the face on screen
		 * ({@link fitProbes}), not an average advance: the error in an average is
		 * per-string, so it is a few per cent either way on every row at once, and
		 * this row missed by 0.5% of its column.
		 */
		const factW = (s: Scale) => Math.max(24, mainW - s.iconPx - ROW_ICON_GAP_PX);
		/** The form a fact settles on at rung `s`: the fullest one its column can
		 *  hold on one line. */
		const formAt = (f: Fact, s: Scale) =>
			f.short && !oneLine(f.long, false, s, factW(s)) ? f.short : f.long;
		// What each fact says at the tier's OWN rung is the baseline growth has to
		// preserve. Test the shortest form instead and growth buys its type by
		// quietly dropping "Waiting on" from a 616 px row with ample room for it —
		// the same rule-2 inversion as the ellipsis, one word further along.
		const floorForm = facts.map((f) => formAt(f, base));
		const oneLiners = (s: Scale): boolean[] => {
			const leadW = Math.max(
				24,
				mainW -
					(headless(box.tier) ? s.iconPx + LEAD_GAP_PX : 0) -
					(canOpen && !isWide(box.tier) ? s.iconPx + LEAD_GAP_PX : 0)
			);
			const stepW = Math.max(24, queueW - BULLET_PX - ROW_ICON_GAP_PX);
			return [
				oneLine(projectTitle, true, s, leadW),
				...floorForm.map((text) => oneLine(text, false, s, factW(s))),
				...queue.map((q) => oneLine(q.title, false, s, stepW))
			];
		};
		const floorFits = oneLiners(base);
		/** The queue's own column, when it has one — it fills the box's whole height
		 *  there, so a rung that overflows it is out even when the main column fits. */
		const splitColH = (s: Scale) => (split ? groupH(s, queue.length + 1) : 0);

		let i = SCALE_FLOOR[box.tier];
		for (let n = i + 1; n < SCALES.length; n++) {
			const s = SCALES[n];
			const m = measure(s, note, facts.length, nRoad);
			if (m.titleLines > HEAD_GROW_LINES || m.h > box.h || splitColH(s) > box.h) break;
			if (!oneLiners(s).every((fits, k) => fits || !floorFits[k])) break;
			i = n;
		}
		const s = SCALES[i];
		const m = measure(s, note, facts.length, nRoad);

		// Each fact says itself as fully as its column can hold at the rung that won.
		// The framing goes before the datum does (rule 2) — the icon carries it for a
		// sighted reader and `lead`/`tail` carry it for everyone else.
		const rows: Row[] = facts.map((f) => {
			const { long, short, ...rest } = f;
			const text = formAt(f, s);
			return text === long
				? { ...rest, text, lead: undefined, tail: undefined }
				: { ...rest, text: short ?? long };
		});

		// The clamp is a CEILING the box can really afford, computed from the room
		// that is left rather than from the estimate above — so a title the estimate
		// got wrong still fits, and every line it allows is a line that fits whole.
		const inner =
			box.h -
			s.row -
			s.gap -
			m.under -
			2 * s.padY -
			(m.noteLines ? s.gap + m.noteLines * s.bodyLine : 0);
		const lines = Math.max(floorLines, Math.min(CLAMP.length, Math.floor(inner / s.headLine)));
		return { facts: rows, queue, lines, note, split, s };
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

	/**
	 * The empty state's MARK, in pixels — 0 only where one genuinely cannot be
	 * drawn.
	 *
	 * A type ramp alone cannot close a tall box with one sentence in it: the line
	 * is capped at a quarter of the height and at one line of the width, so the
	 * result was ~1% ink floating dead centre — rule 3's failure, which the reach
	 * probe misses only because the paragraph's BOX spans the body while its ink
	 * does not. So the line gets a mark to belong to, and the two read as one
	 * lockup instead of one orphan.
	 *
	 * IT IS DRAWN AT EVERY SIZE THAT CAN HOLD IT. Two earlier gates — `card` and
	 * up, and a mark worth at least ~22% of the height — both fired hardest
	 * exactly where the void was worst: a 159 × 509 phone column and a 300 × 932
	 * one kept the bare centred line, 44–47% of each measuring ink-free. The
	 * reasoning behind the share gate ("a 160 px glyph adrift in 880 px of
	 * nothing") had the arithmetic backwards. Centred, the mark can only SHRINK
	 * the void it sits in: dropping it takes the lockup from ~115 px of ink to
	 * ~14 and turns two 38% bands into two 47% ones. A smaller mark is worse than
	 * no mark only if it is not there.
	 *
	 * So the size is proportional and the only conditions are physical: it has to
	 * be big enough to read as a mark ({@link EMPTY_MARK_MIN_PX} — below that the
	 * small inline icon is the right answer), and the lockup has to FIT, or the
	 * mark buys reach by pushing the line out of the box.
	 *
	 * The shares are generous on both axes because the mark is the only ink an
	 * empty tile has to fill its box with, and because the void was measured in
	 * the boxes where one axis binds hard — a 159 px column (the width binds) and
	 * a 124 px tile (the height does). {@link EMPTY_MARK_MAX} is taste, not
	 * arithmetic: past roughly this size the folder stops reading as a mark and
	 * starts reading as a wireframe of one.
	 */
	const EMPTY_MARK_W_SHARE = 0.85;
	const EMPTY_MARK_H_SHARE = 0.62;
	const EMPTY_MARK_MIN_PX = 24;
	const EMPTY_MARK_MAX = 280;
	/** `gap-1.5` — between the mark and the line it belongs to. */
	const EMPTY_GAP_PX = 6;
	/**
	 * How the empty state's air divides: this much over the mark and under the
	 * line, one share between them.
	 *
	 * Equal thirds reach furthest, but the mark and its line stop reading as one
	 * thing the moment the gap between them equals the gap to the edge of the tile
	 * — the pair has to stay a pair (DESIGN.md § Layout: section gaps >
	 * intra-section gaps, the same rule the filled body obeys). Half again is the
	 * most separation the outside can take before a 124 × 404 corridor stops
	 * reaching its box; past 2 it does. It is the one number here settled against
	 * the probe rather than derived, because both constraints are real and they
	 * pull opposite ways.
	 */
	const EMPTY_EDGE_WEIGHT = 1.5;
	function emptyMarkPx(box: ContentBox, e: Scale): number {
		const px = Math.floor(
			Math.min(EMPTY_MARK_W_SHARE * box.w, EMPTY_MARK_H_SHARE * box.h, EMPTY_MARK_MAX)
		);
		if (px < EMPTY_MARK_MIN_PX) return 0;
		return px + EMPTY_GAP_PX + e.bodyLine <= box.h ? px : 0;
	}
	/**
	 * Lucide's stroke is 2 units of a 24-unit viewBox, so it scales WITH the glyph:
	 * a 280 px mark drawn straight would carry a 23 px stroke — a slab, not a mark.
	 * Held at a constant 2 px instead, the mark keeps one weight at every size and
	 * reads as the quiet watermark it is meant to be rather than a second headline.
	 */
	const emptyMarkStroke = (px: number) => Math.min(2, (2 * 24) / Math.max(1, px));

	/** The shell suppresses its header below `strip` (its `headerFrom` default),
	 *  so those tiers get the widget's icon on the project line instead — and it
	 *  drops the chevron on any single-cell-wide header, so those draw their own.
	 *  Both mirror the shell rather than guessing at it. */
	const headless = (t: ContentTier) => !tierAtLeast(t, 'strip');
</script>

<!-- The road ahead. "Then", never "Behind" — `ProjectHealth` already spends that
     word on lateness, and a queue heading must not read as one.
     ONE welded group, in both layouts: the heading and its steps sit at the same
     intra-group gap as any two facts, and the residual is divided BETWEEN groups
     (see the surplus note in the script). A heading a section-gap away from its
     own list has stopped being a heading — DESIGN.md § Layout, "section gaps >
     intra-section gaps". -->
{#snippet roadAhead(s: Scale, steps: ProjectStep[], grow: boolean)}
	<span
		class="flex min-w-0 shrink-0 items-center {s.label} font-medium tracking-wide text-muted-foreground/80 uppercase"
		style="min-height:{s.row}px;flex-grow:{grow ? 1 : 0}">Then</span
	>
	{#each steps as step (step.id)}
		<span
			class="flex min-w-0 shrink-0 items-center gap-1.5 {s.body} text-muted-foreground"
			style="min-height:{s.row}px;flex-grow:{grow ? 1 : 0}"
		>
			<span class="size-1.5 shrink-0 rounded-full bg-muted-foreground/40"></span>
			<span class="min-w-0 flex-1 truncate">{step.title}</span>
		</span>
	{/each}
{/snippet}

<!-- A group BOUNDARY's share of the residual — one share, the same one a row
     takes, which is what makes a boundary read as twice an intra-group gap
     without either being computed (see the surplus note in the script). Empty and
     unlabelled on purpose: it paints nothing, so it buys the tile no reach it has
     not earned. -->
{#snippet gutter(weight: number)}
	<span class="min-h-0 w-full" style="flex:{weight} 1 0%" aria-hidden="true"></span>
{/snippet}

<WidgetShell
	title="Project time"
	icon={FolderKanban}
	chevron={canOpen}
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
			{@const mark = emptyMarkPx(box, e)}
			<!-- Quiet on purpose. A stalled or finished project earns no red state,
			     no overdue marker and no "start something" nudge (§4.5). One short
			     line — and wherever a mark fits, a mark for it to belong to, so the
			     tile is a composition that owns its box rather than a sentence adrift
			     in the middle of one.
			     THE AIR IS DIVIDED, HERE TOO. Centring the pair as one lump is right
			     in a square tile and wrong in a 159 × 509 corridor, where it leaves
			     ~38% dead above it and the same below. Three equal gutters — over the
			     mark, between the pair, under the line — collapse to nothing when
			     there is nothing to divide (a 124 px tile keeps its tight lockup) and
			     open into an even three-part composition when the box is a column.
			     Same rule as the filled state: the surplus goes to the parts, never
			     into one hole. -->
			<div class="flex h-full min-h-0 w-full flex-col items-center gap-1.5 text-muted-foreground">
				{#if mark}
					{@render gutter(EMPTY_EDGE_WEIGHT)}
					<FolderKanban
						class="shrink-0 text-primary/25"
						style="width:{mark}px;height:{mark}px;stroke-width:{emptyMarkStroke(mark)}"
					/>
					{@render gutter(1)}
					<p class="w-full shrink-0 truncate text-center {e.body}">{emptyLine}</p>
					{@render gutter(EMPTY_EDGE_WEIGHT)}
				{:else}
					<!-- No room for a mark at all. The shell's own header carries the icon
					     wherever it has one; below `strip` it has none, and there the 20 px
					     is the difference between the line fitting and not. -->
					{#if headless(box.tier) && tierAtLeast(box.tier, 'micro')}
						<FolderKanban class="size-5 shrink-0 text-primary/60" />
					{/if}
					<p class="flex min-h-0 w-full flex-1 items-center justify-center text-center {e.body}">
						{emptyLine}
					</p>
				{/if}
			</div>
		{:else}
			{@const L = layoutFor(box)}
			{@const s = L.s}
			<div class="flex h-full min-h-0 w-full {L.split ? 'flex-row gap-3' : 'flex-col'}">
				<!-- The step, the parent it serves, and the facts under it. `min-w-0`
				     twice over, because without it on the flex ancestor `truncate`
				     does nothing.
				     THREE GROUPS — the subject, the facts, the road ahead — welded
				     internally at `s.gap`, parted by a gutter, and EVERY row and
				     gutter taking an equal `flex-grow` share of what is really left.
				     Flat children under `justify-between` divided the residual between
				     every leaf and dissolved the composition ("Then" as far from its
				     own first step as two unrelated facts were from each other);
				     giving it all to the two boundaries instead rebuilt the hole one
				     size larger (68% of a 300 × 932 column was gutter). A share per
				     row lands the air as rhythm, and a boundary still reads as twice
				     an intra-group gap because a row's own share falls half above and
				     half below its text. -->
				<div class="flex min-h-0 min-w-0 flex-1 flex-col" style="gap:{s.gap}px">
					<!-- THE SUBJECT: what this is, and what it is part of. -->
					<div class="flex min-w-0 shrink-0 flex-col" style="gap:{s.gap}px">
						<div
							class="flex min-w-0 shrink-0 items-center gap-1 {s.body} font-medium text-muted-foreground"
							style="height:{s.row}px"
						>
							{#if headless(box.tier)}
								<FolderKanban class="{s.icon} shrink-0 text-primary" />
							{/if}
							<span class="min-w-0 flex-1 truncate">{projectTitle}</span>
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
								<span class="flex min-w-0 flex-1 flex-col" style="gap:{s.gap}px">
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
								<span class="min-w-0 flex-1 truncate {s.head} text-muted-foreground">{NO_STEP}</span
								>
							{/if}
						</div>
					</div>

					<!-- THE FACTS, in decision order. The group takes one share of the
					     residual per ROW it holds and passes each row its own, so the air
					     lands as rhythm inside the list rather than as a hole beside it. -->
					{#if L.facts.length}
						{@render gutter(1)}
						<div
							class="flex min-w-0 shrink-0 flex-col"
							style="gap:{s.gap}px;flex-grow:{L.facts.length}"
						>
							{#each L.facts as f (f.key)}
								{@const Icon = f.icon}
								<span
									class="flex min-w-0 shrink-0 items-center gap-1.5 {s.body} {f.own
										? 'text-foreground'
										: 'text-muted-foreground'}"
									style="min-height:{s.row}px;flex-grow:1"
								>
									<Icon class="{s.icon} shrink-0 opacity-70" />
									{#if f.lead}<span class="sr-only">{f.lead} </span>{/if}
									<span class="min-w-0 flex-1 truncate">{f.text}</span>
									{#if f.tail}<span class="sr-only"> {f.tail}</span>{/if}
									{#if f.rough}<span class="sr-only">, {ROUGH_HINT}</span>{/if}
								</span>
							{/each}
						</div>
					{/if}

					<!-- THE ROAD AHEAD, where it did not get its own column. -->
					{#if !L.split && L.queue.length}
						{@render gutter(1)}
						<div
							class="flex min-w-0 shrink-0 flex-col"
							style="gap:{s.gap}px;flex-grow:{L.queue.length + 1}"
						>
							{@render roadAhead(s, L.queue, true)}
						</div>
					{/if}
				</div>

				{#if L.split && L.queue.length}
					<!-- Two columns only where both get a real cell of width, so the road
					     ahead uses the room a 616 × 300 board cell really has. It is ONE
					     welded block, centred in its column: spread over the column with
					     `justify-between` it landed on a pitch of its own — three steps
					     ~74 px apart against the facts' ~41 px, aligned with nothing but
					     the last row, and a 54 px hole under its own heading that grew to
					     the whole column whenever the queue came down to one step. That is
					     also why its rows do NOT take the residual the main column's do:
					     this column holds a different number of rows, so an equal share
					     here would be a different pitch, and two columns beating at two
					     tempos is the thing being avoided. -->
					<div
						class="flex min-w-0 shrink-0 basis-[38%] flex-col justify-center"
						style="gap:{s.gap}px"
					>
						{@render roadAhead(s, L.queue, false)}
					</div>
				{/if}
			</div>
		{/if}
	{/snippet}
</WidgetShell>

<!-- THE STRINGS THEMSELVES, asked rather than modelled — see `fitProbes`. Every
     candidate row, once per type class the ramp can put it on, so the fit verdict
     is a measurement and not an average.
     `invisible` rather than `sr-only`: each sample has to lay out at its real
     width to be measurable, it must not be announced, and `visibility: hidden` is
     the one state the ink probe already skips, so it buys the tile no reach it has
     not earned.
     The 0 × 0 clipping wrapper is the load-bearing part. `position: fixed` resolves
     against the nearest TRANSFORMED ancestor, not the viewport, and gridstack
     transforms a cell while it is dragged — so a bare fixed span would suddenly
     measure ~440 px inside a 124 px cell and add that to the cell's scrollable
     overflow, which gridstack's own `overflow-y: auto` turns into a scrollbar
     around a tile that fits. A zero-box wrapper contributes none, and clipping
     the paint costs nothing that is already invisible: `getBoundingClientRect`
     still reports each sample's own natural width. `w-max` + `whitespace-pre` is
     what stops the 0 px wrapper wrapping every sample to one glyph per line. -->
<span
	aria-hidden="true"
	class="pointer-events-none invisible fixed top-0 left-0 h-0 w-0 overflow-hidden"
>
	<span bind:this={probeEl}>
		{#each BODY_CLASSES as cls, ci (cls)}
			{#each fitProbes as p, pi ((p.bold ? 'b' : 'r') + p.text)}
				<span
					data-fit="{ci}-{pi}"
					class="block w-max whitespace-pre {cls} {p.bold ? 'font-medium' : ''}">{p.text}</span
				>
			{/each}
		{/each}
	</span>
</span>
