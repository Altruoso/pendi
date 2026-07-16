<script lang="ts">
	// The tooltip bubble for the tracker charts. Positioned at (x, y) within a
	// `relative` chart wrapper; it measures itself to clamp horizontally inside
	// [2, w-2] and flips above/below the point so it never spills past the edges.
	import { baseColor } from './palette.js';

	let {
		x,
		y,
		w,
		value,
		date,
		colorKey
	}: {
		x: number;
		y: number;
		w: number;
		value: string;
		date: string;
		colorKey?: string;
	} = $props();

	let tw = $state(0);
	let th = $state(0);
	const left = $derived(Math.max(2, Math.min(Math.max(2, (w || 0) - tw - 2), x - tw / 2)));
	const above = $derived(y > th + 10);
	const top = $derived(above ? y - th - 8 : y + 14);
</script>

<div
	bind:clientWidth={tw}
	bind:clientHeight={th}
	class="pointer-events-none absolute z-20 rounded-md border bg-popover px-2 py-1 text-center text-popover-foreground shadow-md"
	style="left: {left}px; top: {top}px;"
>
	<div
		class="whitespace-nowrap text-[11px] font-semibold leading-tight"
		style="color: {baseColor(colorKey)}"
	>
		{value}
	</div>
	<div class="whitespace-nowrap text-[10px] leading-tight text-muted-foreground">{date}</div>
</div>
