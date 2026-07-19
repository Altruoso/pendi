<script lang="ts">
	import { Minus, Plus } from '@lucide/svelte';
	import { cn } from '$lib/utils.js';

	/**
	 * A small integer field as [-] value [+]. For "how many days between" or "+1
	 * episode" the intent is almost always increment/decrement, not free authorship,
	 * so this gives real 44px tap targets instead of a native number spinner's
	 * invisible arrows. The centre stays typeable for large jumps. `allowEmpty` keeps
	 * optional fields genuinely blank (never coerced to 0). Value is number|undefined.
	 */
	let {
		value = $bindable(undefined),
		onValueChange,
		min = -Infinity,
		max = Infinity,
		step = 1,
		allowEmpty = true,
		suffix,
		disabled = false,
		id,
		name,
		'aria-label': ariaLabel,
		class: className
	}: {
		value?: number | undefined;
		onValueChange?: (v: number | undefined) => void;
		min?: number;
		max?: number;
		step?: number;
		allowEmpty?: boolean;
		suffix?: string;
		disabled?: boolean;
		id?: string;
		name?: string;
		'aria-label'?: string;
		class?: string;
	} = $props();

	const clamp = (n: number) => Math.min(max, Math.max(min, n));

	function commit(next: number | undefined) {
		value = next;
		onValueChange?.(next);
	}

	function nudge(dir: 1 | -1) {
		if (disabled) return;
		// A blank field nudges off the nearer bound (a gentle default) so the first
		// tap lands somewhere sensible rather than jumping to NaN.
		const base =
			value ?? (dir > 0 ? (Number.isFinite(min) ? min : 0) : Number.isFinite(max) ? max : 0);
		commit(clamp(base + dir * step));
	}

	const atMin = $derived(value != null && value <= min);
	const atMax = $derived(value != null && value >= max);

	function onInput(e: Event) {
		const raw = (e.currentTarget as HTMLInputElement).value.trim();
		if (raw === '') {
			commit(allowEmpty ? undefined : clamp(Number.isFinite(min) ? min : 0));
			return;
		}
		const n = Number(raw);
		if (!Number.isNaN(n)) commit(n);
	}

	function onBlur() {
		if (value != null) commit(clamp(value));
	}

	// Press-and-hold to repeat, matching a real stepper's feel. The button
	// disables itself when the hold reaches min/max, and disabled controls stop
	// receiving pointer events in some browsers, so the release is caught at the
	// window rather than trusted to the button's own handlers.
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

<div
	class={cn(
		'border-input bg-background inline-flex h-11 items-stretch overflow-hidden rounded-xl border',
		disabled && 'pointer-events-none opacity-50',
		className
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
		{name}
		{disabled}
		inputmode="numeric"
		role="spinbutton"
		aria-label={ariaLabel}
		aria-valuenow={value ?? undefined}
		aria-valuemin={Number.isFinite(min) ? min : undefined}
		aria-valuemax={Number.isFinite(max) ? max : undefined}
		value={value ?? ''}
		oninput={onInput}
		onblur={onBlur}
		onkeydown={(e) => {
			if (e.key === 'ArrowUp') {
				e.preventDefault();
				nudge(1);
			} else if (e.key === 'ArrowDown') {
				e.preventDefault();
				nudge(-1);
			}
		}}
		class="text-foreground border-input w-16 border-x bg-transparent text-center text-sm font-semibold tabular-nums outline-none"
	/>
	{#if suffix}
		<span class="text-muted-foreground pointer-events-none flex items-center pr-2.5 pl-2 text-sm">
			{suffix}
		</span>
	{/if}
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
