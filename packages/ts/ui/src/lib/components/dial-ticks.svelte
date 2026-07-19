<svelte:options namespace="svg" />

<script lang="ts">
	// The 24h tick ring + 6-hour numerals every clock-face dial wears, rendered
	// inside the parent's <svg>. Shared so the dials stay visually identical.
	import { dialPolar } from './dial-core.js';

	let { size, R }: { size: number; R: number } = $props();

	const ticks = Array.from({ length: 24 }, (_, h) => h);
</script>

{#each ticks as h (h)}
	{@const outer = R + 14}
	{@const inner = h % 6 === 0 ? R + 6 : R + 10}
	{@const [x1, y1] = dialPolar(size, outer, h * 60)}
	{@const [x2, y2] = dialPolar(size, inner, h * 60)}
	<line
		{x1}
		{y1}
		{x2}
		{y2}
		class={h % 6 === 0 ? 'stroke-muted-foreground' : 'stroke-border'}
		stroke-width={h % 6 === 0 ? 1.5 : 1}
	/>
	{#if h % 6 === 0}
		{@const [lx, ly] = dialPolar(size, R - 22, h * 60)}
		<!-- The numerals sit well inside the ring, clear of the 12-13px arcs AND
		     the r=11 drag handles that both ride radius R — nothing on the ring
		     can cover them. The card-colored halo (painted under the glyph via
		     paint-order) keeps them legible over anything decorative inside. -->
		<text
			x={lx}
			y={ly}
			text-anchor="middle"
			dominant-baseline="central"
			paint-order="stroke"
			stroke-linejoin="round"
			stroke-width="3"
			class="fill-muted-foreground stroke-card text-[9px]"
		>
			{h === 0 ? '0' : h}
		</text>
	{/if}
{/each}
