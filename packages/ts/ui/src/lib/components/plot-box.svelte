<script lang="ts">
	/**
	 * The sized box a LayerCake chart lives in. Renders its children only once it
	 * measures a positive width AND height.
	 *
	 * LayerCake derives the plot from the container minus its padding, so a chart
	 * mounted with no box gets a NEGATIVE plot: `0 - 4 - 16 = -20` on the cycle
	 * charts, a fractional `-0.08` bandwidth on the sparkline. It warns about the
	 * container, and every mark inherits geometry the browser then rejects — a
	 * `<rect>` cannot take a negative width, height or rx.
	 *
	 * Which happens constantly, because "has a height class" is not the same as
	 * "has a height": `Tabs.Content` renders inactive panels hidden rather than
	 * unmounted, and a collapsed section keeps its contents in the DOM. Charts sit
	 * inside both.
	 *
	 * The guard belongs HERE rather than on each mark. The `Math.max` floors in the
	 * charts are minimum VISIBLE sizes — a design choice about how a near-zero value
	 * should still read — not defences against a broken box, and adding defensive
	 * clamps beside them means the next mark someone writes gets it wrong again.
	 *
	 * `bind:client*` is a ResizeObserver, so becoming visible mounts the chart with
	 * no work from the caller.
	 */
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	let {
		children,
		boxWidth = $bindable(0),
		boxHeight = $bindable(0),
		...rest
	}: HTMLAttributes<HTMLDivElement> & {
		children: Snippet;
		/** Bindable for a chart that sizes its own chrome from the box it got. */
		boxWidth?: number;
		boxHeight?: number;
	} = $props();
</script>

<div bind:clientWidth={boxWidth} bind:clientHeight={boxHeight} {...rest}>
	{#if boxWidth > 0 && boxHeight > 0}
		{@render children()}
	{/if}
</div>
