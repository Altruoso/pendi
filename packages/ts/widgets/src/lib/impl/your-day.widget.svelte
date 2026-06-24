<script lang="ts">
	// The "Your day" doorway — a live preview that morphs into the full timeline
	// (View Transition `day-canvas`, owned by the page). Density-aware: it summarizes
	// in a small box and elaborates with room (coming-up list + a log-the-last-event
	// nudge), so it fits any size without being cut.
	import type { WidgetProps } from '../types.js';
	import { pixelDensity } from '../sizes.js';
	import { CalendarClock, ChevronRight, CircleHelp } from '@lucide/svelte';

	let { ctx, editing, onOpen }: WidgetProps = $props();

	// The package can't reach app-core's time-format/prefs singleton, so format the
	// block's wall-clock time (`iso.slice(11,16)` → "HH:MM") against ctx.hour12.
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

	let cw = $state(0);
	let ch = $state(0);
	const density = $derived(pixelDensity(cw, ch));

	// Stable today string for past/future comparisons (won't drift mid-session).
	const todayStr = new Date().toISOString().slice(0, 10);
	const isPast = $derived(!ctx.isToday && ctx.date < todayStr);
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
	// Blocks sorted chronologically — used for past/future date views.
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
	const upNextBlock = $derived(upcoming[0] ?? null);
	// First/rest for future dates (all blocks are "upcoming").
	const firstPlanned = $derived(isFuture ? (sortedBlocks[0] ?? null) : null);
	const restPlanned = $derived(isFuture ? sortedBlocks.slice(1) : []);
	// The most recent block that's ended but isn't marked done/skipped.
	// Works for both today (only blocks before now) and past dates (all blocks).
	const lastUnlogged = $derived.by(() => {
		void tickN;
		if (isFuture) return null;
		const candidates = ctx.isToday
			? blocks.filter((b) => blockMin(b.end) <= nowMin && !b.outcome)
			: sortedBlocks.filter((b) => !b.outcome);
		return candidates.sort((a, b) => blockMin(b.end) - blockMin(a.end))[0] ?? null;
	});
	// The plan is still generating and we have nothing yet → show our own loader
	// (the page no longer skeletons wholesale; only plan-fed widgets wait).
	const loading = $derived(ctx.planLoading && !ctx.plan);
	const subtitle = $derived(
		loading
			? 'Shaping your day…'
			: ctx.isToday
				? density !== 'compact'
					? `${blocks.length} on your timeline`
					: currentBlock
						? `Now · ${currentBlock.title}`
						: upNextBlock
							? `Next · ${upNextBlock.title}`
							: `${blocks.length} on your timeline`
				: isFuture
					? density !== 'compact'
						? `${blocks.length} planned`
						: firstPlanned
							? `First · ${firstPlanned.title}`
							: `${blocks.length} planned`
					: `${blocks.length} events`
	);
</script>

<div
	bind:clientWidth={cw}
	bind:clientHeight={ch}
	class="flex h-full flex-col gap-2 rounded-xl border p-3"
	class:justify-center={density === 'compact'}
	style="view-transition-name: day-canvas"
