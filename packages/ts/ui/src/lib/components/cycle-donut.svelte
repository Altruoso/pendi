<script lang="ts">
	import { cn } from '$lib/utils.js';

	/**
	 * One cycle as a donut — where the 24 hours go (sleep, obligations,
	 * you-time, upkeep). Pure SVG stroke arcs; colors arrive as --kind-*
	 * tokens so the wheel speaks the same language as the timeline.
	 */
	let {
		segments,
		centerTitle = '',
		centerSub = '',
		ariaLabel,
		class: className
	}: {
		/** Minutes per slice, drawn clockwise from the top. Zeros are skipped. */
		segments: { label: string; minutes: number; color: string }[];
		centerTitle?: string;
		centerSub?: string;
		ariaLabel: string;
		class?: string;
	} = $props();

	const SIZE = 120;
	const THICKNESS = 14;
	const R = (SIZE - THICKNESS) / 2 - 2;
	const C = 2 * Math.PI * R;
	const GAP = 2.5; // breathing room between slices, in path-length units

	const arcs = $derived.by(() => {
		const visible = segments.filter((s) => s.minutes > 0);
		const total = visible.reduce((n, s) => n + s.minutes, 0) || 1;
		let offset = 0;
		return visible.map((s) => {
			const len = (s.minutes / total) * C;
			const arc = {
				...s,
				dash: Math.max(0.5, len - (visible.length > 1 ? GAP : 0)),
				offset
			};
			offset += len;
			return arc;
		});
	});
</script>

<svg viewBox="0 0 {SIZE} {SIZE}" role="img" aria-label={ariaLabel} class={cn('size-32', className)}>
	<!-- Quiet track, so an empty/partial day still reads as a whole circle. -->
	<circle
		cx={SIZE / 2}
		cy={SIZE / 2}
		r={R}
		fill="none"
		stroke="var(--muted)"
		stroke-width={THICKNESS}
		opacity="0.35"
	/>
	<g transform="rotate(-90 {SIZE / 2} {SIZE / 2})">
		{#each arcs as arc (arc.label)}
			<circle
				cx={SIZE / 2}
				cy={SIZE / 2}
				r={R}
				fill="none"
				stroke={arc.color}
				stroke-width={THICKNESS}
				stroke-dasharray="{arc.dash} {C}"
				stroke-dashoffset={-arc.offset}
				opacity="0.9"
			>
				<title>{arc.label}</title>
			</circle>
		{/each}
	</g>
	{#if centerTitle}
		<text
			x={SIZE / 2}
			y={centerSub ? SIZE / 2 - 1 : SIZE / 2 + 5}
			text-anchor="middle"
			class="fill-foreground font-display text-[15px] font-semibold"
		>
			{centerTitle}
		</text>
	{/if}
	{#if centerSub}
		<text
			x={SIZE / 2}
			y={SIZE / 2 + 14}
			text-anchor="middle"
			class="fill-muted-foreground text-[9px]"
		>
			{centerSub}
		</text>
	{/if}
</svg>
