<script lang="ts">
	import type { SpotProps } from '../kit.js';

	let { size = 64, class: className = '' }: SpotProps = $props();
</script>

<!-- Meals — a mug in profile with a handle, banded, steam rising. -->
<svg
	viewBox="0 0 100 100"
	width={size}
	height={size}
	class={className}
	role="img"
	aria-hidden="true"
>
	<!-- steam -->
	<path
		d="M 33 22 C 28 16 38 13 33 6"
		fill="none"
		stroke="#DC7476"
		stroke-width="5"
		stroke-linecap="round"
	/>
	<path
		d="M 55 22 C 50 16 60 13 55 6"
		fill="none"
		stroke="#8B8C4F"
		stroke-width="5"
		stroke-linecap="round"
	/>
	<!-- handle -->
	<path
		d="M 70 44 A 16 16 0 0 1 70 76"
		fill="none"
		stroke="#DC7476"
		stroke-width="11"
		stroke-linecap="round"
	/>
	<!-- body -->
	<rect x="18" y="36" width="54" height="52" rx="13" fill="#3486AF" />
	<!-- bands across the body -->
	<rect x="18" y="52" width="54" height="10" fill="#F8E5D3" />
	<rect x="18" y="66" width="54" height="7" fill="#EF953F" />
	<!-- rim -->
	<rect x="12" y="29" width="66" height="11" rx="5.5" fill="#DC7476" />
	<!-- table -->
	<rect x="8" y="90" width="84" height="8" rx="4" fill="#8B8C4F" />
</svg>
