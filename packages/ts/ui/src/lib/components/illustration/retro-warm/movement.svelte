<script lang="ts">
	import type { SpotProps } from '../kit.js';

	let { size = 64, class: className = '' }: SpotProps = $props();
</script>

<!-- Movement — a high-top shoe in profile, banded, trailing two speed marks. -->
<svg
	viewBox="0 0 100 100"
	width={size}
	height={size}
	class={className}
	role="img"
	aria-hidden="true"
>
	<!-- speed marks, trailing behind the heel -->
	<rect x="0" y="42" width="10" height="6" rx="3" fill="#DC7476" />
	<rect x="2" y="56" width="8" height="6" rx="3" fill="#DC7476" />
	<!-- collar -->
	<rect x="10" y="17" width="24" height="11" rx="5.5" fill="#DC7476" />
	<!-- upper -->
	<path
		d="M 88 71 C 88 60 78 54 62 51 C 48 48 40 42 36 30 C 34 24 30 21 24 21 C 16 21 12 26 12 34 L 12 71 Z"
		fill="#3486AF"
	/>
	<!-- stripe -->
	<path
		d="M 80 65 C 68 59 56 57 43 50"
		fill="none"
		stroke="#F8E5D3"
		stroke-width="9"
		stroke-linecap="round"
	/>
	<!-- midsole, then gum sole: amber carries the base on any surface -->
	<rect x="10" y="64" width="80" height="7" rx="3.5" fill="#F8E5D3" />
	<rect x="8" y="69" width="84" height="14" rx="7" fill="#EF953F" />
	<!-- ground -->
	<rect x="6" y="89" width="88" height="8" rx="4" fill="#8B8C4F" />
</svg>
