<script lang="ts">
	// A tiny area+line of the series over the window. Pure SVG (measured box →
	// viewBox in px so strokes stay crisp), no chart lib. The last point is
	// emphasized so "today" reads at a glance. Hover (pointer) / tap (touch) anywhere
	// highlights the nearest point and shows its date + count.
	import { fmtShort, type SeriesPoint } from './cells.js';
	import { baseColor, fillColor } from './palette.js';
	import { createTip } from './tip.svelte.js';
	import ChartTip from './chart-tip.svelte';

	let {
		series,
		colorKey,
		unit = ''
	}: {
		series: SeriesPoint[];
		colorKey?: string;
		unit?: string;
	} = $props();

	let wrap = $state<HTMLElement | null>(null);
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
		return { line, area, pts, last: pts[n - 1] };
	});

	const tip = createTip();
	let hoverI = $state<number | null>(null);
	const label = (p: SeriesPoint) => `${p.value}${unit ? ` ${unit}` : ''}`;

	function nearest(e: PointerEvent): number | null {
		if (!geom || !wrap) return null;
		const px = e.clientX - wrap.getBoundingClientRect().left;
		let bi = 0;
		let bd = Infinity;
		geom.pts.forEach((p, i) => {
			const d = Math.abs(p.x - px);
			if (d < bd) {
				bd = d;
				bi = i;
			}
		});
		return bi;
	}
	function onEnter(e: PointerEvent) {
		const i = nearest(e);
		if (i == null) return;
		hoverI = i;
		tip.enter(e, wrap, label(series[i]), fmtShort(series[i].key));
	}
	function onMove(e: PointerEvent) {
		const i = nearest(e);
		if (i == null) return;
		hoverI = i;
		tip.move(e, wrap, label(series[i]), fmtShort(series[i].key));
	}
	function onDown(e: PointerEvent) {
		const i = nearest(e);
		if (i == null) return;
		hoverI = i;
		tip.tap(e, wrap, label(series[i]), fmtShort(series[i].key));
	}
	function onLeave(e: PointerEvent) {
		tip.leave(e);
		if (e.pointerType !== 'touch') hoverI = null;
	}
</script>

<div
	bind:this={wrap}
	bind:clientWidth={w}
	bind:clientHeight={h}
	class="relative h-full w-full"
	role="img"
	aria-label="Trend"
	onpointerenter={onEnter}
	onpointermove={onMove}
	onpointerdown={onDown}
	onpointerleave={onLeave}
>
	{#if geom}
		<svg width={w} height={h} viewBox="0 0 {w} {h}" class="block">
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
			{#if hoverI != null && geom.pts[hoverI]}
				<circle
					cx={geom.pts[hoverI].x}
					cy={geom.pts[hoverI].y}
					r="3.5"
					fill={baseColor(colorKey)}
					stroke="var(--background)"
					stroke-width="1.5"
				/>
			{/if}
		</svg>
	{/if}
	{#if tip.data}
		<ChartTip
			x={tip.data.x}
			y={tip.data.y}
			{w}
			value={tip.data.value}
			date={tip.data.date}
			{colorKey}
		/>
	{/if}
</div>
