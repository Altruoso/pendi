<script lang="ts">
	// The daily-balance donut — a doorway into its detail. Space-filling: the donut
	// grows to fill the MEASURED body (so a big desktop cell shows a big donut, not a
	// small one marooned in blank space), and the chrome around it expands to use
	// whatever room is left — legend, then the gentle state lines, then the
	// ideal-vs-actual needs bars (beside the donut when there's width, stacked below
	// when there's height). Reality over allotment: measured sleep/movement win
	// (threaded in via ctx — the package can't reach the app's health snapshot
	// directly). The tile carries the `wellbeing-donut` view-transition-name; tapping
	// calls onOpen and the host morphs this donut into the detail.
	import type { WidgetProps } from '../../types.js';
	import { cycleDonutModel } from '@pendi/engine';
	import CycleDonut from '@pendi/ui/cycle-donut';
	import NeedsBars from '@pendi/ui/needs-bars';
	import { HeartPulse, ChevronRight } from '@lucide/svelte';

	let { ctx, editing, onOpen }: WidgetProps = $props();

	let cw = $state(0);
	let ch = $state(0);
	// The body region below the header — measured, so the donut sizes to real pixels.
	let bw = $state(0);
	let bh = $state(0);

	const todayStr = new Date().toISOString().slice(0, 10);
	const isPast = $derived(!ctx.isToday && ctx.date < todayStr);
	const headerSub = $derived(
		ctx.isToday ? "How today's hours sit" : isPast ? 'How that day sat' : 'How the day is planned'
	);
	const centerTitle = $derived(ctx.isToday ? 'Today' : isPast ? 'That day' : 'Planned');

	// A tiny square cell shows the donut alone (no header); everything larger gets the
	// header + a body that fills. Driven by the measured box, not a size token.
	const tiny = $derived(cw > 0 && cw < 150 && ch < 150);

	const model = $derived.by(() => {
		if (!ctx.plan?.balance || !ctx.profile) return null;
		try {
			return cycleDonutModel({
				balance: ctx.plan.balance,
				quota: ctx.plan.quota,
				profile: ctx.profile,
				measuredSleepMin: ctx.measuredSleepMin,
				measuredMovementMin: ctx.measuredMovementMin
			});
		} catch {
			return null;
		}
	});

	// The donut fills the smaller body dimension (capped so it stays tasteful on huge
	// canvases), so it grows with the cell instead of floating at a fixed size.
	const donutPx = $derived(Math.round(Math.max(72, Math.min(bw || cw, bh || ch, 264))));
	// Lay the needs bars BESIDE the donut when there's spare width; STACK legend +
	// lines (+ bars) below when there's spare height; else just the donut.
	const beside = $derived(bw - donutPx > 150);
	// How much extra room there is to elaborate (extends the stacked chrome). On a
	// short-wide cell (wide/banner) the donut fills the whole height, so this is ~0.
	const roomBelow = $derived(bh - donutPx);
	// The legend sits under the donut in BOTH layouts, so it only fits when the
	// donut leaves it a row of height (~28px + the flex gap). Without this gate a
	// short-wide cell stacked donut + legend PAST the body height and clipped both.
	const legendFits = $derived(roomBelow > 40);
	const below = $derived(!beside && legendFits);

	const hoursish = (min: number): string => {
		const h = Math.round(min / 30) / 2;
		return h === Math.floor(h) ? `${h}h` : `${Math.floor(h)}½h`;
	};
	const lensLegend = $derived((model?.lenses ?? []).filter((l) => l.minutes > 0));

	// Gentle one-line states, from the quota report.
	const lines = $derived.by((): { dot: string; label: string }[] => {
		const q = ctx.plan?.quota;
		if (!q) return [];
		const out = [
			{
				dot: 'var(--kind-rest)',
				label: q.sleep.state === 'under' ? 'Sleep runs a little short' : 'Sleep on track'
			},
			{
				dot: 'var(--kind-personal)',
				label:
					q.youTime.state === 'under'
						? 'Your own time is thin'
						: q.youTime.state === 'high'
							? "Plenty of time that's yours"
							: 'You-time in a good place'
			}
		];
		if (ctx.profile?.quotas?.socialMin !== 0)
			out.push({
				dot: 'var(--kind-connection)',
				label:
					q.social.state === 'under'
						? 'A quiet day for connection'
						: q.social.state === 'high'
							? 'A full, social day'
							: 'Connection in a good place'
			});
		return out;
	});
