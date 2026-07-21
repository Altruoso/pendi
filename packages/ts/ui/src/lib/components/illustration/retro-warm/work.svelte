<script lang="ts">
	import type { SpotProps } from '../kit.js';

	let { size = 64, class: className = '' }: SpotProps = $props();
</script>

<!-- Work — an open notebook seen head-on, ruled with banded lines. -->
<svg
	viewBox="0 0 100 100"
	width={size}
	height={size}
	class={className}
	role="img"
	aria-hidden="true"
>
	<!-- covers -->
	<rect x="5" y="26" width="90" height="52" rx="11" fill="#DC7476" />
	<!-- pages -->
	<rect x="11" y="32" width="35" height="40" rx="7" fill="#F8E5D3" />
	<rect x="54" y="32" width="35" height="40" rx="7" fill="#F8E5D3" />
	<!-- ruled bands -->
	<rect x="16" y="39" width="25" height="7" rx="3.5" fill="#3486AF" />
	<rect x="16" y="51" width="17" height="7" rx="3.5" fill="#EF953F" />
	<rect x="59" y="39" width="25" height="7" rx="3.5" fill="#3486AF" />
	<rect x="59" y="51" width="17" height="7" rx="3.5" fill="#EF953F" />
	<!-- ribbon -->
	<rect x="46.5" y="70" width="7" height="20" rx="3.5" fill="#3486AF" />
	<!-- desk -->
	<rect x="8" y="88" width="84" height="8" rx="4" fill="#8B8C4F" />
</svg>
