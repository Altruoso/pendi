<script lang="ts">
	import { Slider as SliderPrimitive } from 'bits-ui';
	import { cn } from '$lib/utils.js';

	/**
	 * A themed single-value slider over bits-ui's Slider primitive. For "how much of
	 * X feels right" judgements where the exact digit barely matters: it anchors a
	 * healthy default and makes the range visible instead of demanding a number from
	 * a blank field. `formatValue` lets the bubble read "7.5h" / "25 min" without the
	 * caller reformatting. Value stays a plain number, bound the same as before.
	 */
	let {
		value = $bindable(0),
		onValueChange,
		min,
		max,
		step = 1,
		showValue = false,
		formatValue,
		ticks,
		disabled = false,
		id,
		name,
		'aria-label': ariaLabel,
		class: className
	}: {
		value?: number;
		onValueChange?: (v: number) => void;
		min: number;
		max: number;
		step?: number;
		showValue?: boolean;
		formatValue?: (v: number) => string;
		ticks?: number[];
		disabled?: boolean;
		id?: string;
		name?: string;
		'aria-label'?: string;
		class?: string;
	} = $props();

	const clamped = $derived(Math.min(max, Math.max(min, value)));
	const pct = $derived(max > min ? ((clamped - min) / (max - min)) * 100 : 0);
	const display = $derived(formatValue ? formatValue(clamped) : String(clamped));
	const tickPct = (t: number) => (max > min ? ((t - min) / (max - min)) * 100 : 0);
</script>

<div class={cn('w-full', className)}>
	{#if showValue}
		<div class="relative mb-1 h-6">
			<!-- The one control that draws both accents, deliberately, and this
			     bubble is the reason it cannot draw just one. It is a FILL with 12px
			     text on it, so it owes 4.5:1 against `--primary-foreground`, and only
			     `--primary` pays that — the ink is tuned against the raw accent, and
			     on `--primary-mark` it falls to 3.43 (worst, Sand × Honey). The range
			     below it is a bare bar with nothing on it, so it owes 3:1 against the
			     track and only `--primary-mark` pays THAT. Two jobs, two floors, two
			     tokens; they measure 0.031 apart in OKLab on Dawn × Clementine — at
			     the perceptual floor, i.e. barely a difference — and 0.151 on Sand ×
			     Honey, where they are visibly two oranges. Reported rather than
			     reconciled: closing it means giving the bubble its own ink, which is
			     a design decision. -->
			<span
				class="bg-primary text-primary-foreground pointer-events-none absolute -translate-x-1/2 rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums shadow-sm"
				style="left: {pct}%"
			>
				{display}
			</span>
		</div>
	{/if}
	<SliderPrimitive.Root
		type="single"
		bind:value
		{min}
		{max}
		{step}
		{disabled}
		{id}
		aria-label={ariaLabel}
		onValueChange={(v) => onValueChange?.(v as number)}
		class="relative flex w-full touch-none items-center py-2 select-none data-[disabled]:opacity-50"
	>
		{#snippet children({ thumbItems })}
			<!-- data-slot, not a border here: it lets the neobrutalist style reach the
			     track without putting an edge on it in the default style. -->
			<span
				data-slot="slider-track"
				class="bg-muted relative h-2 w-full grow overflow-hidden rounded-full"
			>
				<SliderPrimitive.Range data-slot="slider-range" class="bg-primary-mark absolute h-full" />
			</span>
			{#if ticks}
				{#each ticks as t (t)}
					<span
						class="bg-border pointer-events-none absolute top-1/2 h-2 w-px -translate-y-1/2"
						style="left: {tickPct(t)}%"
					></span>
				{/each}
			{/if}
			{#each thumbItems as thumb (thumb.index)}
				<SliderPrimitive.Thumb
					index={thumb.index}
					data-slot="slider-thumb"
					class="border-primary-mark bg-background ring-ring/40 block size-5 rounded-full border-2 shadow-sm transition-colors focus-visible:ring-4 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
				/>
			{/each}
		{/snippet}
	</SliderPrimitive.Root>
	{#if name}
		<input type="hidden" {name} value={clamped} />
	{/if}
</div>
