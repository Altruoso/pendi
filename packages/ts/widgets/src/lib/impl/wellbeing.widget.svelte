<script lang="ts">
	// The daily-balance donut — a doorway that morphs into the detail (View
	// Transition `wellbeing-donut`). Density-aware: just the donut when small,
	// donut + state lines at medium, donut + the ideal-vs-actual needs bars when
	// there's room. Reality over allotment: measured sleep/movement win (threaded
	// in via ctx — the package can't reach the app's health snapshot directly).
	import type { WidgetProps } from '../types.js';
	import { pixelDensity } from '../sizes.js';
	import { cycleDonutModel } from '@pendi/engine';
	import CycleDonut from '@pendi/ui/cycle-donut';
	import NeedsBars from '@pendi/ui/needs-bars';
	import { HeartPulse, ChevronRight } from '@lucide/svelte';

	let { ctx, editing, onOpen }: WidgetProps = $props();

	let cw = $state(0);
	let ch = $state(0);
	const density = $derived(pixelDensity(cw, ch));

	const todayStr = new Date().toISOString().slice(0, 10);
	const isPast = $derived(!ctx.isToday && ctx.date < todayStr);
	const headerSub = $derived(
		ctx.isToday ? "How today's hours sit" : isPast ? 'How that day sat' : 'How the day is planned'
	);
	const centerTitle = $derived(ctx.isToday ? 'Today' : isPast ? 'That day' : 'Planned');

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
	const donutSize = $derived(
		density === 'compact' ? 'size-28' : density === 'expanded' ? 'size-40' : 'size-32'
	);

	// Gentle one-line states (medium density), from the quota report.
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

<div
	bind:clientWidth={cw}
	bind:clientHeight={ch}
	class="flex h-full flex-col gap-2 rounded-xl border p-3"
	style="view-transition-name: wellbeing-donut"
>
	<button
		type="button"
		class="flex w-full items-center gap-2.5 text-left"
		disabled={editing}
		onclick={onOpen}
	>
		<span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
			<HeartPulse class="size-4 text-primary" />
		</span>
		<span class="min-w-0 flex-1">
			<span class="block font-display text-base font-semibold tracking-tight">Wellbeing</span>
			{#if density !== 'compact'}
				<span class="block truncate text-xs text-muted-foreground">{headerSub}</span>
			{/if}
		</span>
		<ChevronRight class="size-4 shrink-0 text-muted-foreground" />
	</button>

	{#if model}
		<div
			class="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 {density === 'expanded'
				? 'sm:flex-row sm:items-center'
				: ''}"
		>
			<button
				type="button"
				class="shrink-0"
				disabled={editing}
				aria-label="Open wellbeing detail"
				onclick={onOpen}
			>
				<CycleDonut
					segments={model.segments}
					ideal={model.ideal}
					lenses={model.lenses}
					{centerTitle}
					centerSub=""
					ariaLabel="How today's 24 hours are shaped against your targets (the dashed inner ring)"
					class={donutSize}
				/>
			</button>
			{#if density === 'expanded'}
				<div class="w-full min-w-0 flex-1">
					<NeedsBars rows={model.needRows} />
				</div>
			{:else if density === 'full' && lines.length}
				<ul class="w-full space-y-1">
					{#each lines as l (l.dot)}
						<li class="flex items-center gap-2 text-xs text-muted-foreground">
							<span class="size-1.5 shrink-0 rounded-full" style="background: {l.dot}"></span>
							{l.label}
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	{:else if ctx.planLoading}
		<div class="flex min-h-0 flex-1 items-center justify-center">
			<div class="size-28 animate-pulse rounded-full bg-muted/60"></div>
		</div>
	{:else}
		<p class="mt-2 text-sm text-muted-foreground">
			Your cycle picture appears once the day is planned.
		</p>
	{/if}
</div>
