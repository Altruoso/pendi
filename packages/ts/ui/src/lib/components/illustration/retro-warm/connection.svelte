<script lang="ts">
	import type { SpotProps } from '../kit.js';

	let { size = 64, class: className = '' }: SpotProps = $props();
</script>

<!-- People — two rounded forms overlapping, the shared middle lit warm. -->
<svg
	viewBox="0 0 100 100"
	width={size}
	height={size}
	class={className}
	role="img"
	aria-hidden="true"
>
	<!-- echo -->
	<path
		d="M 20 82 A 33 33 0 0 1 20 26"
		fill="none"
		stroke="#DC7476"
		stroke-width="7"
		stroke-linecap="round"
	/>
	<path
		d="M 80 26 A 33 33 0 0 1 80 82"
		fill="none"
		stroke="#DC7476"
		stroke-width="7"
		stroke-linecap="round"
	/>
	<!-- the pair -->
	<circle cx="38" cy="54" r="24" fill="#EF953F" />
	<circle cx="62" cy="54" r="24" fill="#3486AF" />
	<!-- the overlap -->
	<path d="M 50 33.2 A 24 24 0 0 1 50 74.8 A 24 24 0 0 1 50 33.2 Z" fill="#F8E5D3" />
	<!-- ground -->
	<rect x="12" y="86" width="76" height="9" rx="4.5" fill="#8B8C4F" />
</svg>
