<script lang="ts">
	// Pendulum kit — meal. A steaming mug.
	//
	// Handle is drawn first so the double-outline body sits on top of it and the joint
	// reads as one inked object rather than two overlapping ones.

	import type { SpotProps } from '../kit.js';

	let { size = 64, class: className = '' }: SpotProps = $props();

	const MUG = 'M27,42L67,42L63,74C62.6,77 60,79 57,79L37,79C34,79 31.4,77 31,74Z';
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
		<!-- Steam -->
		<path d="M40,33c-4,-4 4,-8 0,-13" style="stroke:#3c372f;stroke-width:3px;" />
		<path d="M53,33c-4,-4 4,-8 0,-13" style="stroke:#3c372f;stroke-width:3px;" />

		<!-- Handle -->
		<path d="M66,47c15,-1 17,19 0,20" style="fill:#f7aa10;stroke:#3c372f;stroke-width:3px;" />

		<!-- Body: offset double-outline mass -->
		<path
			d={MUG}
			transform="translate(-4, 3.5)"
			style="fill:#f7aa10;stroke:#3c372f;stroke-width:3px;"
		/>
		<path d={MUG} style="fill:#f5cb25;stroke:#3c372f;stroke-width:3px;" />

		<!-- Rim band -->
		<path d="M28.5,51L65.5,51" style="stroke:#3c372f;stroke-width:3px;" />
	</g>
</svg>
