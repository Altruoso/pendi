<script lang="ts">
	import { LayerCake, Svg } from 'layercake';
	import type { SeriesPoint } from '$lib/types';

	let {
		data,
		label = '',
		height = 110
	}: {
		data: SeriesPoint[];
		label?: string;
		height?: number;
	} = $props();

	const pts = $derived(data.map((d, i) => ({ i, n: d.n })));
	const yMax = $derived(Math.max(1, ...data.map((d) => d.n)));
	const total = $derived(data.reduce((a, d) => a + d.n, 0));
</script>

<div>
	{#if label}
		<div class="mb-1 flex items-baseline justify-between">
			<p class="text-xs font-medium text-muted-foreground">{label}</p>
			<p class="text-sm font-semibold tabular-nums">{total.toLocaleString()}</p>
		</div>
	{/if}
	<div class="w-full text-primary" style="height: {height}px">
		{#if pts.length > 1}
			<LayerCake
				data={pts}
				x="i"
				y="n"
				xDomain={[0, pts.length - 1]}
				yDomain={[0, yMax]}
				padding={{ top: 4, right: 1, bottom: 1, left: 1 }}
				let:xScale
				let:yScale
				let:height={h}
			>
				<Svg>
					{@const sc = pts.map((p) => ({ x: xScale(p.i), y: yScale(p.n) }))}
					{@const line = sc.map((s, idx) => `${idx === 0 ? 'M' : 'L'}${s.x},${s.y}`).join(' ')}
					{@const area = `${line} L${sc[sc.length - 1].x},${h} L${sc[0].x},${h} Z`}
					<path d={area} fill="currentColor" opacity="0.12" />
					<path
						d={line}
						fill="none"
						stroke="currentColor"
						stroke-width="1.5"
						stroke-linejoin="round"
						vector-effect="non-scaling-stroke"
					/>
				</Svg>
			</LayerCake>
		{:else}
			<div class="flex h-full items-center justify-center text-xs text-muted-foreground">
				Not enough data yet
			</div>
		{/if}
	</div>
</div>
