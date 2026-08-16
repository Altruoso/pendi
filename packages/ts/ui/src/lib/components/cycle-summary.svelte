<script lang="ts">
	// One cycle, summarized: the balance donut (with the dashed research-ideal
	// ring + character lenses) and, on the `full` variant, the needs bars + the
	// "Meals & easing" line. Pure presentation — the caller builds `model` with
	// the engine's `cycleDonutModel(...)`, so the home widget, its detail view,
	// and anywhere else share one shape.
	import { cn } from '$lib/utils.js';
	import CycleDonut from './cycle-donut.svelte';
	import NeedsBars, { type NeedRow } from './needs-bars.svelte';

	type Slice = { label: string; minutes: number; color: string; name?: string };
	let {
		model,
		centerTitle = '',
		centerSub = '',
		variant = 'compact',
		size = 'md',
		showBars,
		ariaLabel,
		class: className = ''
	}: {
		/** Structurally the engine's `CycleDonutModel`. */
		model: { segments: Slice[]; ideal?: Slice[]; lenses?: Slice[]; needRows?: NeedRow[] };
		centerTitle?: string;
		centerSub?: string;
		/** `compact` = donut only (the home tile); `full` = donut + needs bars. */
		variant?: 'compact' | 'full';
		size?: 'sm' | 'md' | 'lg';
		/** Override the variant's default for the needs bars. */
		showBars?: boolean;
		ariaLabel: string;
		class?: string;
	} = $props();

	const donutSize = $derived(size === 'sm' ? 'size-28' : size === 'lg' ? 'size-44' : 'size-36');
	const bars = $derived(showBars ?? variant === 'full');
	const meals = $derived(model.segments.find((s) => s.label === 'Meals & easing')?.minutes ?? 0);
	const hoursish = (min: number): string => {
		const h = Math.round(min / 30) / 2;
		return h === Math.floor(h) ? `${h}h` : `${Math.floor(h)}½h`;
	};
	// The donut's character lenses (leisure / mind / body) are thin arcs whose
	// only label is an SVG <title> — invisible on touch. Name them in a small
	// visible legend so the colors read without a hover.
	const lensLegend = $derived((model.lenses ?? []).filter((l) => l.minutes > 0));
</script>

<div class={cn('flex flex-col items-center gap-3 sm:flex-row sm:items-start', className)}>
	<div class="flex shrink-0 flex-col items-center gap-1.5">
		<CycleDonut
			segments={model.segments}
			ideal={model.ideal}
			lenses={model.lenses}
			{centerTitle}
			{centerSub}
			{ariaLabel}
			class={donutSize}
		/>
		{#if lensLegend.length}
			<ul class="flex max-w-full flex-wrap items-center justify-center gap-x-2.5 gap-y-0.5">
				{#each lensLegend as l (l.label)}
					<li class="flex items-center gap-1 text-[11px] text-muted-foreground">
						<span class="size-1.5 shrink-0 rounded-full" style="background: {l.color}"></span>
						<span>{l.name ?? l.label}</span>
						<span class="tabular-nums">{hoursish(l.minutes)}</span>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
	{#if bars && model.needRows?.length}
		<div class="w-full min-w-0 flex-1 space-y-2">
			<NeedsBars rows={model.needRows} />
			<div class="flex items-baseline gap-2 text-sm">
				<span
					class="size-2 shrink-0 translate-y-px rounded-full"
					style="background: var(--kind-break-mark)"
					aria-hidden="true"
				></span>
				<span class="text-muted-foreground">Meals &amp; easing</span>
				<span class="text-muted-foreground tabular-nums">{hoursish(meals)}</span>
			</div>
		</div>
	{/if}
</div>
