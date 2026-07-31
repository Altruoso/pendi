<script lang="ts">
	// The "Your day" doorway — the board's front page into the full timeline.
	//
	// It answers ONE question at a glance ("what am I meant to be doing next?")
	// and then as much of the rest of the day as the MEASURED box can hold whole
	// (DESIGN.md widget rules 1–2). Everything it can no longer hold — the whole
	// timeline, the energy curve, logging how a block went — is one tap away in
	// `detail.svelte`, which is exactly why the tile can afford to say less.
	//
	// The frame, the two measurements and the header belong to the shared
	// `WidgetShell`; this file owns only the ladder from "one fact" to "the day",
	// and it reads the ladder off `contentTier` rather than a private `cw < 150`
	// (which is what used to paint the hero-plus-list-plus-footer layout inside a
	// 159 px phone tile and clip it).
	//
	// The tile carries the `day-canvas` view-transition-name; tapping it calls
	// onOpen and the host morphs the tile into the timeline.
	import type { PlanBlock } from '@pendi/types';
	import type { WidgetProps } from '../../types.js';
	import { roughReader, ROUGH_HINT, minOfISO } from '../../rough.js';
	import WidgetShell from '../../widget-shell.svelte';
	import {
		ROW_GAP_PX,
		ROW_PX,
		rowsIn,
		tierAtLeast,
		tierAtMost,
		type ContentBox,
		type ContentTier
	} from '../../sizes.js';
	import { buttonVariants, type ButtonSize } from '@pendi/ui/button';
	import { CalendarClock, ChevronRight, Hourglass } from '@lucide/svelte';

	let { ctx, editing, onOpen, size }: WidgetProps = $props();

	// Format the block's wall-clock time (`iso.slice(11,16)` → "HH:MM") against
	// ctx.hour12 (the package can't reach app-core's time-format singleton).
	const clockOf = (iso: string) => {
		const h = Number(iso.slice(11, 13));
		const m = iso.slice(14, 16);
		if (!ctx.hour12) return `${String(((h % 24) + 24) % 24).padStart(2, '0')}:${m}`;
		const hh = ((h % 24) + 24) % 24;
		const period = hh < 12 ? 'AM' : 'PM';
		const h12 = hh % 12 === 0 ? 12 : hh % 12;
		return `${h12}:${m} ${period}`;
	};

	// ── Register-aware granularity (docs/WELLBEING_EVIDENCE.md §4.2) ───────────
	// This tile is the FRONT PAGE of a person's day, so it is the surface where a
	// clock time on leisure or a break does the most damage: a start time alone is
	// enough to turn the thing into an errand and spend the enjoyment it exists for
	// (Tonietto & Malkoc 2016, Study 4 — and Study 6b's manipulation was a timed
	// coffee break). A `window` block therefore never wears a clock here either;
	// it gets a home in the day and a rough length, exactly as the timeline draws
	// it, so the two surfaces can never say different things about the same block.
	// The reader is built over the WHOLE day (see rough.ts): a window's phrase is
	// clamped to the same container the timeline clamps it to, so the tile and the
	// surface it is a doorway into cannot name different parts of the day.
	const say = $derived(roughReader(ctx.plan?.blocks ?? []));
	/** When a block happens, in the register the block itself claims. */
	const whenOf = (b: PlanBlock) => (say.isRough(b) ? say.where(b) : clockOf(b.start));
	/** The head card can afford the fuller phrase: "midday · about 45m", or the
	 *  block's actual span when it claims one. */
	const whenLongOf = (b: PlanBlock) =>
		say.isRough(b) ? say.label(b) : `${clockOf(b.start)}–${clockOf(b.end)}`;

	const todayStr = new Date().toISOString().slice(0, 10);
	const isFuture = $derived(!ctx.isToday && ctx.date > todayStr);

	let tickN = $state(0);
	$effect(() => {
		const t = setInterval(() => (tickN += 1), 60_000);
		return () => clearInterval(t);
	});
	const nowMin = $derived.by(() => {
		void tickN;
		const d = new Date();
		return d.getHours() * 60 + d.getMinutes();
	});
	const blocks = $derived(ctx.plan?.blocks ?? []);
	const sorted = $derived([...blocks].sort((a, b) => minOfISO(a.start) - minOfISO(b.start)));
	const live = $derived(ctx.isToday && blocks.length > 0);
	const currentBlock = $derived.by(() => {
		void tickN;
		if (!live) return null;
		return (
			blocks.find((b) => {
				const s = minOfISO(b.start);
				const e = minOfISO(b.end);
				return e > s ? s <= nowMin && nowMin < e : nowMin >= s || nowMin < e;
			}) ?? null
		);
	});
	const upcoming = $derived.by(() => {
		void tickN;
		if (!live) return [];
		return blocks
			.filter((b) => minOfISO(b.start) > nowMin)
			.sort((a, b) => minOfISO(a.start) - minOfISO(b.start));
	});

	// The chronological run to surface for the viewed day: today shows now →
	// onward, past/future days show the whole sorted day.
	const feed = $derived.by(() => {
		if (!ctx.isToday) return sorted;
		const out: PlanBlock[] = [];
		if (currentBlock) out.push(currentBlock);
		out.push(...upcoming);
		return out;
	});
	const head = $derived(feed[0] ?? null);
	const headIsNow = $derived(!!currentBlock && head?.uid === currentBlock.uid);
	/**
	 * Today is over but it HAPPENED. Replacing a full day with one line ("your day
	 * is wrapped up") throws away every fact on the tile for a sentence; the day
	 * itself is still the most useful thing in the box, so the line becomes the
	 * head slot and the day's last blocks stay under it.
	 */
	const wrapped = $derived(ctx.isToday && !head && blocks.length > 0);
	/** What the list under the head slot draws from — later today, the whole of
	 *  another day, or (wrapped) the day that just happened. */
	const listAll = $derived(wrapped ? sorted : feed.slice(1));
	/**
	 * The part of the day already BEHIND the head, oldest first — what a box with
	 * room to spare fills itself with. Three upcoming blocks in a 616 × 932 tower
	 * left 700 px of nothing, which passes an overflow probe and fails rule 6 all
	 * the same; the day is what the box is FOR, so a box with spare rows keeps
	 * walking backwards through it rather than padding itself out.
	 *
	 * Drawn above the head slot, so the list stays chronological throughout and
	 * the head card reads as "you are here" rather than as a second list. Only
	 * today has an already-happened half: on any other day the head IS the day's
	 * first block, so this is empty and the whole of `feed` runs below it.
	 */
	const earlier = $derived.by(() => {
		if (!head) return [];
		const i = sorted.findIndex((b) => b.uid === head.uid);
		return i > 0 ? sorted.slice(0, i) : [];
	});

	const loading = $derived(ctx.planLoading && !ctx.plan);
	const WRAPPED_TEXT = 'Your day is wrapped up.';
	/** The head slot TRUNCATES, and a single-cell-wide rail leaves it ~62 px of
	 *  line once its padding and the chevron have taken theirs — where the full
	 *  phrase becomes "Your day…", which only repeats the header above it. The
	 *  short form keeps the same verb and fits whole. */
	const WRAPPED_SHORT = 'Wrapped.';
	const emptyText = $derived(
		ctx.isToday || isFuture ? 'Nothing planned yet.' : 'No events that day.'
	);
	/** Nothing on the day AND nothing that happened — the state a freshly
	 *  onboarded person opens the board into, and the one DESIGN.md's
	 *  remove-empty-chrome rule is written for ("a line + a single CTA to plan"). */
	const isEmptyDay = $derived(!loading && !head && !wrapped);
	/** The CTA's words. It opens the detail, where the day is planned by hand
	 *  ("Add event") or with Pendi — the manual door is the first button there,
	 *  so this is a shortcut into a form and never an AI gate. */
	const ctaLabel = $derived(ctx.isToday || isFuture ? 'Plan your day' : 'Open the day');
	/** One cell of width is ~98 px of line; the verb alone survives it. */
	const ctaLabelShort = $derived(ctx.isToday || isFuture ? 'Plan' : 'Open');
	/** The tile's accessible name. It tracks what the tile SAYS: on an empty day
	 *  the visible pill offers to plan, so the opener announces that rather than
	 *  "open the full timeline", and the two cannot say different things. */
	const shellLabel = $derived(
		isEmptyDay ? `Your day — ${emptyText} ${ctaLabel}` : 'Your day — open the full timeline'
	);
	// Short forms below `card`: "Happening now" is 13 characters and a 124 px rail
	// header is ~98 px of line, so the warm phrasing survives only where it fits.
	const headLabel = $derived(
		ctx.isToday ? (headIsNow ? 'Happening now' : 'Up next') : isFuture ? 'First up' : 'Started with'
	);
	const headLabelShort = $derived(
		ctx.isToday ? (headIsNow ? 'Now' : 'Next') : isFuture ? 'First' : 'Started'
	);

	// ── The tier ladder's per-step measurements ────────────────────────────────
	// One record per axis rather than a branch per size: adding a size can never
	// add a layout, and the numbers sit beside the tier they belong to.

	/** Row type step. Paired with `ROW_PX` (16 px line box below `card`, 20 at and
	 *  above it) so the budget and the rendering cannot drift. */
	const ROW_TEXT: Record<ContentTier, string> = {
		nano: 'text-xs',
		micro: 'text-xs',
		strip: 'text-xs',
		rail: 'text-xs',
		card: 'text-sm',
		rich: 'text-sm'
	};
	/** The head card's title step — the one fact this widget exists to show. */
	const HEAD_TEXT: Record<ContentTier, string> = {
		nano: 'text-xs',
		micro: 'text-sm',
		strip: 'text-sm',
		rail: 'text-sm',
		card: 'text-base',
		rich: 'text-lg'
	};
	/**
	 * PRE-MEASURE height of the head card, per tier — label line + title + when +
	 * padding. Only the first frame uses it (`headH` takes over the moment the
	 * card is measured), but it has to be an OVER-estimate rather than 0: budget
	 * the list against a head card of zero height and the first paint asks for
	 * four rows that do not exist yet and overflows the body.
	 */
	const HEAD_PX: Record<ContentTier, number> = {
		nano: 0,
		micro: 0,
		strip: 64,
		rail: 64,
		card: 76,
		rich: 88
	};
	/**
	 * A stacked row's second line (`text-[10px]`). A single-cell-wide box has no
	 * room for a title AND a time side by side — at 124 px the time would eat half
	 * the row and the TITLE is what would truncate — so the time drops to its own
	 * line and the row costs this much more.
	 */
	const STACK_PX = 13;
	/** The "+N more" line's own height (`text-[10px]`), reserved whenever the list
	 *  has anything in it. Reserving it unconditionally is what keeps the count
	 *  from depending on a height that depends on the count. */
	const MORE_PX = 14;

	/**
	 * ── The empty day, sized from the BOX ──────────────────────────────────────
	 *
	 * The empty day is the one state with no facts to rank, so what has to fill
	 * the box is the state itself — and a tier step cannot do that: `card` spans
	 * everything from 264 × 264 to 300 × 932, so one constant across it is either a
	 * speck in the tall box or too big for the small one. It was a tier step, and
	 * a 616 × 616 tile got a 40 px mark, a `text-sm` line and a pill — three specks
	 * the old layout then STRETCHED to the corners to look full.
	 *
	 * So one measured budget drives all of it: {@link emptyPlan} sizes the mark
	 * from the box, and the line and the pill step with the mark. One cluster,
	 * centred, that grows with the box instead of being spread across it.
	 *
	 * WHY NOT `@pendi/ui`'s `EmptyState`. It is the house's page-section pattern
	 * and its metrics are fixed — a `size-6` mark, a `text-sm` line, `p-6` — so its
	 * cluster cannot grow with a box that ranges from 264 px to 616 px square. It
	 * was tried here: composed at `card`+ it measured 47–54 % reach on 30 of the 63
	 * empty cells, i.e. the same "specks in a big box" failure with a dashed border
	 * around it — and that border is a SECOND frame inside the shell's own
	 * `rounded-xl border`, which a page section (which has no frame of its own)
	 * never has to deal with. Same three parts, same vocabulary (`buttonVariants`
	 * for the pill), sized to the tile.
	 */
	interface EmptyPlan {
		/** The mark's px size. Bounded by BOTH axes — a share of the width so it
		 *  never crowds a 100 px rail, a smaller share of the height so the line and
		 *  the pill always sit under it — and capped, so the biggest board stops
		 *  scaling before the mark becomes the widget. */
		mark: number;
		/** Stroke in DEVICE px. A lucide glyph's stroke is 2 units of a 24-unit
		 *  viewBox, so at 138 px it renders ~11 px thick and the calm mark turns
		 *  into a cartoon; `absoluteStrokeWidth` pins it here instead. */
		stroke: number;
		/** Gap between the three parts. Scales with the box so a tall column reads
		 *  as a composed cluster rather than a huddle — but BOUNDED, because an
		 *  unbounded gap is the stretch this replaced. */
		gap: number;
		text: string;
		cta: ButtonSize;
	}
	const emptyPlan = (box: ContentBox): EmptyPlan => {
		const mark = Math.round(Math.max(20, Math.min(160, Math.min(box.w * 0.7, box.h * 0.28))));
		return {
			mark,
			stroke: Math.max(2, Math.min(5, mark / 22)),
			gap: Math.round(Math.max(6, Math.min(24, box.h * 0.05))),
			// The line and the pill step WITH the mark, off the same budget: the
			// three are one cluster, and a 138 px mark over a 12 px line reads as a
			// caption under a picture rather than as a sentence with a mark.
			text: mark >= 96 ? 'text-lg' : mark >= 56 ? 'text-sm' : 'text-xs',
			// `lg` is `h-9` — `TAP_MIN_PX` exactly — and the smaller boxes take a
			// smaller pill, which costs nothing: the TAP TARGET is the whole tile
			// (the shell makes the frame the button), so the pill is the VISIBLE
			// AFFORDANCE rule 8 asks for and not a second, smaller control.
			cta: mark >= 96 ? 'lg' : mark >= 56 ? 'sm' : 'xs'
		};
	};
	/**
	 * The narrowest body the long CTA label survives. "Plan your day" plus the
	 * chevron and the pill's own padding measures ~140 px at the small step, so
	 * anything under this truncates the verb out of its own button — which is why
	 * a 124 px rail says "Plan". Measured, not a tier: `card` spans 264 → 616 px of
	 * width and the two boxes want different labels.
	 */
	const CTA_LONG_MIN_PX = 150;
	/**
	 * The loading skeleton's head block: two bars (8 + 12) with `gap-1` inside
	 * `py-1.5`, i.e. 36 px of content. It is the SKELETON's height, not the real
	 * head card's ({@link HEAD_PX}) — budgeting the list against a card that is
	 * not on screen would leave the pulse short of the box it is standing in for.
	 */
	const SKEL_HEAD_PX = 36;
	/** Bar widths, cycled, so the pulse reads as the lines of a day rather than as
	 *  one grey slab. */
	const SKEL_W = ['w-4/5', 'w-3/5', 'w-3/4', 'w-1/2'];
	/**
	 * How many row bars the pulse will ever draw. `rowsIn` answers "how many COULD
	 * fit" — seventeen in a 334 × 509 tower — and a skeleton is a promise about
	 * what is ARRIVING, not about the box: a planned day is a handful of blocks,
	 * so seventeen bars collapsing to seven is a worse first frame than eight bars
	 * that land where the rows do. The bars spread (`flex-1`) exactly like the
	 * loaded rows, so the shape holds at every box either way.
	 */
	const SKEL_MAX_ROWS = 8;

	/** Measured head-slot height — the fixed chrome `rowsIn` cannot see. */
	let headH = $state(0);
