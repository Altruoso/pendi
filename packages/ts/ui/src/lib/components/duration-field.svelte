<script lang="ts">
	import Slider from './slider.svelte';
	import { cn } from '$lib/utils.js';

	/**
	 * A duration stored as minutes: a slider to feel the range (with the value
	 * read back as "45 min" / "1h 30m", so no unit guessing) plus a typable
	 * minutes field for exact entry — the visual control is an accelerator,
	 * never a gate. min/max/step are enforced on commit so an out-of-range value
	 * can't stick. Value is a plain number of minutes, bound like any input.
	 */
	let {
		value = $bindable(0),
		onValueChange,
		min = 0,
		max = 240,
		step = 5,
		disabled = false,
		id,
		name,
		'aria-label': ariaLabel,
		class: className
	}: {
		value?: number;
		onValueChange?: (v: number) => void;
		min?: number;
		max?: number;
		step?: number;
		disabled?: boolean;
		id?: string;
		name?: string;
		'aria-label'?: string;
		class?: string;
	} = $props();

	function fmt(m: number): string {
		if (m < 60) return `${m} min`;
		const h = Math.floor(m / 60);
		const r = m % 60;
		return r ? `${h}h ${r}m` : `${h}h`;
	}

	const clamp = (n: number) => Math.min(max, Math.max(min, Math.round(n)));

	function commit(n: number) {
		value = n;
		onValueChange?.(n);
	}

	function onType(ev: Event) {
		const raw = (ev.currentTarget as HTMLInputElement).value.trim();
		if (raw === '') {
			// Leave the last committed value; the field re-syncs on blur.
			return;
		}
		const n = Number(raw);
		if (!Number.isNaN(n)) commit(clamp(n));
	}

	function nudge(dir: 1 | -1) {
		if (disabled) return;
		commit(clamp(value + dir * step));
	}
</script>

<div class={cn('flex items-end gap-2', className)}>
	<Slider
		{id}
		{min}
		{max}
		{step}
		{disabled}
		showValue
		formatValue={fmt}
		aria-label={ariaLabel}
		{value}
		onValueChange={(v) => commit(v)}
		class="min-w-0 flex-1"
	/>
	<label
		class={cn(
			'border-input bg-background focus-within:border-ring focus-within:ring-ring/50 mb-0.5 flex h-9 shrink-0 items-center gap-1 rounded-lg border px-2 transition-colors focus-within:ring-[3px]',
			disabled && 'pointer-events-none opacity-50'
		)}
	>
		<input
			inputmode="numeric"
			aria-label={`${ariaLabel ?? 'Duration'} in minutes`}
			{disabled}
			value={String(value)}
			onchange={onType}
			onblur={(ev) => ((ev.currentTarget as HTMLInputElement).value = String(value))}
			onkeydown={(ev) => {
				if (ev.key === 'ArrowUp') {
					ev.preventDefault();
					nudge(1);
				} else if (ev.key === 'ArrowDown') {
					ev.preventDefault();
					nudge(-1);
				}
			}}
			class="text-foreground w-9 bg-transparent text-right text-sm tabular-nums outline-none"
		/>
		<span class="text-muted-foreground text-xs">min</span>
	</label>
	{#if name}
		<input type="hidden" {name} {value} />
	{/if}
</div>
