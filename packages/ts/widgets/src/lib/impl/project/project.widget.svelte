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
	//                      as an accent, clamped to the lines the box can hold
	//   the facts        · `rowsIn` says how many single-line rows fit WHOLE, in
	//                      decision order: when it sits, what it waits on, what
	//                      you put in — then the queue behind it if rows remain
	//
	// The step is the headline and the project the label above it because the step
	// is the actionable fact (rule 2) — the parent stays beside it so the sub-goal
	// is never severed from what it serves, which is the only thing focal.ts asks.
	//
	// Two groups, top and bottom (`justify-between`): the subject anchored up, the
	// facts down. A box with more height than this widget has content spends the
	// difference as air between two whole blocks. Stretching the panel instead
	// gave a 616 × 932 tower one tinted rectangle 642 px tall around a single line
	// of text — which is rule 6's dead 40% wearing a background, and the reason
	// the panel is sized by its own text rather than by the box.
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
		ROW_PX,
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
		// is the one that gets delayed forever (§0.0). It truncates on a narrow
		// box, which is the rule (5) — it never silently disappears.
		if (blockers.length)
			rows.push({ key: 'waiting', icon: Link2, text: `Waiting on ${blockers.join(', ')}` });
		if (loggedMin > 0)
			rows.push({
				key: 'logged',
				icon: Timer,
				text: `${shortDuration(loggedMin)} logged${ctx.isToday ? ' today' : ''}`,
				own: true
			});
		return rows;
	}

	// ── Type and geometry, per tier ────────────────────────────────────────────
	// Each pair is a class AND the pixels it is, because `rowsIn` budgets in
	// pixels and a class the budget disagrees with is how a layout overflows.

	/** The step panel's padding — 6 px a side is already 12% of a 98 px rail. */
	const PANEL_PAD: Record<ContentTier, { class: string; px: number }> = {
		nano: { class: 'px-1.5 py-1', px: 4 },
		micro: { class: 'px-2 py-1.5', px: 6 },
		strip: { class: 'px-2 py-1.5', px: 6 },
		rail: { class: 'px-2 py-1.5', px: 6 },
		card: { class: 'px-3 py-2', px: 8 },
		rich: { class: 'px-3.5 py-2.5', px: 10 }
	};
	/** The step's type step, and the line box it really occupies. */
	const HEAD_TEXT: Record<ContentTier, string> = {
		nano: 'text-[11px] leading-tight',
		micro: 'text-sm leading-snug',
		strip: 'text-sm leading-snug',
		rail: 'text-xs leading-snug',
		card: 'text-base leading-snug',
		rich: 'text-lg leading-snug'
	};
	/** Rounded UP off `HEAD_TEXT`'s own step (`leading-snug` = 1.375): a budget
	 *  that rounds down is a budget that overflows by a fraction of a line. */
	const HEAD_LINE_PX: Record<ContentTier, number> = {
		nano: 14,
		micro: 20,
		strip: 20,
		rail: 17,
		card: 22,
		rich: 25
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
	/** The step's own note, `text-xs leading-snug`, clamped to two lines. */
	const NOTE_LINE_PX = 17;
	const NOTE_BLOCK_PX = ROW_GAP_PX + 2 * NOTE_LINE_PX;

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
	}

	/**
	 * Rule 2 as arithmetic: how many rows fit WHOLE once the project line and the
	 * step's own minimum are paid for, and what the panel that is left can paint.
	 *
	 * `reserve` is everything else in this body — `box.h` is the whole body, so a
	 * bare `rowsThatFit(box.h, …)` would budget the step's height twice.
	 */
	function layoutFor(box: ContentBox): Layout {
		const row = ROW_PX[box.tier];
		const gap = ROW_GAP_PX;
		const pad = PANEL_PAD[box.tier].px;
		const line = HEAD_LINE_PX[box.tier];
		// TWO floors under the step, because the facts and the queue do not outrank
		// it equally. A box two grid cells across renders a normal step title on ONE
		// line, so on a 264 × 124 strip the facts may have the second — reserving two
		// there buys 40 px of empty panel and leaves no room to say when the session
		// is (49% of the box covered). Below two cells a title always wraps, so two
		// lines is the floor. The QUEUE, ranked last, always leaves two standing.
		const floorLines = box.wide ? 1 : HEAD_MIN_LINES;
		const panelFloor = (n: number) => row + gap + (n * line + 2 * pad) + gap;
		const budget = rowsIn(box, { reserve: panelFloor(floorLines) });
		const facts = factsFor(box).slice(0, budget);
		// Beside, not under, only when BOTH columns get a real grid cell of width
		// (`TIER_BREAKPOINTS.cell` is the ladder's own "this is two cells" line) —
		// otherwise a 264 px strip would split into two columns of truncation.
		const split = box.landscape && box.w >= 2 * TIER_BREAKPOINTS.cell && upcoming.length > 0;
		// The queue is context, not action: beside the step it gets its own column's
		// full height; under the facts it takes what is left of the stricter budget,
		// so it is the first thing a small box drops.
		const room =
			(split
				? rowsIn(box, { reserve: 0 })
				: rowsIn(box, { reserve: panelFloor(HEAD_MIN_LINES) }) - facts.length) - 1;
		const queue = box.wide && room > 0 ? upcoming.slice(0, room) : [];
		const rows = facts.length + (split || !queue.length ? 0 : queue.length + 1);
		const under = rows ? rows * row + (rows - 1) * gap + gap : 0;
		const panelH = box.h - row - gap - under;
		const inner = panelH - 2 * pad;
		// The note is the step in the person's own words — the one extra a roomy
		// box has room for, and never at the cost of the title's two lines.
		const note =
			tierAtLeast(box.tier, 'card') &&
			!!noteText &&
			!!stepTitle &&
			inner >= HEAD_MIN_LINES * line + NOTE_BLOCK_PX;
		// The clamp is a CEILING the box can afford, and the panel is sized by its
		// text rather than stretched to it — so a short title leaves air between
		// the three groups (`justify-between`) instead of one tinted rectangle
		// 642 px tall around a single line, which is rule 6's dead 40% wearing a
		// background. Every line it does allow is a line that fits whole.
		const lines = Math.max(
			floorLines,
			Math.min(CLAMP.length, Math.floor((inner - (note ? NOTE_BLOCK_PX : 0)) / line))
		);
		return { facts, queue, lines, note, split };
	}

	/** The shell suppresses its header below `strip` (its `headerFrom` default),
	 *  so those tiers get the widget's icon on the project line instead — and it
	 *  drops the chevron on any single-cell-wide header, so those draw their own.
	 *  Both mirror the shell rather than guessing at it. */
	const headless = (t: ContentTier) => !tierAtLeast(t, 'strip');
