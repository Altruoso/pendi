<script lang="ts">
	// Pendulum kit — work. A closed notebook with a ribbon bookmark.
	//
	// Treatment matches the shipping mark (assets/raw/*.svg, pendi-mark.svelte): every
	// mass is drawn twice — Marigold behind, Sunlit Yellow offset in front — under a
	// heavy espresso outline. The mark's 12.5px stroke on a 1024 canvas scales to 3
	// here.

	import type { SpotProps } from '../kit.js';

	let { size = 64, class: className = '' }: SpotProps = $props();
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
		<!-- Cover: offset double-outline mass -->
		<rect
			x="18"
			y="25.5"
			width="57"
			height="52"
			rx="7"
			style="fill:#f7aa10;stroke:#3c372f;stroke-width:3px;"
		/>
		<rect
			x="22"
			y="22"
			width="57"
			height="52"
			rx="7"
			style="fill:#f5cb25;stroke:#3c372f;stroke-width:3px;"
		/>

		<!-- Spine -->
		<path d="M34,23.5L34,72.5" style="stroke:#3c372f;stroke-width:3px;" />

		<!-- Ruled lines -->
		<path d="M43,37L69,37" style="stroke:#3c372f;stroke-width:3px;" />
		<path d="M43,48L69,48" style="stroke:#3c372f;stroke-width:3px;" />
		<path d="M43,59L60,59" style="stroke:#3c372f;stroke-width:3px;" />

		<!-- Ribbon bookmark -->
		<path
			d="M60,74L60,88L66.5,83L73,88L73,71"
			style="fill:#b9363a;stroke:#3c372f;stroke-width:3px;"
		/>
	</g>
</svg>
