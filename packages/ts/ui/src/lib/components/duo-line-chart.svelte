<script lang="ts" module>
	import PlotBox from './plot-box.svelte';
	export type DuoSeries = {
		/** Legend label ("You", "Sam"). */
		label: string;
		/** Any CSS colour. */
		color: string;
		/** Per-day counts keyed by ISO day; days missing from the map read as 0. */
		counts: Record<string, number>;
	};
</script>

<script lang="ts">
	import { LayerCake, Svg } from 'layercake';
	import { scaleLinear } from 'd3-scale';
	import { cn } from '$lib/utils.js';

	/**
	 * Two per-day count series layered on ONE scale (layercake): the primary
	 * reads as area + line, the overlay as a dashed line drawn over it — "yours
	 * vs theirs" in a single compact chart instead of two stacked minis. Purely
	 * presentational: date-keyed counts in, paths out; no Pendi entities baked
	 * in. Both series share the x window and the y max, so relative volume is
	 * honest at a glance; the legend carries each side's total.
	 */
	let {
		primary,
		overlay,
		end,
		windowDays = 30,
		unit,
		class: className
	}: {
		primary: DuoSeries;
		/** The layered second series (dashed, no area). */
		overlay?: DuoSeries;
		/** ISO day the window ends on (usually local today). */
		end: string;
		windowDays?: number;
		/** Unit for the accessible label ("messages"). */
		unit?: string;
		class?: string;
	} = $props();

	const MS = 86400000;
	const dayAt = (offset: number): string =>
		new Date(Date.parse(`${end}T00:00:00Z`) + offset * MS).toISOString().slice(0, 10);
	// Continuous offsets over [-(windowDays-1), 0] so both series share one x
	// domain and a missing day is an honest 0, not a gap the line skips.
	const offsets = $derived(Array.from({ length: windowDays }, (_, i) => i - (windowDays - 1)));
	const pointsOf = (s: DuoSeries) => offsets.map((o) => ({ x: o, y: s.counts[dayAt(o)] ?? 0 }));
	const a = $derived(pointsOf(primary));
	const b = $derived(overlay ? pointsOf(overlay) : null);
	const yMax = $derived(Math.max(1, ...a.map((p) => p.y), ...(b ?? []).map((p) => p.y)));
	const totalOf = (pts: { y: number }[]) => pts.reduce((n, p) => n + p.y, 0);

	const linePath = (pts: [number, number][]) =>
		pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ');
</script>

<div class={cn('space-y-1.5', className)}>
	<PlotBox class="h-16 w-full">
		<LayerCake
			data={a}
			x="x"
			y="y"
			xScale={scaleLinear()}
			xDomain={[-(windowDays - 1), 0]}
			yScale={scaleLinear()}
			yDomain={[0, yMax * 1.1]}
			padding={{ top: 4, right: 3, bottom: 2, left: 3 }}
			let:xScale
			let:yScale
		>
			<Svg
				label={`${primary.label}${overlay ? ` and ${overlay.label}` : ''} per day${unit ? ` (${unit})` : ''}, last ${windowDays} days`}
			>
				{#if a.length}
					{@const pa = a.map((p) => [xScale(p.x), yScale(p.y)] as [number, number])}
					{@const base = yScale(0)}
					{@const lastA = pa[pa.length - 1]}
					<path
						d={`M${pa[0][0]},${base} ${pa.map((p) => `L${p[0]},${p[1]}`).join(' ')} L${lastA[0]},${base} Z`}
						fill={primary.color}
						opacity="0.14"
					/>
					<path
						d={linePath(pa)}
						fill="none"
						stroke={primary.color}
						stroke-width="1.5"
						stroke-linecap="round"
						stroke-linejoin="round"
					/>
					{#if overlay && b}
						{@const pb = b.map((p) => [xScale(p.x), yScale(p.y)] as [number, number])}
						{@const lastB = pb[pb.length - 1]}
						<path
							d={linePath(pb)}
							fill="none"
							stroke={overlay.color}
							stroke-width="1.5"
							stroke-dasharray="3 3"
							stroke-linecap="round"
							stroke-linejoin="round"
						/>
						<circle cx={lastB[0]} cy={lastB[1]} r="2.2" fill={overlay.color} />
					{/if}
					<circle cx={lastA[0]} cy={lastA[1]} r="2.2" fill={primary.color} />
				{/if}
			</Svg>
		</LayerCake>
	</PlotBox>
	<div class="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
		<span class="inline-flex items-center gap-1.5">
			<span class="size-2 shrink-0 rounded-full" style="background:{primary.color}"></span>
			{primary.label} · {totalOf(a)}
		</span>
		{#if overlay && b}
			<span class="inline-flex items-center gap-1.5">
				<span
					class="size-2 shrink-0 rounded-full border border-current"
					style="color:{overlay.color};background:transparent"
				></span>
				{overlay.label} · {totalOf(b)}
			</span>
		{/if}
	</div>
</div>