</script>

<!-- The road ahead. "Then", never "Behind" — `ProjectHealth` already spends that
     word on lateness, and a queue heading must not read as one. -->
{#snippet queueRows(box: ContentBox, steps: ProjectStep[])}
	<span
		class="flex min-w-0 shrink-0 items-center text-[10px] font-medium tracking-wide text-muted-foreground/80 uppercase"
		style="height:{ROW_PX[box.tier]}px">Then</span
	>
	{#each steps as s (s.id)}
		<span
			class="flex min-w-0 shrink-0 items-center gap-1.5 text-[11px] leading-tight text-muted-foreground"
			style="height:{ROW_PX[box.tier]}px"
		>
			<span class="size-1.5 shrink-0 rounded-full bg-muted-foreground/40"></span>
			<span class="min-w-0 flex-1 truncate">{s.title}</span>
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
				<p class="flex min-h-0 w-full flex-1 items-center justify-center text-center text-xs">
					{emptyLine}
				</p>
			</div>
		{:else}
			{@const L = layoutFor(box)}
			{@const pad = PANEL_PAD[box.tier]}
			<div class="flex h-full min-h-0 w-full {L.split ? 'flex-row gap-3' : 'flex-col'}">
				<!-- The step, the parent it serves, and the facts under it. `min-w-0`
				     twice over, because without it on the flex ancestor `truncate`
				     does nothing.
				     TWO groups, `justify-between`: the subject anchored to the top and
				     the facts to the bottom. A box with more height than this widget
				     has content — a 616 × 932 tower — spends the difference as ONE
				     gap between two whole blocks, rather than stretching a tinted
				     rectangle around a single line (rule 6, without the dead 40%). -->
				<div class="flex min-h-0 min-w-0 flex-1 flex-col justify-between gap-1">
					<div class="flex min-w-0 shrink-0 flex-col gap-1">
						<div
							class="flex min-w-0 shrink-0 items-center gap-1 leading-tight font-medium text-muted-foreground"
							style="height:{ROW_PX[box.tier]}px"
						>
							{#if headless(box.tier)}
								<FolderKanban class="size-3 shrink-0 text-primary" />
							{/if}
							<span
								class="min-w-0 flex-1 truncate {tierAtLeast(box.tier, 'card')
									? 'text-sm'
									: 'text-xs'}">{focal.project.title}</span
							>
							{#if canOpen && !isWide(box.tier)}
								<ChevronRight class="size-3 shrink-0 text-muted-foreground/70" />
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
						<div
							class="flex min-w-0 shrink-0 items-center gap-2 rounded-lg bg-muted/40 {pad.class}"
						>
							{#if block}
								<span
									class="w-0.5 shrink-0 self-stretch rounded-full"
									style="background: var(--kind-{block.kind})"
								></span>
							{/if}
							{#if stepTitle}
								<span class="flex min-w-0 flex-1 flex-col gap-1">
									<span
										class="{CLAMP[L.lines - 1]} {HEAD_TEXT[
											box.tier
										]} font-medium text-foreground {tierAtLeast(box.tier, 'card')
											? 'font-display font-semibold tracking-tight'
											: ''}">{stepTitle}</span
									>
									{#if L.note}
										<span class="line-clamp-2 text-xs leading-snug text-muted-foreground"
											>{noteText}</span
										>
									{/if}
								</span>
							{:else}
								<span class="min-w-0 flex-1 truncate {HEAD_TEXT[box.tier]} text-muted-foreground"
									>No step picked yet</span
								>
							{/if}
						</div>
					</div>

					{#if L.facts.length}
						<div class="flex min-w-0 shrink-0 flex-col gap-1">
							{#each L.facts as f (f.key)}
								{@const Icon = f.icon}
								<span
									class="flex min-w-0 shrink-0 items-center gap-1.5 leading-tight {tierAtLeast(
										box.tier,
										'card'
									)
										? 'text-xs'
										: 'text-[11px]'} {f.own ? 'text-foreground' : 'text-muted-foreground'}"
									style="height:{ROW_PX[box.tier]}px"
								>
									<Icon class="size-3 shrink-0 opacity-70" />
									<span class="min-w-0 flex-1 truncate">{f.text}</span>
									{#if f.rough}<span class="sr-only">, {ROUGH_HINT}</span>{/if}
								</span>
							{/each}
							{#if !L.split && L.queue.length}
								{@render queueRows(box, L.queue)}
							{/if}
						</div>
					{/if}
				</div>

				{#if L.split && L.queue.length}
					<!-- Two columns only where both get a real cell of width, so the road
					     ahead uses the room a 616 × 300 board cell really has. Bottom
					     aligned, so it sits on the same line as the facts opposite it
					     rather than leaving the hole between them. -->
					<div class="flex min-w-0 shrink-0 basis-[38%] flex-col justify-end gap-1">
						{@render queueRows(box, L.queue)}
					</div>
				{/if}
			</div>
		{/if}
	{/snippet}
</WidgetShell>
