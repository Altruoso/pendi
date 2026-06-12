<script lang="ts">
	import { cn } from '$lib/utils.js';

	/**
	 * Sessions per week as dots against a cadence target — workouts vs the
	 * exercise hobby's cadence. Filled dots happened; the remaining target
	 * renders as quiet rings (hollow, never red). Small enough that plain
	 * markup beats a chart: it reads like a sentence, not a dashboard.
	 */
	let {
		weeks,
		target,
		color = 'var(--kind-movement)',
		class: className
	}: {
		/** One row per week, oldest first (≤ ~4). */
		weeks: { label: string; count: number }[];
		/** Sessions aimed for per week (the hobby's cadence). */
		target: number;
		color?: string;
		class?: string;
	} = $props();

	const dots = (count: number): { filled: boolean }[] => {
		const shown = Math.max(target, count);
		return Array.from({ length: Math.min(shown, 10) }, (_, i) => ({
			filled: i < count
		}));
	};
</script>

<div class={cn('space-y-1.5', className)}>
	{#each weeks as w (w.label)}
		<div class="flex items-center gap-3">
			<span class="text-muted-foreground w-16 shrink-0 text-[11px]">{w.label}</span>
			<div
				class="flex items-center gap-1.5"
				role="img"
				aria-label="{w.count} of {target} sessions"
			>
				{#each dots(w.count) as dot, i (i)}
					{#if dot.filled}
						<span
							class="size-2.5 rounded-full"
							style="background-color: {color}; opacity: 0.85;"
						></span>
					{:else}
						<span
							class="size-2.5 rounded-full border"
							style="border-color: {color}; opacity: 0.45;"
						></span>
					{/if}
				{/each}
				{#if w.count > 10}
					<span class="text-muted-foreground text-[10px] tabular-nums">+{w.count - 10}</span>
				{/if}
			</div>
		</div>
	{/each}
</div>