>
	<button
		type="button"
		class="flex w-full items-center gap-2.5 text-left"
		disabled={editing}
		onclick={onOpen}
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

	{#if loading}
		<div class="mt-1 min-h-12 flex-1 animate-pulse rounded-lg bg-muted/60"></div>
	{/if}
	{#if !loading && density !== 'compact'}
		{#if ctx.isToday}
			{#if currentBlock}
				<div
					class="rounded-lg border-l-2 bg-muted/40 py-2 pr-3 pl-3"
					style="border-color: var(--kind-{currentBlock.kind})"
				>
					<span
						class="flex items-center gap-1.5 text-[10px] font-medium tracking-wide text-muted-foreground uppercase"
					>
						<span class="size-1.5 rounded-full" style="background: var(--kind-{currentBlock.kind})"
						></span>
						Happening now
					</span>
					<span class="mt-0.5 block truncate text-sm font-medium text-foreground"
						>{currentBlock.title}</span
					>
					<span class="block text-xs text-muted-foreground"
						>{clockOf(currentBlock.start)}–{clockOf(currentBlock.end)}</span
					>
				</div>
			{:else if upNextBlock}
				<div class="rounded-lg bg-muted/40 px-3 py-2">
					<span class="text-[10px] font-medium tracking-wide text-muted-foreground uppercase"
						>Up next</span
					>
					<span class="mt-0.5 block truncate text-sm font-medium text-foreground"
						>{upNextBlock.title}</span
					>
					<span class="block text-xs text-muted-foreground">{clockOf(upNextBlock.start)}</span>
				</div>
			{/if}
		{:else if isFuture && firstPlanned}
			<div class="rounded-lg bg-muted/40 px-3 py-2">
				<span class="text-[10px] font-medium tracking-wide text-muted-foreground uppercase"
					>First up</span
				>
				<span class="mt-0.5 block truncate text-sm font-medium text-foreground"
					>{firstPlanned.title}</span
				>
				<span class="block text-xs text-muted-foreground">{clockOf(firstPlanned.start)}</span>
			</div>
		{:else if isPast && sortedBlocks.length > 0}
			<div
				class="rounded-lg border-l-2 bg-muted/40 py-2 pr-3 pl-3"
				style="border-color: var(--kind-{sortedBlocks[0].kind})"
			>
				<span class="text-[10px] font-medium tracking-wide text-muted-foreground uppercase"
					>Started with</span
				>
				<span class="mt-0.5 block truncate text-sm font-medium text-foreground"
					>{sortedBlocks[0].title}</span
				>
				<span class="block text-xs text-muted-foreground">{clockOf(sortedBlocks[0].start)}</span>
			</div>
		{/if}
	{/if}

	{#if !loading && density === 'expanded'}
		{#if lastUnlogged}
			<button
				type="button"
				class="flex items-center gap-2 rounded-lg border border-dashed px-3 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/40"
				disabled={editing}
				onclick={onOpen}
			>
				<CircleHelp class="size-3.5 shrink-0 text-primary" />
				<span class="truncate">
					How did <span class="font-medium text-foreground">{lastUnlogged.title}</span> go? Tap to log
					it.
				</span>
			</button>
		{/if}
		{#if ctx.isToday && upcoming.length > (currentBlock ? 0 : 1)}
			<div class="min-h-0 flex-1 overflow-auto">
				<p class="mb-1 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
					Coming up
				</p>
				<ul class="space-y-1">
					{#each upcoming.slice(currentBlock ? 0 : 1, currentBlock ? 5 : 6) as b (b.uid)}
						<li class="flex items-center gap-2 text-xs">
							<span class="size-1.5 shrink-0 rounded-full" style="background: var(--kind-{b.kind})"
							></span>
							<span class="w-14 shrink-0 text-muted-foreground tabular-nums"
								>{clockOf(b.start)}</span
							>
							<span class="truncate">{b.title}</span>
						</li>
					{/each}
				</ul>
			</div>
		{:else if isFuture && restPlanned.length > 0}
			<div class="min-h-0 flex-1 overflow-auto">
				<p class="mb-1 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
					What's planned
				</p>
				<ul class="space-y-1">
					{#each restPlanned.slice(0, 6) as b (b.uid)}
						<li class="flex items-center gap-2 text-xs">
							<span class="size-1.5 shrink-0 rounded-full" style="background: var(--kind-{b.kind})"
							></span>
							<span class="w-14 shrink-0 text-muted-foreground tabular-nums"
								>{clockOf(b.start)}</span
							>
							<span class="truncate">{b.title}</span>
						</li>
					{/each}
				</ul>
			</div>
		{:else if isPast && sortedBlocks.length > 1}
			<div class="min-h-0 flex-1 overflow-auto">
				<p class="mb-1 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
					What happened
				</p>
				<ul class="space-y-1">
					{#each sortedBlocks.slice(1, 7) as b (b.uid)}
						<li class="flex items-center gap-2 text-xs">
							<span class="size-1.5 shrink-0 rounded-full" style="background: var(--kind-{b.kind})"
							></span>
							<span class="w-14 shrink-0 text-muted-foreground tabular-nums"
								>{clockOf(b.start)}</span
							>
							<span class="truncate">{b.title}</span>
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	{/if}
</div>
