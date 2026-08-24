<script lang="ts" module>
	import PlotBox from './plot-box.svelte';
	export type SparklinePoint = { value: number; label?: string };
</script>

<script lang="ts">
	import { LayerCake, Svg } from 'layercake';
	import { scaleLinear } from 'd3-scale';
	import { cn } from '$lib/utils.js';

	/**
	 * A generic "array of numbers -> tiny trend": line, area, or bars, with an
	 * optional soft goal line and a comfort band. One primitive so the design system
	 * owns the axis/scale/path plumbing once instead of every small chart re-deriving
	 * it. Nothing renders as a red/fail state (the band and goal are gentle guides).
	 * Fills its parent width; the caller sets height via the `height` prop.
	 */
	let {
		data,
		variant = 'line',
		height = 40,
		color = 'var(--primary-mark)',
		goal,
		band,
		markLast = false,
		ariaLabel,
		class: className
	}: {
		data: number[] | SparklinePoint[];
		variant?: 'line' | 'area' | 'bars';
		height?: number;
		color?: string;
		goal?: number;
		band?: { min: number; max?: number };
		markLast?: boolean;
		ariaLabel: string;
		class?: string;
	} = $props();

	const values = $derived(
		data.map((d) => (typeof d === 'number' ? d : d.value)).filter((v) => Number.isFinite(v))
	);
	const points = $derived(values.map((y, x) => ({ x, y })));

	const bounds = $derived.by(() => {
		const candidates = [...values];
		if (goal != null) candidates.push(goal);
		if (band) {
			candidates.push(band.min);
			if (band.max != null) candidates.push(band.max);
		}
		const lo = candidates.length ? Math.min(...candidates) : 0;
		const hi = candidates.length ? Math.max(...candidates) : 1;
		// A little headroom so the top bar/point never kisses the edge.
		const pad = (hi - lo || 1) * 0.12;
		return { lo: variant === 'bars' ? Math.min(lo, 0) : lo - pad, hi: hi + pad };
	});
</script>

<PlotBox
	class={cn('w-full', className)}
	style="height: {height}px"
	role="img"
	aria-label={ariaLabel}
>
	{#if points.length > 0}
		<LayerCake
			data={points}
			x="x"
			y="y"
			xScale={scaleLinear()}
			xDomain={[0, Math.max(1, points.length - 1)]}
			yScale={scaleLinear()}
			yDomain={[bounds.lo, bounds.hi]}
			padding={{ top: 3, right: 2, bottom: 3, left: 2 }}
			let:xScale
			let:yScale
			let:width
		>
			<Svg>
				<!-- Comfort band: a soft shaded zone, never a threshold to fail. -->
				{#if band}
					{@const top = yScale(band.max ?? bounds.hi)}
					{@const bottom = yScale(band.min)}
					<rect
						x="0"
						y={top}
						{width}
						height={Math.max(0, bottom - top)}
						fill={color}
						opacity="0.1"
					/>
				{/if}

				{#if goal != null}
					<line
						x1="0"
						x2={width}
						y1={yScale(goal)}
						y2={yScale(goal)}
						stroke={color}
						stroke-width="1"
						stroke-dasharray="3 3"
						opacity="0.35"
					/>
				{/if}

				{#if variant === 'bars'}
					{@const bw = (width / points.length) * 0.62}
					{@const base = yScale(Math.max(0, bounds.lo))}
					{#each points as p (p.x)}
						{@const cx = xScale(p.x)}
						{@const y = yScale(p.y)}
						<rect
							x={cx - bw / 2}
							y={Math.min(y, base)}
							width={bw}
							height={Math.max(1, Math.abs(base - y))}
							rx={Math.min(2, bw / 2)}
							fill={color}
							opacity={markLast && p.x === points.length - 1 ? 1 : 0.7}
						/>
					{/each}
				{:else if points.length > 1}
					{@const pts = points.map((p) => [xScale(p.x), yScale(p.y)] as const)}
					{@const last = pts[pts.length - 1]}
					{@const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ')}
					{#if variant === 'area'}
						{@const base = yScale(bounds.lo)}
						<path
							d={`M${pts[0][0]},${base} ${pts.map((p) => `L${p[0]},${p[1]}`).join(' ')} L${last[0]},${base} Z`}
							fill={color}
							opacity="0.16"
						/>
					{/if}
					<path
						d={line}
						fill="none"
						stroke={color}
						stroke-width="1.75"
						stroke-linejoin="round"
						stroke-linecap="round"
						opacity="0.9"
					/>
					{#if markLast}
						<circle cx={last[0]} cy={last[1]} r="2.6" fill={color} />
					{/if}
				{:else}
					<!-- A single reading: a lone dot so the box is never blank. -->
					<circle cx={xScale(0)} cy={yScale(points[0].y)} r="2.6" fill={color} />
				{/if}
			</Svg>
		</LayerCake>
	{/if}
</PlotBox>
