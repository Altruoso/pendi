<script lang="ts">
	import { cn } from '$lib/utils.js';

	/**
	 * The one onboarding/setup progress bar (goal-gradient aware). A continuous
	 * track whose fill never reads empty: `minFill` floors the fill so the very
	 * first step already shows visible progress (the defaults the user starts
	 * with are real, earned ground). Purely presentational — plain props, no
	 * store or route coupling — so every wizard surface shares one fill and
	 * label rule instead of hand-rolling its own.
	 */
	let {
		steps,
		current,
		minFill = 0.12,
		encouraging = false,
		note,
		class: className
	}: {
		/** Ordered step labels; the length defines the track. */
		steps: string[];
		/** The 1-based current step. */
		current: number;
		/** Fill floor (0-1) so the bar never reads as zero progress. */
		minFill?: number;
		/** Warm the first-step label into encouragement instead of a cold counter. */
		encouraging?: boolean;
		/** Extra context appended to the label (e.g. "Local, on this device"). */
		note?: string;
		class?: string;
	} = $props();

	const total = $derived(Math.max(steps.length, 1));
	const step = $derived(Math.min(Math.max(Math.round(current), 1), total));
	const fill = $derived(Math.min(1, Math.max(minFill, step / total)));
	const label = $derived(
		encouraging && step === 1
			? `You're already on your way · step 1 of ${total}`
			: `Step ${step} of ${total} · ${steps[step - 1] ?? ''}`
	);
</script>

<div class={cn('space-y-1.5', className)}>
	<div
		class="bg-muted h-1.5 overflow-hidden rounded-full"
		role="progressbar"
		aria-valuemin={1}
		aria-valuemax={total}
		aria-valuenow={step}
		aria-valuetext={label}
	>
		<div
			class="bg-primary-mark h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none"
			style="width:{(fill * 100).toFixed(2)}%"
		></div>
	</div>
	<p class="text-muted-foreground text-xs">
		{label}{#if note}<span> · {note}</span>{/if}
	</p>
</div>