</script>

{#snippet legend()}
	{#if lensLegend.length}
		<ul class="flex max-w-full shrink-0 flex-wrap items-center justify-center gap-x-2.5 gap-y-0.5">
			{#each lensLegend as l (l.label)}
				<li class="flex items-center gap-1 text-[11px] text-muted-foreground">
					<span class="size-1.5 shrink-0 rounded-full" style="background: {l.color}"></span>
					<span>{l.name ?? l.label}</span>
					<span class="tabular-nums">{hoursish(l.minutes)}</span>
				</li>
			{/each}
		</ul>
	{/if}
{/snippet}

{#snippet stateLines()}
	{#if lines.length}
		<ul class="w-full shrink-0 space-y-1">
			{#each lines as l (l.dot)}
				<li class="flex items-center gap-2 text-xs text-muted-foreground">
					<span class="size-1.5 shrink-0 rounded-full" style="background: {l.dot}"></span>
					{l.label}
				</li>
			{/each}
		</ul>
	{/if}
{/snippet}

{#snippet donut()}
	<button
		type="button"
		class="block shrink-0"
		style="width: {donutPx}px; height: {donutPx}px"
		disabled={editing}
		aria-label="Open wellbeing detail"
		onclick={() => onOpen?.()}
	>
		<CycleDonut
			segments={model!.segments}
			ideal={model!.ideal}
			lenses={model!.lenses}
			{centerTitle}
			centerSub=""
			ariaLabel="How the day's 24 hours are shaped against your targets (the dashed inner ring)"
			class="size-full"
		/>
	</button>
{/snippet}

<div
	bind:clientWidth={cw}
	bind:clientHeight={ch}
	class="flex h-full w-full flex-col gap-2 overflow-hidden rounded-xl border p-3"
	style="view-transition-name: wellbeing-donut"
>
	{#if !tiny}
		<button
			type="button"
			class="flex w-full shrink-0 items-center gap-2.5 text-left"
			disabled={editing}
			onclick={() => onOpen?.()}
		>
			<span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
				<HeartPulse class="size-4 text-primary" />
			</span>
			<span class="min-w-0 flex-1">
				<span class="block font-display text-base font-semibold tracking-tight">Wellbeing</span>
				<span class="block truncate text-xs text-muted-foreground">{headerSub}</span>
			</span>
			<ChevronRight class="size-4 shrink-0 text-muted-foreground" />
		</button>
	{/if}

	<div
		bind:clientWidth={bw}
		bind:clientHeight={bh}
		class="flex min-h-0 w-full flex-1 overflow-hidden"
	>
		{#if model}
			{#if beside}
				<!-- Wide: donut (+ legend when it fits) on the left, needs bars filling the right. -->
				<div class="flex w-full items-center gap-4">
					<div class="flex shrink-0 flex-col items-center justify-center gap-2">
						{@render donut()}
						{#if legendFits}
							{@render legend()}
						{/if}
					</div>
					<div class="min-h-0 min-w-0 flex-1 self-stretch overflow-auto py-1">
						<NeedsBars rows={model.needRows} />
					</div>
				</div>
			{:else}
				<!-- Tall/square: donut fills the width, legend + lines fill the height below. -->
				<div class="flex w-full flex-col items-center justify-center gap-2 overflow-hidden">
					{@render donut()}
					{#if below}
						{@render legend()}
					{/if}
					{#if below && roomBelow > 132}
						{@render stateLines()}
					{/if}
					{#if below && roomBelow > 240}
						<div class="min-h-0 w-full flex-1 overflow-auto pt-1">
							<NeedsBars rows={model.needRows} />
						</div>
					{/if}
				</div>
			{/if}
		{:else if ctx.planLoading}
			<div class="flex w-full items-center justify-center">
				<div
					class="animate-pulse rounded-full bg-muted/60"
					style="width: {donutPx}px; height: {donutPx}px"
				></div>
			</div>
		{:else}
			<p class="self-center text-sm text-muted-foreground">
				Your cycle picture appears once the day is planned.
			</p>
		{/if}
	</div>
</div>
