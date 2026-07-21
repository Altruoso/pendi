<script lang="ts">
	import type { SpotProps } from '../kit.js';

	let { size = 64, class: className = '' }: SpotProps = $props();
</script>

<!-- Rest — a fat crescent moon, banded from the outside in, with night dots. -->
<svg
	viewBox="0 0 100 100"
	width={size}
	height={size}
	class={className}
	role="img"
	aria-hidden="true"
>
	<defs>
		<mask id="pendi-rw-rest-moon" maskUnits="userSpaceOnUse">
			<rect x="0" y="0" width="100" height="100" fill="#ffffff" />
			<circle cx="72" cy="34" r="32" fill="#000000" />
		</mask>
	</defs>
	<!-- night dots -->
	<circle cx="86" cy="18" r="5" fill="#DC7476" />
	<circle cx="66" cy="8" r="3.5" fill="#8B8C4F" />
	<!-- the crescent -->
	<g mask="url(#pendi-rw-rest-moon)">
		<circle cx="52" cy="50" r="36" fill="#EF953F" />
		<circle cx="52" cy="50" r="27" fill="#F8E5D3" />
		<circle cx="52" cy="50" r="21" fill="#3486AF" />
	</g>
</svg>
