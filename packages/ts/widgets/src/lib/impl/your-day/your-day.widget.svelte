<script lang="ts">
	// The "Your day" doorway — a live preview into the full timeline that FILLS its
	// box from the measured dimensions: a wide-short cell lays the day's blocks out as
	// a horizontal strip; a taller cell stacks a highlight over a coming-up list that
	// grows to show as many rows as physically fit; only a genuinely tiny square stays
	// a minimal centered doorway. The tile carries the `day-canvas`
	// view-transition-name; tapping calls onOpen and the host morphs into the timeline.
	import type { WidgetProps } from '../../types.js';
	import { roughReader, ROUGH_HINT } from '../../rough.js';
	import { CalendarClock, ChevronRight, CircleHelp, Hourglass } from '@lucide/svelte';

	let { ctx, editing, onOpen }: WidgetProps = $props();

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
	const blockMin = (iso: string) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));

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

	let cw = $state(0);
	let ch = $state(0);
	let bw = $state(0);
	let bh = $state(0);
	// Measured layout decisions: a tiny square is the only minimal case; a wide-short
	// cell goes horizontal; everything else stacks and fills the height.
	const tiny = $derived(cw > 0 && cw < 150 && ch < 150);
	const wideShort = $derived(cw > 0 && ch > 0 && cw / ch > 1.9 && ch < 200);
	// A tall, narrow cell (the `column` tile on a phone board) has no room for a
	// rough phrase AND a title on one line — the rows stack there instead.
	const narrowRows = $derived(bw > 0 && bw < 220);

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
	const sortedBlocks = $derived([...blocks].sort((a, b) => blockMin(a.start) - blockMin(b.start)));
	const live = $derived(ctx.isToday && blocks.length > 0);
	const currentBlock = $derived.by(() => {
		void tickN;
		if (!live) return null;
		return (
			blocks.find((b) => {
				const s = blockMin(b.start);
				const e = blockMin(b.end);
				return e > s ? s <= nowMin && nowMin < e : nowMin >= s || nowMin < e;
			}) ?? null
		);
	});
	const upcoming = $derived.by(() => {
		void tickN;
		if (!live) return [];
		return blocks
			.filter((b) => blockMin(b.start) > nowMin)
			.sort((a, b) => blockMin(a.start) - blockMin(b.start));
	});

	// The chronological list to surface for the viewed day: today shows now → onward,
	// past/future show the whole sorted day.
	const feedBlocks = $derived.by(() => {
		if (!ctx.isToday) return sortedBlocks;
		const out = [];
		if (currentBlock) out.push(currentBlock);
		out.push(...upcoming);
		return out;
	});
	const headBlock = $derived(feedBlocks[0] ?? null);
	const headIsNow = $derived(ctx.isToday && !!currentBlock && headBlock?.uid === currentBlock.uid);
	const headLabel = $derived(
		ctx.isToday ? (headIsNow ? 'Happening now' : 'Up next') : isFuture ? 'First up' : 'Started with'
	);
	const listLabel = $derived(
		ctx.isToday ? 'Coming up' : isFuture ? "What's planned" : 'What happened'
	);

	const lastUnlogged = $derived.by(() => {
		void tickN;
		if (isFuture) return null;
		const candidates = ctx.isToday
			? blocks.filter((b) => blockMin(b.end) <= nowMin && !b.outcome)
			: sortedBlocks.filter((b) => !b.outcome);
		return candidates.sort((a, b) => blockMin(b.end) - blockMin(a.end))[0] ?? null;
	});
	const loading = $derived(ctx.planLoading && !ctx.plan);

	const countText = $derived(
		loading
			? 'Shaping your day…'
			: ctx.isToday
				? `${blocks.length} on your timeline`
				: isFuture
					? `${blocks.length} planned`
					: `${blocks.length} events`
	);
	const nowNextText = $derived(
		loading
			? 'Shaping your day…'
			: headBlock
				? `${headIsNow ? 'Now' : ctx.isToday ? 'Next' : isFuture ? 'First' : 'Then'} · ${headBlock.title}`
				: ctx.isToday
					? 'Day wrapped up'
					: countText
	);
	const subtitle = $derived(tiny || wideShort ? nowNextText : countText);
	const emptyText = $derived(
		ctx.isToday
			? 'Your day is wrapped up.'
			: isFuture
				? 'Nothing planned yet.'
				: 'No events that day.'
	);
