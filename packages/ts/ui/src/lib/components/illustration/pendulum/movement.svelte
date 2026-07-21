<script lang="ts">
	// Pendulum kit — movement. A running shoe with two trailing motion swishes.
	//
	// The swishes are the mark's own motion lines (assets/raw/motion.svg) scaled from
	// the 1024 canvas to this one: open curves, no fill, espresso stroke.

	import type { SpotProps } from '../kit.js';

	let { size = 64, class: className = '' }: SpotProps = $props();

	const SHOE =
		'M22,72L22,58C22,52 27,50 33,50L45,50L55,42C59,39 63,40 64,45L66,55C67,60 73,62 79,64C82,65 83,68 83,72Z';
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
		<!-- Motion swishes, trailing behind the heel -->
		<path d="M5,45c13,3.4 16.5,-9 16.5,-9" style="stroke:#3c372f;stroke-width:3px;" />
		<path d="M5,32c13,3.4 16.5,-9 16.5,-9" style="stroke:#3c372f;stroke-width:3px;" />

		<!-- Shoe: offset double-outline mass -->
		<path
			d={SHOE}
			transform="translate(-4, 3.5)"
			style="fill:#f7aa10;stroke:#3c372f;stroke-width:3px;"
		/>
		<path d={SHOE} style="fill:#f5cb25;stroke:#3c372f;stroke-width:3px;" />

		<!-- Sole -->
		<path d="M22,66L83,68" style="stroke:#3c372f;stroke-width:3px;" />

		<!-- Laces -->
		<path d="M49,56L59,50" style="stroke:#3c372f;stroke-width:2.5px;" />
		<path d="M49,50L59,56" style="stroke:#3c372f;stroke-width:2.5px;" />
	</g>
</svg>
