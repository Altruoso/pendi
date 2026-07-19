<script lang="ts">
	import { Minus, Plus } from '@lucide/svelte';
	import Slider from './slider.svelte';
	import { cn } from '$lib/utils.js';

	/**
	 * A duration stored as minutes: a slider to feel the range (with the value
	 * read back as "45 min" / "1h 30m", so no unit guessing) plus a stepper-style
	 * typed field — tap − / + to nudge by `step` (real 44px targets, so a
	 * 45 → 50 tweak never summons the phone keyboard), or type for exact entry.
	 * The visual controls are accelerators, never a gate. min/max/step are
	 * enforced on commit so an out-of-range value can't stick. Value is a plain
	 * number of minutes, bound like any input; `id` lands on the typable field
	 * (the labelable element), so a `<Label for>` focuses it.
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
		const el = ev.currentTarget as HTMLInputElement;
		const raw = el.value.trim();
		if (raw === '') {
			// Leave the last committed value; the field re-syncs on blur.
			return;
		}
		const n = Number(raw);
		if (!Number.isNaN(n)) commit(clamp(n));
		// Snap the visible text to the committed value here too, not only on
		// blur: when the clamp lands on the value already held (typing 999 at a
		// 240 max), state doesn't change, so the reactive attribute alone would
		// leave the rejected text on screen until blur.
		el.value = String(value);
	}

	function nudge(dir: 1 | -1) {
		if (disabled) return;
		commit(clamp(value + dir * step));
	}

	const atMin = $derived(value <= min);
	const atMax = $derived(value >= max);

	// Press-and-hold to repeat, matching the Stepper's feel. The button disables
	// itself when the hold reaches min/max, and disabled controls stop receiving
	// pointer events in some browsers, so the release is caught at the window
	// rather than trusted to the button's own handlers.
	let holdTimer: ReturnType<typeof setTimeout> | undefined;
	let holdInterval: ReturnType<typeof setInterval> | undefined;
	function startHold(dir: 1 | -1) {
		nudge(dir);
		window.addEventListener('pointerup', stopHold);
		window.addEventListener('pointercancel', stopHold);
		holdTimer = setTimeout(() => {
			holdInterval = setInterval(() => nudge(dir), 80);
		}, 400);
	}
	function stopHold() {
		window.removeEventListener('pointerup', stopHold);
		window.removeEventListener('pointercancel', stopHold);
		if (holdTimer) clearTimeout(holdTimer);
		if (holdInterval) clearInterval(holdInterval);
		holdTimer = holdInterval = undefined;
	}
	// Never leave a repeat timer running past unmount (client-only teardown).
	$effect(() => () => stopHold());
</script>

<div class={cn('flex flex-wrap items-end gap-x-2 gap-y-1', className)}>
	<Slider
		{min}
		{max}
		{step}
		{disabled}
		showValue
		formatValue={fmt}
		aria-label={ariaLabel}
		{value}
		onValueChange={(v) => commit(v)}
		class="min-w-24 flex-1 basis-24"
	/>
	<div
		class={cn(
			'border-input bg-background focus-within:border-ring focus-within:ring-ring/50 flex h-11 shrink-0 items-stretch overflow-hidden rounded-xl border transition-colors focus-within:ring-[3px]',
			disabled && 'pointer-events-none opacity-50'
		)}
	>
		<button
			type="button"
			tabindex="-1"
			aria-label="Decrease"
			class="text-muted-foreground hover:bg-muted hover:text-foreground flex w-11 items-center justify-center transition-colors disabled:opacity-40"
			disabled={disabled || atMin}
			onpointerdown={() => startHold(-1)}
			onpointerup={stopHold}
			onpointerleave={stopHold}
			onpointercancel={stopHold}
		>
			<Minus class="size-4" />
		</button>
		<input
			{id}
			inputmode="numeric"
			role="spinbutton"
			aria-label={`${ariaLabel ?? 'Duration'} in minutes`}
			aria-valuenow={value}
			aria-valuemin={min}
			aria-valuemax={max}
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
			class="text-foreground w-10 bg-transparent text-center text-sm tabular-nums outline-none"
		/>
		<span class="text-muted-foreground pointer-events-none flex items-center pr-1 text-xs">
			min
		</span>
		<button
			type="button"
			tabindex="-1"
			aria-label="Increase"
			class="text-muted-foreground hover:bg-muted hover:text-foreground flex w-11 items-center justify-center transition-colors disabled:opacity-40"
			disabled={disabled || atMax}
			onpointerdown={() => startHold(1)}
			onpointerup={stopHold}
			onpointerleave={stopHold}
			onpointercancel={stopHold}
		>
			<Plus class="size-4" />
		</button>
	</div>
	{#if name}
		<input type="hidden" {name} {value} />
	{/if}
</div>
