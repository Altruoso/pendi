<script lang="ts">
	// One cycle, summarized: the balance donut (with the dashed research-ideal
	// ring + character lenses) and, on the `full` variant, the needs bars + the
	// "Meals & easing" line. Pure presentation — the caller builds `model` with
	// the engine's `cycleDonutModel(...)`, so the home widget, its detail view,
	// and anywhere else share one shape.
	import { cn } from '$lib/utils.js';
	import CycleDonut from './cycle-donut.svelte';
	import NeedsBars, { type NeedRow } from './needs-bars.svelte';

	type Slice = { label: string; minutes: number; color: string };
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
</script>

<div class={cn('flex flex-col items-center gap-3 sm:flex-row sm:items-start', className)}>
	<CycleDonut
		segments={model.segments}
		ideal={model.ideal}
		lenses={model.lenses}
		{centerTitle}
		{centerSub}
		{ariaLabel}
		class={cn('shrink-0', donutSize)}
	/>
	{#if bars && model.needRows?.length}
		<div class="w-full min-w-0 flex-1 space-y-2">
			<NeedsBars rows={model.needRows} />
			<div class="flex items-baseline gap-2 text-sm">
				<span
					class="size-2 shrink-0 translate-y-px rounded-full"
					style="background: var(--kind-meal)"
					aria-hidden="true"
				></span>
				<span class="text-muted-foreground">Meals &amp; easing</span>
				<span class="text-muted-foreground tabular-nums">{hoursish(meals)}</span>
			</div>
		</div>
	{/if}
</div>