</script>

{#snippet whenBit(b: PlanBlock, cls: string, iconCls: string, long: boolean)}
	<!-- The hourglass IS the "no set time" mark, so it is NAMED rather than hidden
	     beside a `sr-only` restatement: one node carries the meaning to sighted
	     and screen-reader users alike, in the same place, and the string cannot
	     drift between the two. `role="img"` + `aria-label` is also what makes
	     @lucide/svelte drop its default `aria-hidden` (`hasA11yProp`), so the icon
	     is announced exactly once — where a decorative icon plus a trailing hidden
	     span announced the phrase and then explained it. -->
	<span class="flex items-center gap-1 {cls}">
		{#if say.isRough(b)}
			<Hourglass class="{iconCls} shrink-0" role="img" aria-label={ROUGH_HINT} />
		{/if}
		<span class="truncate {say.isRough(b) ? '' : 'tabular-nums'}"
			>{long ? whenLongOf(b) : whenOf(b)}</span
		>
	</span>
{/snippet}

{#snippet row(b: PlanBlock, rowPx: number, wide: boolean, past: boolean, hair: boolean)}
	<!-- `flex-1` + a floor of `rowPx`: the rows the box HAS spread to fill the
	     height the box GAVE, instead of stacking at the top of a 932 px tower and
	     leaving two thirds of it dead (rule 6). They can never be squeezed below
	     the floor, because `rowsIn` only ever returns rows that fit at it.
	     Where they DO spread, a hairline turns the space between them into an
	     agenda's rows rather than three lines floating in a field. -->
	<li
		class="flex min-w-0 flex-1 gap-2 {wide ? 'items-center' : 'items-start'} {hair
			? 'border-b border-border/50'
			: ''}"
		style:min-height="{rowPx}px"
	>
		<!-- A block already behind you keeps its kind colour but at half strength —
		     the hierarchy lives in the dot, so the title's contrast is never the
		     thing traded away for it. -->
		<span
			class="size-1.5 shrink-0 rounded-full {wide ? '' : 'mt-1'} {past ? 'opacity-50' : ''}"
			style="background: var(--kind-{b.kind})"
		></span>
		{#if wide}
			<span class="min-w-0 flex-1 truncate {past ? 'text-muted-foreground' : ''}">{b.title}</span>
			{@render whenBit(b, 'shrink-0 whitespace-nowrap text-muted-foreground', 'size-3', false)}
		{:else}
			<span class="min-w-0 flex-1">
				<span class="block truncate {past ? 'text-muted-foreground' : ''}">{b.title}</span>
				{@render whenBit(b, 'min-w-0 text-[10px] text-muted-foreground', 'size-2.5', false)}
			</span>
		{/if}
	</li>
{/snippet}

{#snippet skeleton(box: ContentBox)}
	{@const tier = box.tier}
	<!-- "Loading uses skeletons shaped like blocks, not spinners" (DESIGN.md) — so
	     the pulse is the SHAPE of the day that is arriving (a head card, then rows),
	     never one featureless slab filling the body.
	     At micro the shell renders no header of its own, so the skeleton still has
	     to carry the widget's identity and the affordance that the tile opens: a
	     blank grey square says neither which widget it is nor that it goes
	     anywhere, and that is the whole of a 159 px tile's first frame. -->
	<div class="flex min-h-0 flex-1 flex-col gap-1" role="status" aria-label="Shaping your day">
		{#if tierAtMost(tier, 'micro')}
			<div class="flex min-w-0 shrink-0 items-center gap-1">
				<CalendarClock class="size-3 shrink-0 text-primary" />
				<ChevronRight class="ml-auto size-3 shrink-0 text-muted-foreground/70" />
			</div>
			<!-- Where the title lands, at the title's own two-line height. -->
			<div class="flex min-h-0 flex-1 flex-col justify-center gap-1.5">
				<span class="h-3 w-4/5 animate-pulse rounded bg-muted/60"></span>
				<span class="h-3 w-3/5 animate-pulse rounded bg-muted/60"></span>
			</div>
			<!-- …and where "when" lands. -->
			<span class="h-2 w-1/2 shrink-0 animate-pulse rounded bg-muted/60"></span>
		{:else}
			{@const rowPx = box.wide ? ROW_PX[tier] : ROW_PX[tier] + STACK_PX}
			{@const n = Math.min(
				rowsIn(box, { reserve: SKEL_HEAD_PX + ROW_GAP_PX, rowPx }),
				SKEL_MAX_ROWS
			)}
			<!-- Every part is flexible with `min-h-0`, so the pulse fills the body it
			     is handed and can never be the thing that overflows it. -->
			<div
				class="flex min-h-0 flex-[2] flex-col justify-center gap-1 rounded-lg bg-muted/40 px-2.5 py-1.5"
			>
				<span class="h-2 w-1/3 animate-pulse rounded bg-muted/60"></span>
				<span class="h-3 w-3/4 animate-pulse rounded bg-muted/60"></span>
			</div>
			{#each Array(n), i (i)}
				<div class="flex min-h-0 flex-1 items-center gap-2">
					<span class="size-1.5 shrink-0 animate-pulse rounded-full bg-muted/60"></span>
					<span class="h-2 {SKEL_W[i % SKEL_W.length]} animate-pulse rounded bg-muted/60"></span>
				</div>
			{/each}
		{/if}
	</div>
{/snippet}

{#snippet emptyDay(text: string, box: ContentBox)}
	{@const plan = emptyPlan(box)}
	<!-- DESIGN.md's empty state is "a line + a single CTA to plan", and the CTA is
	     what a 616 × 932 tower was missing: one muted sentence in that box is the
	     "float in the box" failure, in the state a freshly-onboarded person sees.
	     The pill opens the detail, whose FIRST control is the manual "Add event" —
	     a shortcut into a form, not an AI door.

	     WHY THE PILL IS A SPAN AND NOT A `Button`. The shell makes the FRAME
	     itself `role="button"` whenever no header `action` renders, and a
	     `role="button"` must never wrap an interactive descendant — invalid ARIA,
	     and the frame's bubbling keydown would swallow the inner button's Enter
	     (the shell says so itself, WHO IS THE BUTTON). So the tile stays the single
	     control — one gesture, one meaning, `TAP_MIN_PX` many times over — and the
	     pill is what VISIBLY affords it (rule 8), the same job the chevron does on
	     the micro branch. It wears `buttonVariants` so it is the house's button and
	     not a bespoke chip, and `shellLabel` says the same sentence to a screen
	     reader that the pill says on screen.

	     ONE CLUSTER, CENTRED — never three specks stretched to the corners. The
	     line used to take `flex-1`, which pinned the mark under the header and the
	     pill to the bottom edge with 400 px of nothing between them. That scores a
	     perfect reach (the bounding box spans the cell) and reads as broken, which
	     is the exact failure rule 6 names: what fills a box is CONTENT that grew
	     with it, never three small things spread across it. So the mark, the line
	     and the pill all scale off one measured budget ({@link emptyPlan}) and sit
	     in a bounded, centred stack. -->
	<div class="flex min-h-0 flex-1 flex-col items-center justify-center" style:gap="{plan.gap}px">
		{#if box.tall}
			<CalendarClock
				size={plan.mark}
				strokeWidth={plan.stroke}
				absoluteStrokeWidth
				class="shrink-0 text-primary/70"
			/>
		{/if}
		<!-- Three lines where there are two cells of height, two where there is one.
		     "It fits" is a claim about a FACE: at 124 px OpenDyslexic takes three
		     lines for the sentence Inter takes two, and a flat `line-clamp-2` cut it
		     to "Nothing planned…" — losing the one word ("yet") that makes the line
		     warm rather than a verdict. A tall box has the rows to spare. -->
		<p
			class="px-1 text-center {box.tall
				? 'line-clamp-3'
				: 'line-clamp-2'} text-muted-foreground {plan.text}"
		>
			{text}
		</p>
		<!-- The pill spans a body under two cells of width. A 60 px pill centred in a
		     100 px column is the same "floating in the box" reading the whole state
		     was failing at, in miniature; at that width the pill IS the column's
		     bottom edge, so it may as well own it. Two cells across, it hugs its
		     label again — a 600 px button for two words is the opposite mistake. -->
		<span
			class="{buttonVariants({ variant: 'secondary', size: plan.cta })} shrink-0 {box.wide
				? ''
				: 'w-full'}"
		>
			<span class="truncate">{box.w >= CTA_LONG_MIN_PX ? ctaLabel : ctaLabelShort}</span>
			<ChevronRight />
		</span>
	</div>
{/snippet}

{#snippet oneLine(text: string, tier: ContentTier)}
	<!-- The line OWNS the body (`flex-1` + centred) rather than hugging its own
	     height and pinning the lump to the top edge — the difference between
	     filling a 300 px iPad-mini tile and floating in it. -->
	<p
		class="flex min-h-0 flex-1 items-center justify-center px-1 text-center text-muted-foreground {ROW_TEXT[
			tier
		]}"
	>
		{text}
	</p>
{/snippet}

<WidgetShell
	title="Your day"
	icon={CalendarClock}
	chevron
	{size}
	{editing}
	onActivate={onOpen}
	label={shellLabel}
	class="[view-transition-name:day-canvas]"
	bodyClass="flex flex-col gap-1"
>
	{#snippet children(box: ContentBox)}
		{@const tier = box.tier}
		{#if loading}
			{@render skeleton(box)}
		{:else if tierAtMost(tier, 'micro')}
			<!-- ONE headline fact — the title of what is next — plus a two-word
			     caption for when. The shell suppresses its header at this tier, so
			     this row carries both the widget's identity (its icon) and the visible
			     affordance that the tile opens (rule 8). It renders on the empty day
			     too: a 124 px tile with nothing but a sentence on it says neither
			     which widget it is nor that it goes anywhere. -->
			<div class="flex min-w-0 shrink-0 items-center gap-1">
				<CalendarClock class="size-3 shrink-0 text-primary" />
				{#if head}
					<span
						class="min-w-0 flex-1 truncate text-[10px] font-medium tracking-wide text-muted-foreground uppercase"
						>{headLabelShort}</span
					>
				{/if}
				<ChevronRight class="size-3 shrink-0 text-muted-foreground/70 {head ? '' : 'ml-auto'}" />
			</div>
			{#if head}
				<!-- The <p> takes the slack and the title CENTRES in it. Reach is
				     unaffected — the label row still paints the top of the body and the
				     caption the bottom — so the tile fills either way and this is the
				     one that does not leave a hole under a two-line title. -->
				<p class="flex min-h-0 flex-1 items-center">
					<span class="line-clamp-3 text-xs leading-snug font-semibold">{head.title}</span>
				</p>
				{@render whenBit(
					head,
					'min-w-0 shrink-0 text-[11px] text-muted-foreground',
					'size-2.5',
					false
				)}
			{:else}
				{@render oneLine(wrapped ? WRAPPED_TEXT : emptyText, tier)}
			{/if}
		{:else if isEmptyDay}
			{@render emptyDay(emptyText, box)}
		{:else}
			<!-- strip / rail / card / rich: ONE chronological list, with the block you
			     are at rendered as a card inside it. -->
			{@const rowPx = box.wide ? ROW_PX[tier] : ROW_PX[tier] + STACK_PX}
			<!-- The "+N more" line only earns its 14 px where a row would still be
			     left after it: on a 264 × 124 strip the count would cost the tile the
			     one real block it can show, and a block beats a number. -->
			{@const counts = tierAtLeast(tier, 'card') && listAll.length > 0}
			{@const reserve = (headH || HEAD_PX[tier]) + ROW_GAP_PX + (counts ? MORE_PX + ROW_GAP_PX : 0)}
			{@const n = rowsIn(box, { reserve, rowPx })}
			{@const ahead = wrapped
				? listAll.slice(Math.max(0, listAll.length - n))
				: listAll.slice(0, n)}
			<!-- Surplus room goes BACKWARDS into the day. What is still to come
			     outranks what already happened, so the rest of the day is served
			     first and only what it leaves behind buys earlier blocks — which is
			     what turns a 616 × 932 tower from three lonely lines into a day.
			     Capped at a THIRD of the rows: past blocks are context, and a tile
			     that spends half its height on them pushes the one fact it exists for
			     into its own basement. A strip (one or two rows) therefore shows none,
			     and only a box big enough to hold the whole day does. -->
			{@const room = Math.min(n - ahead.length, Math.floor(n / 3))}
			{@const behind = room > 0 ? earlier.slice(Math.max(0, earlier.length - room)) : []}
			{@const more = listAll.length - ahead.length}
			{@const hair = tierAtLeast(tier, 'card')}
			<ul class="flex min-h-0 flex-1 flex-col gap-1 {ROW_TEXT[tier]}">
				{#each behind as b (b.uid)}
					{@render row(b, rowPx, box.wide, true, hair)}
				{/each}
				<!-- The head card grows to own the body only when there is genuinely
				     NOTHING else to list. Growing it whenever the list came back empty
				     looks like the same rule and is a trap: `n` is 0 on the frame before
				     the body is measured, so the card would grow, `headH` would measure
				     the GROWN height, and the enlarged reserve would keep `n` at 0
				     forever — a self-locking empty card. `listAll.length` cannot move
				     underneath the measurement, so this test has no such fixed point. -->
				<li
					bind:clientHeight={headH}
					class="flex list-none flex-col justify-center rounded-lg bg-muted/40 px-2.5 py-1.5 {listAll.length
						? 'shrink-0'
						: 'min-h-0 flex-1'} {head ? 'border-l-2' : ''}"
					style={head ? `border-color: var(--kind-${head.kind})` : ''}
				>
					{#if head}
						<span
							class="flex min-w-0 items-center gap-1.5 text-[10px] font-medium tracking-wide text-muted-foreground uppercase"
						>
							{#if headIsNow}
								<span
									class="size-1.5 shrink-0 rounded-full"
									style="background: var(--kind-{head.kind})"
								></span>
							{/if}
							<!-- `min-w-0` rather than `shrink-0`: a label that refuses to shrink
							     pushes the chevron out of a 98 px rail instead of truncating, and
							     the overflow lands on an ancestor that hides it. -->
							<span class="min-w-0 truncate"
								>{tierAtLeast(tier, 'card') ? headLabel : headLabelShort}</span
							>
							{#if !box.tall}
								<!-- A single grid row of height has none to spend on a third
								     line, but plenty of width — so "when" rides up beside the
								     label instead of costing the tile its one list row. -->
								<span aria-hidden="true">·</span>
								{@render whenBit(
									head,
									'min-w-0 flex-1 text-[10px] normal-case tracking-normal',
									'size-2.5',
									false
								)}
							{/if}
							{#if !box.wide}
								<!-- The shell drops its chevron on a single-cell-wide header, so
								     the affordance moves here rather than disappearing. -->
								<ChevronRight class="ml-auto size-3 shrink-0 text-muted-foreground/70" />
							{/if}
						</span>
						<span class="mt-0.5 block truncate {HEAD_TEXT[tier]} font-semibold">{head.title}</span>
						{#if box.tall}
							{@render whenBit(
								head,
								'min-w-0 text-xs text-muted-foreground',
								'size-3',
								tierAtLeast(tier, 'card')
							)}
						{/if}
					{:else}
						<!-- Wrapped: the head slot is the only chrome this tile has left, so
						     the compensating chevron rides with it too. Leaving it inside the
						     `head` branch above meant a rail whose day had wrapped had no
						     visible affordance anywhere — the shell drops its own icon and
						     chevron on a single-cell-wide header (rule 8). -->
						<span class="flex min-w-0 items-center gap-1 {ROW_TEXT[tier]} text-muted-foreground">
							<span class="min-w-0 truncate">{box.wide ? WRAPPED_TEXT : WRAPPED_SHORT}</span>
							{#if !box.wide}
								<ChevronRight class="ml-auto size-3 shrink-0 text-muted-foreground/70" />
							{/if}
						</span>
					{/if}
				</li>
				{#each ahead as b (b.uid)}
					{@render row(b, rowPx, box.wide, wrapped, hair && b !== ahead[ahead.length - 1])}
				{/each}
			</ul>
			{#if counts && more > 0}
				<!-- The count of what did NOT fit is itself a fact, and it says the rest
				     of the day is one tap away without a sentence explaining so. -->
				<p class="shrink-0 truncate text-[10px] text-muted-foreground">+{more} more</p>
			{/if}
		{/if}
	{/snippet}
</WidgetShell>
