<script lang="ts">
	// Pendulum kit — personal. A seedling in a pot.
	//
	// Pot and rim are one path so the offset double-outline copy stays a single
	// translate; the leaves take olive from the icon's stripe set so the spot doesn't
	// read as one undifferentiated amber lump.

	import type { SpotProps } from '../kit.js';

	let { size = 64, class: className = '' }: SpotProps = $props();

	const POT =
		'M30,55L70,55L70,62L67,80C66.7,82.5 64.8,84 62.5,84L37.5,84C35.2,84 33.3,82.5 33,80L30,62Z';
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
		<!-- Stem -->
		<path d="M50,58C50,44 50,34 50,25" style="stroke:#3c372f;stroke-width:3px;" />

		<!-- Leaves -->
		<path
			d="M50,46C42,46 36,42 35,34C43,32 49,37 50,46Z"
			style="fill:#818345;stroke:#3c372f;stroke-width:3px;"
		/>
		<path
			d="M50,39C58,39 64,35 65,27C57,25 51,30 50,39Z"
			style="fill:#818345;stroke:#3c372f;stroke-width:3px;"
		/>

		<!-- Pot: offset double-outline mass -->
		<path
			d={POT}
			transform="translate(-4, 3.5)"
			style="fill:#f7aa10;stroke:#3c372f;stroke-width:3px;"
		/>
		<path d={POT} style="fill:#f5cb25;stroke:#3c372f;stroke-width:3px;" />

		<!-- Rim line -->
		<path d="M30,62L70,62" style="stroke:#3c372f;stroke-width:3px;" />
	</g>
</svg>
