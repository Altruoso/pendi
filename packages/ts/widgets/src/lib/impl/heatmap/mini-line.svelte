<script lang="ts">
	// A tiny area+line of the series over the window. Pure SVG (measured box →
	// viewBox in px so strokes stay crisp), no chart lib. The last point is
	// emphasized so "today" reads at a glance.
	import type { SeriesPoint } from './cells.js';
	import { baseColor, fillColor } from './palette.js';

	let {
		series,
		colorKey
	}: {
		series: SeriesPoint[];
		colorKey?: string;
	} = $props();

	let w = $state(0);
	let h = $state(0);

	const geom = $derived.by(() => {
		const n = series.length;
		if (n === 0 || w <= 0 || h <= 0) return null;
		const pad = 3;
		const max = Math.max(1, ...series.map((p) => p.value));
		const innerW = Math.max(1, w - pad * 2);
		const innerH = Math.max(1, h - pad * 2);
		const x = (i: number) => pad + (n === 1 ? innerW / 2 : (i / (n - 1)) * innerW);
		const y = (v: number) => pad + innerH - (v / max) * innerH;
		const pts = series.map((p, i) => ({ x: x(i), y: y(p.value) }));
		const line = pts
			.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
			.join(' ');
		const area = `${line} L ${pts[n - 1].x.toFixed(1)} ${(h - pad).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(h - pad).toFixed(1)} Z`;
		return { line, area, last: pts[n - 1] };
	});
</script>

<div bind:clientWidth={w} bind:clientHeight={h} class="h-full w-full">
	{#if geom}
		<svg width={w} height={h} viewBox="0 0 {w} {h}" class="block" role="img" aria-label="Trend">
			<path d={geom.area} fill={fillColor(colorKey, 18)} stroke="none" />
			<path
				d={geom.line}
				fill="none"
				stroke={baseColor(colorKey)}
				stroke-width="2"
				stroke-linejoin="round"
				stroke-linecap="round"
			/>
			<circle cx={geom.last.x} cy={geom.last.y} r="2.5" fill={baseColor(colorKey)} />
		</svg>
	{/if}
</div>
