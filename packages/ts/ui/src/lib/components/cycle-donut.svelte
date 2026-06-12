<script lang="ts">
	import { cn } from '$lib/utils.js';

	/**
	 * One cycle as a donut — where the 24 hours go (sleep, obligations,
	 * you-time, upkeep). Pure SVG stroke arcs; colors arrive as --kind-*
	 * tokens so the wheel speaks the same language as the timeline.
	 */
	let {
		segments,
		ideal,
		lenses,
		centerTitle = '',
		centerSub = '',
		ariaLabel,
		class: className
	}: {
		/** Minutes per slice, drawn clockwise from the top. Zeros are skipped. */
		segments: { label: string; minutes: number; color: string }[];
		/** Optional reference distribution (the targets' shape) — rendered as a
		 *  dashed ring just inside the real one, same colors. */
		ideal?: { label: string; minutes: number; color: string }[];
		/** Cross-cutting lenses (leisure, mind, movement…): minutes that live
		 *  INSIDE the slices rather than beside them, drawn END-TO-END on one
		 *  thin circle inside the ideal ring — each sweep is that lens's share
		 *  of the same 24h. */
		lenses?: { label: string; minutes: number; color: string }[];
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

	// The ideal ring: explicit arc paths (the stroke-dasharray trick is taken
	// by the slice geometry, so dashing needs real <path> arcs), drawn just
	// inside the lived ring. Angles start at the top, clockwise.
	const R_IDEAL = R - THICKNESS / 2 - 4.5;
	const polar = (angle: number, r: number) => ({
		x: SIZE / 2 + r * Math.cos(angle),
		y: SIZE / 2 + r * Math.sin(angle)
	});
	const arcPath = (a0: number, a1: number, r: number): string => {
		const s = polar(a0, r);
		const e = polar(a1, r);
		const large = a1 - a0 > Math.PI ? 1 : 0;
		return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
	};
	// Lens arcs: same 24h denominator as the slices, drawn end-to-end around
	// ONE thin circle — each sweep is the honest share of the day carrying
	// that character. Zero-minute lenses simply don't draw; the rare day
	// whose characters sum past 24h clamps at a full turn.
	const R_LENS = R_IDEAL - 5;
	// Round caps extend stroke-width/2 beyond each arc end — the pad must
	// clear both caps AND leave visible air (~3px at this radius).
	const LENS_PAD = 0.16; // radians between adjacent lens arcs
	const lensArcs = $derived.by(() => {
		const total = segments.reduce((n, s) => n + s.minutes, 0) || 1;
		const visible = (lenses ?? []).filter((l) => l.minutes > 0);
		let angle = -Math.PI / 2;
		const limit = -Math.PI / 2 + 2 * Math.PI * 0.9999;
		return visible.map((l) => {
			const span = Math.min(1, l.minutes / total) * 2 * Math.PI;
			const a0 = Math.min(angle + (visible.length > 1 ? LENS_PAD / 2 : 0), limit);
			const a1 = Math.min(angle + span - (visible.length > 1 ? LENS_PAD / 2 : 0), limit);
			angle += span;
			return { ...l, d: arcPath(a0, Math.max(a0 + 0.01, a1), R_LENS) };
		});
	});

	const PAD = 0.06; // radians of breathing room between ideal slices
	const idealArcs = $derived.by(() => {
		const visible = (ideal ?? []).filter((s) => s.minutes > 0);
		if (!visible.length) return [];
		const total = visible.reduce((n, s) => n + s.minutes, 0) || 1;
		let angle = -Math.PI / 2;
		return visible.map((s) => {
			const span = (s.minutes / total) * 2 * Math.PI;
			const a0 = angle + (visible.length > 1 ? PAD / 2 : 0);
			const a1 = angle + span - (visible.length > 1 ? PAD / 2 : 0);
			angle += span;
			return { ...s, d: arcPath(a0, Math.max(a0 + 0.01, a1), R_IDEAL) };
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
	{#each lensArcs as arc (arc.label)}
		<!-- Lens shares — minutes living inside the slices, not beside them. -->
		<path
			d={arc.d}
			fill="none"
			stroke={arc.color}
			stroke-width="2.5"
			stroke-linecap="round"
			opacity="0.85"
		>
			<title>{arc.label}</title>
		</path>
	{/each}
	{#each idealArcs as arc (arc.label)}
		<!-- The shape the targets describe — a quiet dashed reference. -->
		<path
			d={arc.d}
			fill="none"
			stroke={arc.color}
			stroke-width="2"
			stroke-dasharray="2.5 3"
			stroke-linecap="round"
			opacity="0.55"
		>
			<title>{arc.label} — ideal</title>
		</path>
	{/each}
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
