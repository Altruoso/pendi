<script lang="ts">
	import type { EnergyPoint } from '@pendi/types';
	import { cn } from '$lib/utils.js';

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

	/** Fritsch–Carlson monotone cubic through points ordered by y (time). */
	function monotonePath(p: { x: number; y: number }[]): string {
		const n = p.length;
		if (n < 2) return n === 1 ? `M ${p[0].x} ${p[0].y}` : '';
		const dys: number[] = [];
		const secant: number[] = [];
		for (let i = 0; i < n - 1; i++) {
			const dy = p[i + 1].y - p[i].y || 1e-6;
			dys.push(dy);
			secant.push((p[i + 1].x - p[i].x) / dy);
		}
		const m: number[] = new Array(n);
		m[0] = secant[0];
		m[n - 1] = secant[n - 2];
		for (let i = 1; i < n - 1; i++) {
			if (secant[i - 1] * secant[i] <= 0) m[i] = 0;
			else m[i] = (secant[i - 1] + secant[i]) / 2;
		}
		for (let i = 0; i < n - 1; i++) {
			if (secant[i] === 0) {
				m[i] = 0;
				m[i + 1] = 0;
				continue;
			}
			const a = m[i] / secant[i];
			const b = m[i + 1] / secant[i];
			const s = a * a + b * b;
			if (s > 9) {
				const t = 3 / Math.sqrt(s);
				m[i] = t * a * secant[i];
				m[i + 1] = t * b * secant[i];
			}
		}
		let d = `M ${p[0].x.toFixed(2)} ${p[0].y.toFixed(2)}`;
		for (let i = 0; i < n - 1; i++) {
			const dy = dys[i];
			const c1x = p[i].x + (m[i] * dy) / 3;
			const c1y = p[i].y + dy / 3;
			const c2x = p[i + 1].x - (m[i + 1] * dy) / 3;
			const c2y = p[i + 1].y - dy / 3;
			d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${p[i + 1].x.toFixed(2)} ${p[i + 1].y.toFixed(2)}`;
		}
		return d;
	}

	const linePath = $derived(monotonePath(pts));
	const areaPath = $derived(
		pts.length >= 2
			? `${linePath} L 0 ${pts[pts.length - 1].y.toFixed(2)} L 0 ${pts[0].y.toFixed(2)} Z`
			: ''
	);
</script>

<svg
	class={cn('text-primary h-full w-full', className)}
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
