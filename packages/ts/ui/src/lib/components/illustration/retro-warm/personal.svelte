<script lang="ts">
	import type { SpotProps } from '../kit.js';

	let { size = 64, class: className = '' }: SpotProps = $props();
</script>

<!-- You — a seedling in a banded pot, tended and growing. -->
<svg
	viewBox="0 0 100 100"
	width={size}
	height={size}
	class={className}
	role="img"
	aria-hidden="true"
>
	<!-- stem -->
	<rect x="46.5" y="24" width="7" height="38" rx="3.5" fill="#8B8C4F" />
	<!-- leaves -->
	<path d="M 48 46 C 33 46 24 37 24 25 C 38 25 47 33 48 46 Z" fill="#DC7476" />
	<path d="M 52 38 C 67 38 76 29 76 17 C 62 17 53 25 52 38 Z" fill="#3486AF" />
	<!-- pot, as nested rounded bands -->
	<rect x="26" y="54" width="48" height="11" rx="5.5" fill="#3486AF" />
	<rect x="31" y="68" width="38" height="26" rx="10" fill="#3486AF" />
	<rect x="36" y="72" width="28" height="18" rx="7" fill="#F8E5D3" />
	<rect x="41" y="76" width="18" height="11" rx="5" fill="#EF953F" />
</svg>