</script>

{#snippet blockRow(b: (typeof feedBlocks)[number])}
	{#if say.isRough(b) && narrowRows}
		<!-- A narrow column: the phrase sets its own width, so side by side it would
		     eat the title's room and the TITLE is what would truncate. Stacked, both
		     survive whole. -->
		<li class="flex items-start gap-2 text-xs">
			<span class="mt-1 size-1.5 shrink-0 rounded-full" style="background: var(--kind-{b.kind})"
			></span>
			<span class="min-w-0 flex-1">
				<span class="block truncate">{b.title}</span>
				<span class="flex items-center gap-1 text-[10px] text-muted-foreground">
					<Hourglass class="size-2.5 shrink-0" />{say.where(b)}
					<span class="sr-only">, {ROUGH_HINT}</span>
				</span>
			</span>
		</li>
	{:else}
		<li class="flex items-center gap-2 text-xs">
			<span class="size-1.5 shrink-0 rounded-full" style="background: var(--kind-{b.kind})"></span>
			{#if say.isRough(b)}
				<!-- A home, not a timestamp. The phrase sets its own width rather than
				     being truncated into the clock column: "early morning" clipped to
				     "early mo…" would be worse than the clock it replaces. -->
				<span class="flex shrink-0 items-center gap-1 whitespace-nowrap text-muted-foreground">
					<Hourglass class="size-3" />{say.where(b)}
					<span class="sr-only">, {ROUGH_HINT}</span>
				</span>
			{:else}
				<span class="w-14 shrink-0 text-muted-foreground tabular-nums">{clockOf(b.start)}</span>
			{/if}
			<span class="truncate">{b.title}</span>
		</li>
	{/if}
{/snippet}

<div
	bind:clientWidth={cw}
	bind:clientHeight={ch}
	class="flex h-full w-full flex-col gap-2 overflow-hidden rounded-xl border p-3"
	style="view-transition-name: day-canvas"
>
	{#if tiny}
		<!-- tiny square: a centered doorway. -->
		<button
			type="button"
			class="flex h-full w-full flex-col items-center justify-center gap-1 text-center"
			disabled={editing}
			onclick={() => onOpen?.()}
		>
			<CalendarClock class="size-6 text-primary" />
			<span class="font-display text-sm font-semibold tracking-tight">Your day</span>
			<span class="w-full truncate px-1 text-xs text-muted-foreground">{subtitle}</span>
		</button>
	{:else if wideShort}
		<!-- wide + short: doorway on the left, the day's blocks as a horizontal strip. -->
		<div class="flex h-full w-full items-stretch gap-3">
			<button
				type="button"
				class="flex w-36 shrink-0 flex-col justify-center text-left"
				disabled={editing}
				onclick={() => onOpen?.()}
			>
				<span class="flex items-center gap-2">
					<span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
						<CalendarClock class="size-4 text-primary" />
					</span>
					<span class="font-display text-base font-semibold tracking-tight">Your day</span>
				</span>
				<span class="mt-1 truncate text-xs text-muted-foreground">{subtitle}</span>
			</button>
			{#if loading}
				<div class="flex-1 animate-pulse rounded-lg bg-muted/60"></div>
			{:else if feedBlocks.length}
				<ul
					class="scroll-fade-x -mx-1 flex min-w-0 flex-1 items-stretch gap-2 overflow-x-auto px-3 [--scroll-fade:12px]"
				>
					{#each feedBlocks as b (b.uid)}
						<li
							class="flex min-w-28 shrink-0 flex-col justify-center rounded-lg border-l-2 bg-muted/40 px-2.5 py-1.5"
							style="border-color: var(--kind-{b.kind})"
						>
							{#if say.isRough(b)}
								<span
									class="flex items-center gap-1 text-[11px] whitespace-nowrap text-muted-foreground"
								>
									<Hourglass class="size-3" />{say.where(b)}
									<span class="sr-only">, {ROUGH_HINT}</span>
								</span>
							{:else}
								<span class="text-[11px] text-muted-foreground tabular-nums"
									>{clockOf(b.start)}</span
								>
							{/if}
							<span class="line-clamp-2 text-xs font-medium text-foreground">{b.title}</span>
						</li>
					{/each}
				</ul>
			{:else}
				<div class="flex flex-1 items-center text-sm text-muted-foreground">{emptyText}</div>
			{/if}
		</div>
	{:else}
		<!-- taller: header, a highlight, then a list that fills the remaining height. -->
		<button
			type="button"
			class="flex w-full shrink-0 items-center gap-2.5 text-left"
			disabled={editing}
			onclick={() => onOpen?.()}
		>
			<span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
				<CalendarClock class="size-4 text-primary" />
			</span>
			<span class="min-w-0 flex-1">
				<span class="block font-display text-base font-semibold tracking-tight">Your day</span>
				<span class="block truncate text-xs text-muted-foreground">{subtitle}</span>
			</span>
			<ChevronRight class="size-4 shrink-0 text-muted-foreground" />
		</button>

		<div
			bind:clientWidth={bw}
			bind:clientHeight={bh}
			class="flex min-h-0 w-full flex-1 flex-col gap-2 overflow-hidden"
		>
			{#if loading}
				<div class="min-h-12 flex-1 animate-pulse rounded-lg bg-muted/60"></div>
			{:else if headBlock}
				<div
					class="shrink-0 rounded-lg border-l-2 bg-muted/40 px-3 py-2"
					style="border-color: var(--kind-{headBlock.kind})"
				>
					<span
						class="flex items-center gap-1.5 text-[10px] font-medium tracking-wide text-muted-foreground uppercase"
					>
						{#if headIsNow}
							<span class="size-1.5 rounded-full" style="background: var(--kind-{headBlock.kind})"
							></span>
						{/if}
						{headLabel}
					</span>
					<span class="mt-0.5 block truncate text-sm font-medium text-foreground"
						>{headBlock.title}</span
					>
					{#if say.isRough(headBlock)}
						<span class="flex items-center gap-1 text-xs text-muted-foreground">
							<Hourglass class="size-3" />{say.label(headBlock)}
							<span class="sr-only">, {ROUGH_HINT}</span>
						</span>
					{:else}
						<span class="block text-xs text-muted-foreground"
							>{clockOf(headBlock.start)}–{clockOf(headBlock.end)}</span
						>
					{/if}
				</div>

				{#if feedBlocks.length > 1}
					<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
						<p
							class="mb-1 shrink-0 text-[10px] font-medium tracking-wide text-muted-foreground uppercase"
						>
							{listLabel}
						</p>
						<ul
							class="scroll-fade-y min-h-0 flex-1 space-y-1 overflow-auto py-2 [--scroll-fade:8px]"
						>
							{#each feedBlocks.slice(1) as b (b.uid)}
								{@render blockRow(b)}
							{/each}
						</ul>
					</div>
				{/if}

				{#if lastUnlogged && bh > 200}
					<button
						type="button"
						class="flex shrink-0 items-center gap-2 rounded-lg border border-dashed px-3 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/40"
						disabled={editing}
						onclick={() => onOpen?.()}
					>
						<CircleHelp class="size-3.5 shrink-0 text-primary" />
						<span class="truncate">
							How did <span class="font-medium text-foreground">{lastUnlogged.title}</span> go? Tap to
							log it.
						</span>
					</button>
				{/if}
			{:else}
				<div
					class="flex flex-1 items-center justify-center text-center text-sm text-muted-foreground"
				>
					{emptyText}
				</div>
			{/if}
		</div>
	{/if}
</div>
