<script lang="ts">
	// Pendulum kit — backdrop.
	//
	// The icon's six diagonal stripes, lifted from assets/flat.svg and re-cut for a
	// 100x100 box. Bands run bottom-left to top-right in the icon's sunrise-to-night
	// order (crimson at the top-left corner, twilight indigo at the bottom-right),
	// stacking along the (1,1) diagonal. Flat fills, no outline: this sits at low
	// opacity behind a cluster and its only job is mass, so nothing here should read
	// as an edge that competes with the inked spots in front of it.
	//
	// `daypart` does not pick a different picture — it picks WHERE IN THAT SEQUENCE
	// the field sits. Every variant is the same six bands on the same diagonal; only
	// the cut positions move, sliding the sunrise end off one corner and the night end
	// off the other. That is what makes the four read as one field turning through a
	// day rather than four backdrops.
	//
	// `daypart` is independent of the app's `data-theme`: someone can be on the Dusk
	// theme at 9am. This reads the prop and nothing else.
	//
	// Polygons deliberately overrun the viewBox; the SVG viewport clips them.

	import type { BackdropProps, Daypart } from '../kit.js';

	let { size = 64, daypart = 'day', class: className = '' }: BackdropProps = $props();

	// Half-length of each band along the (1,-1) diagonal. Generous enough that every
	// band overruns the box at both ends, so no cut position can expose a corner.
	const SPAN = 85;

	// Cuts are measured along x+y, the axis the bands stack on. The canvas spans
	// x+y = 0 (top-left corner) through 200 (bottom-right), so a cut outside that
	// range parks its band off-corner — which is how a daypart drops a colour without
	// touching the geometry.
	type Field = { stops: number[]; fills: string[] };

	const SUNRISE_TO_NIGHT = ['#b9363a', '#b44b31', '#cda224', '#818345', '#3a5a9a', '#5a488d'];

	const FIELDS: Record<Daypart, Field> = {
		// Warm end dominant: crimson, terracotta and ochre take three quarters of the
		// canvas; the cool three are squeezed into the bottom-right corner.
		dawn: {
			stops: [-40, 40, 95, 150, 185, 212, 240],
			fills: SUNRISE_TO_NIGHT
		},
		// The full sweep, evenly paced — the icon's own distribution.
		day: {
			stops: [-40, 20, 55, 85, 115, 150, 240],
			fills: SUNRISE_TO_NIGHT
		},
		// Pivoted cool: olive through dusk blue lead, crimson has slid off the top-left
		// corner entirely and terracotta/ochre survive as the warm remnant on that edge.
		dusk: {
			stops: [-40, -5, 15, 42, 110, 180, 240],
			fills: SUNRISE_TO_NIGHT
		},
		// Cool end only, deepened: dusk blue and twilight indigo each get a darkened
		// second band so the field sinks toward the bottom-right. Only the ochre edge
		// stays bright — enough that amber still registers — and the olive behind it is
		// darkened too so the corner reads as the last of the light, not as daytime.
		night: {
			stops: [-40, 16, 32, 85, 130, 180, 240],
			fills: ['#cda224', '#5f6033', '#3a5a9a', '#2f4a80', '#5a488d', '#443469']
		}
	};

	/** One band as a parallelogram: the slab between the cuts at `a` and `b`, running
	 *  the full diagonal in both directions. */
	function band(a: number, b: number): string {
		const ah = a / 2;
		const bh = b / 2;
		return [
			`${ah - SPAN},${ah + SPAN}`,
			`${ah + SPAN},${ah - SPAN}`,
			`${bh + SPAN},${bh - SPAN}`,
			`${bh - SPAN},${bh + SPAN}`
		].join(' ');
	}

	const bands = $derived(
		FIELDS[daypart].fills.map((fill, i) => ({
			fill,
			points: band(FIELDS[daypart].stops[i], FIELDS[daypart].stops[i + 1])
		}))
	);
</script>

<svg
	viewBox="0 0 100 100"
	width={size}
	height={size}
	class={className}
	role="img"
	aria-hidden="true"
>
	{#each bands as stripe, i (i)}
		<polygon points={stripe.points} fill={stripe.fill} />
	{/each}
</svg>
