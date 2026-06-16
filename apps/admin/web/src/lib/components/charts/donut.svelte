<script lang="ts">
	import type { Slice } from '$lib/types';

	let { data, label = '' }: { data: Slice[]; label?: string } = $props();

	const PALETTE = [
		'var(--kind-work)',
		'var(--kind-connection)',
		'var(--kind-movement)',
		'var(--kind-meal)',
		'var(--kind-rest)',
		'var(--kind-personal)',
		'var(--leisure)',
		'var(--mind)'
	];

	const R = 38;
	const CX = 50;
	const CY = 50;
	const SW = 14;

	const total = $derived(data.reduce((a, d) => a + d.value, 0));

	function polar(deg: number): [number, number] {
		const a = ((deg - 90) * Math.PI) / 180;
		return [CX + R * Math.cos(a), CY + R * Math.sin(a)];
	}
	function arcPath(startDeg: number, endDeg: number): string {
		const [sx, sy] = polar(startDeg);
		const [ex, ey] = polar(endDeg);
		const large = endDeg - startDeg > 180 ? 1 : 0;
		return `M ${sx} ${sy} A ${R} ${R} 0 ${large} 1 ${ex} ${ey}`;
	}

	const segs = $derived.by(() => {
		let acc = 0;
		return data.map((d, i) => {
			const frac = total ? d.value / total : 0;
			const start = acc * 360;
			acc += frac;
			return {
				...d,
				start,
				end: acc * 360,
				color: PALETTE[i % PALETTE.length],
				pct: Math.round(frac * 100)
			};
		});
	});
</script>

<div class="flex items-center gap-4">
	<div class="relative size-28 shrink-0">
		<svg viewBox="0 0 100 100" class="size-full">
			<circle cx={CX} cy={CY} r={R} fill="none" stroke="var(--muted)" stroke-width={SW} />
			{#each segs as s (s.label)}
				{#if s.end > s.start}
					<path
						d={arcPath(s.start, Math.min(s.end, 359.999))}
						fill="none"
						stroke={s.color}
						stroke-width={SW}
					/>
				{/if}
			{/each}
		</svg>
		<div class="absolute inset-0 flex flex-col items-center justify-center">
			<span class="text-lg font-semibold tabular-nums">{total.toLocaleString()}</span>
			{#if label}<span class="text-[10px] text-muted-foreground">{label}</span>{/if}
		</div>
	</div>
	<ul class="min-w-0 flex-1 space-y-1 text-sm">
		{#each segs as s (s.label)}
			<li class="flex items-center justify-between gap-2">
				<span class="flex min-w-0 items-center gap-2">
					<span class="size-2.5 shrink-0 rounded-full" style="background: {s.color}"></span>
					<span class="truncate">{s.label}</span>
				</span>
				<span class="shrink-0 text-muted-foreground tabular-nums">
					{s.value.toLocaleString()} · {s.pct}%
				</span>
			</li>
		{/each}
		{#if segs.length === 0}<li class="text-xs text-muted-foreground">No data</li>{/if}
	</ul>
</div>
