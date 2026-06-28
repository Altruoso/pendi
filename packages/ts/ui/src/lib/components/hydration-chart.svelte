<script lang="ts">
	import { LayerCake, Svg } from 'layercake';
	import { scaleLinear } from 'd3-scale';
	import { cn } from '$lib/utils.js';

	/**
	 * A day-by-day water-intake trend (area + line) against a daily goal. The
	 * x-axis is centred on *today*: the domain runs symmetrically a window of days
	 * each side, but data only fills up to today — so the line ends right at the
	 * horizontal middle, with the days ahead left open. Used small + label-less on
	 * the tree widget, and fuller (with a "Today" tick) in the editor / Reflect tab.
	 */
	let {
		data,
		today,
		goalMl,
		windowDays = 7,
		color = 'var(--kind-work)',
		compact = false,
		class: className
	}: {
		/** Logged intake, any order; only dates on/before today are plotted. */
		data: { date: string; ml: number }[];
		/** ISO today — anchors the centre of the x-axis. */
		today: string;
		/** Daily target (ml) — drawn as a soft dashed line. */
		goalMl: number;
		/** Days shown each side of today (today sits dead-centre). */
		windowDays?: number;
		/** Any CSS colour; defaults to the blue work/water token. */
		color?: string;
		/** Tile mode: thin, no axis text, fills its box. */
		compact?: boolean;
		class?: string;
	} = $props();

	const MS = 86400000;
	const offsetOf = (iso: string): number =>
		Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / MS);

	// A continuous series over [-windowDays, 0], missing days filled with 0, so the
	// area reads as a daily trend that ends on today (offset 0 → chart centre).
	const series = $derived.by(() => {
		// A throwaway lookup inside a pure computation, not reactive state.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const byOff = new Map<number, number>();
		for (const d of data) {
			const o = offsetOf(d.date);
			if (o <= 0 && o >= -windowDays) byOff.set(o, Math.max(0, d.ml));
		}
		const pts: { x: number; y: number }[] = [];
		for (let o = -windowDays; o <= 0; o++) pts.push({ x: o, y: byOff.get(o) ?? 0 });
		return pts;
	});

	const yMax = $derived(
		Math.max(goalMl * 1.25, ...series.map((p) => p.y), 1) // never a zero-height axis
	);
</script>

<!-- Fills its parent — the caller sets the height (a thin strip on the tile, a
     taller box in the editor / Reflect tab) so the chart never overflows onto
     neighbouring text. -->
<div class={cn('h-full w-full', className)}>
	<LayerCake
		data={series}
		x="x"
		y="y"
		xScale={scaleLinear()}
		xDomain={[-windowDays, windowDays]}
		yScale={scaleLinear()}
		yDomain={[0, yMax]}
		padding={compact
			? { top: 3, right: 0, bottom: 0, left: 0 }
			: { top: 8, right: 8, bottom: 16, left: 0 }}
		let:xScale
		let:yScale
		let:width
		let:height
	>
		<Svg label="Water intake per day against the daily goal">
			{#if series.length > 1}
				{@const pts = series.map((p) => [xScale(p.x), yScale(p.y)] as const)}
				{@const base = yScale(0)}
				{@const last = pts[pts.length - 1]}
				{@const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ')}
				{@const area = `M${pts[0][0]},${base} ${pts
					.map((p) => `L${p[0]},${p[1]}`)
					.join(' ')} L${last[0]},${base} Z`}

				<!-- Daily goal — a soft target, never a fail line. -->
				<line
					x1="0"
					x2={width}
					y1={yScale(goalMl)}
					y2={yScale(goalMl)}
					stroke={color}
					stroke-width="1"
					stroke-dasharray="3 3"
					opacity="0.35"
				/>
				<path d={area} fill={color} opacity="0.16" />
				<path
					d={line}
					fill="none"
					stroke={color}
					stroke-width={compact ? 1.5 : 2}
					stroke-linejoin="round"
					stroke-linecap="round"
					opacity="0.9"
				/>
				<!-- Today's point, sitting at the centre where the line ends. -->
				<circle cx={last[0]} cy={last[1]} r={compact ? 2 : 3.2} fill={color} />
				{#if !compact}
					<line
						x1={last[0]}
						x2={last[0]}
						y1={last[1]}
						y2={height}
						stroke={color}
						stroke-width="1"
						stroke-dasharray="2 2"
						opacity="0.3"
					/>
					<text
						x={last[0]}
						y={height + 12}
						text-anchor="middle"
						class="fill-foreground text-[9px] font-medium">Today</text
					>
				{/if}
			{/if}
		</Svg>
	</LayerCake>
</div>
