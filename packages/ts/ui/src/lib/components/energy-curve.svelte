<script lang="ts">
	import type { EnergyPoint } from '@pendi/types';
	import { cn } from '$lib/utils.js';
	import { monotonePath } from '$lib/internal/monotone-path.js';

	let {
		points,
		startMin = 0,
		endMin = 1440,
		class: className
	}: {
		points: EnergyPoint[];
		/** Visible time window (minutes), shared with the timeline for alignment. */
		startMin?: number;
		endMin?: number;
		class?: string;
	} = $props();

	const W = 100;
	const H = 1000;

	// Map energy points into the [startMin, endMin] window. x = energy (right = high),
	// y = time (top = earliest), so the curve bulges right when energy is high.
	const pts = $derived.by(() => {
		const span = Math.max(1, endMin - startMin);
		return points
			.filter((p) => p.minutes >= startMin && p.minutes <= endMin)
			.map((p) => ({
				x: 6 + p.value * (W - 12),
				y: ((p.minutes - startMin) / span) * H
			}));
	});

	// Fritsch–Carlson monotone cubic, ordered by y (time) — shared with the
	// pursuit pace chart via internal/monotone-path.
	const linePath = $derived(monotonePath(pts, 'y'));
	const areaPath = $derived(
		pts.length >= 2
			? `${linePath} L 0 ${pts[pts.length - 1].y.toFixed(2)} L 0 ${pts[0].y.toFixed(2)} Z`
			: ''
	);
</script>

<svg
	class={cn('text-primary-mark h-full w-full', className)}
	viewBox="0 0 {W} {H}"
	preserveAspectRatio="none"
	aria-label="Your predicted energy through the day — higher to the right."
	role="img"
>
	{#if areaPath}
		<path d={areaPath} fill="currentColor" opacity="0.12" />
	{/if}
	<path
		d={linePath}
		fill="none"
		stroke="currentColor"
		stroke-width="2"
		stroke-linecap="round"
		stroke-linejoin="round"
		vector-effect="non-scaling-stroke"
	/>
</svg>
