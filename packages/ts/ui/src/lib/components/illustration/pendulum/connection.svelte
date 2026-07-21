<script lang="ts">
	// Pendulum kit — connection. Two rounded presences side by side, overlapping.
	//
	// Not discs: equal circles read as stacked coins, and gamified coin imagery is a
	// named anti-reference in docs/brand/Pendi_Logo_Design_Brief.md. These are domed
	// upright forms instead — one taller and broader, one shorter and rounder, sat at
	// different heights — so the pair reads as two figures standing together.
	//
	// Each form carries its own offset double-outline pair, drawn back-to-front so the
	// smaller one laps over the larger and the overlap reads as depth, not a merge.

	import type { SpotProps } from '../kit.js';

	let { size = 64, class: className = '' }: SpotProps = $props();

	const TALL =
		'M20,70C19,50 25,30 38,30C51,30 57,50 56,70C56,74 54,76 50,76L26,76C22,76 20,74 20,70Z';
	const SHORT =
		'M50,72C49,58 55,45 66,45C77,45 83,58 82,72C82,76 80,78 76,78L56,78C52,78 50,76 50,72Z';
</script>

<svg
	viewBox="0 0 100 100"
	width={size}
	height={size}
	class={className}
	fill="none"
	role="img"
	aria-hidden="true"
>
	<g style="stroke-linecap:round;stroke-linejoin:round;stroke-miterlimit:1.5;">
		<!-- Taller presence -->
		<path
			d={TALL}
			transform="translate(-4, 3.5)"
			style="fill:#f7aa10;stroke:#3c372f;stroke-width:3px;"
		/>
		<path d={TALL} style="fill:#f5cb25;stroke:#3c372f;stroke-width:3px;" />

		<!-- Shorter presence, lapping over -->
		<path
			d={SHORT}
			transform="translate(-4, 3.5)"
			style="fill:#f7aa10;stroke:#3c372f;stroke-width:3px;"
		/>
		<path d={SHORT} style="fill:#f5cb25;stroke:#3c372f;stroke-width:3px;" />
	</g>
</svg>
