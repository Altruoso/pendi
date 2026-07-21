<script lang="ts">
	import type { BackdropProps, Daypart } from '../kit.js';

	let { size = 64, class: className = '', daypart = 'day' }: BackdropProps = $props();

	// One backdrop in four states, never four drawings: the two ripples keep
	// their radii and centres all day and only change weight and colour, while
	// the core sinks and cools. `daypart` is the only input — it is deliberately
	// independent of the app's `data-theme`, since a dusk theme at 9am is a
	// perfectly ordinary thing for someone to be looking at.
	type Sky = {
		outer: string;
		outerWidth: number;
		inner: string;
		innerWidth: number;
		coreY: number;
		coreR: number;
	};

	const SKIES: Record<Daypart, Sky> = {
		// First light: the cool ring has thinned to a rim, warmth is arriving.
		dawn: {
			outer: '#3486AF',
			outerWidth: 9,
			inner: '#DC7476',
			innerWidth: 13,
			coreY: 65,
			coreR: 21
		},
		// Open and warm, the sun high in the frame.
		day: {
			outer: '#3486AF',
			outerWidth: 14,
			inner: '#F8E5D3',
			innerWidth: 13,
			coreY: 56,
			coreR: 24
		},
		// Sinking: cool and coral both gaining weight as the core drops away.
		dusk: {
			outer: '#3486AF',
			outerWidth: 18,
			inner: '#DC7476',
			innerWidth: 16,
			coreY: 70,
			coreR: 19
		},
		// Cool leads; the core is a crescent, and amber survives only as its rim.
		night: {
			outer: '#3486AF',
			outerWidth: 18,
			inner: '#8B8C4F',
			innerWidth: 14,
			coreY: 58,
			coreR: 22
		}
	};

	const sky = $derived(SKIES[daypart]);
</script>

<!-- Backdrop — a stone dropped in still water: a core with two ripples echoing
     out from it on slightly offset centres, so it never reads as a mechanical
     target. Three bands only, all closed curves, so there is no hard edge or
     straight run anywhere for the radial feather to catch. -->
<svg
	viewBox="0 0 100 100"
	width={size}
	height={size}
	class={className}
	role="img"
	aria-hidden="true"
>
	<!-- outer ripple -->
	<circle cx="50" cy="52" r="52" fill="none" stroke={sky.outer} stroke-width={sky.outerWidth} />
	<!-- inner ripple -->
	<circle cx="48" cy="55" r="37" fill="none" stroke={sky.inner} stroke-width={sky.innerWidth} />
	<!-- the core: a sun that sinks through the day, a crescent moon at night -->
	{#if daypart === 'night'}
		<defs>
			<mask id="pendi-rw-backdrop-moon" maskUnits="userSpaceOnUse">
				<rect x="0" y="0" width="100" height="100" fill="#ffffff" />
				<circle cx="58" cy="46" r="20" fill="#000000" />
			</mask>
		</defs>
		<g mask="url(#pendi-rw-backdrop-moon)">
			<circle cx="46" cy={sky.coreY} r={sky.coreR + 4.5} fill="#EF953F" />
			<circle cx="46" cy={sky.coreY} r={sky.coreR} fill="#F8E5D3" />
		</g>
	{:else}
		<circle cx="46" cy={sky.coreY} r={sky.coreR} fill="#EF953F" />
	{/if}
</svg>
