<script lang="ts" module>
	// Gradient/filter ids must be unique per instance and identical between the
	// prerender and hydration passes, and a module counter gives both.
	let instance = 0;
</script>

<script lang="ts">
	// A theatrical spotlight, modeled the way the geometry actually works: a
	// light cone intersecting the floor plane yields an ellipse (a conic, by
	// the Dandelin construction), and the visible beam is the lamp head joined
	// by tangent lines to that ellipse. In 2D that flattens to:
	//
	//   head edge (⊥ to beam axis, at the TOP of the box)
	//        \         /
	//         \       /     ← quad sides = tangent lines
	//      (--- ellipse ---)  ← pool: axis-aligned, at the BOX'S BOTTOM-CENTER
	//
	// The POOL IS THE ANCHOR: place the box so its bottom-center sits where
	// the highlight should land; the head hangs from the box's top edge,
	// leaning away by `tilt`. Width and height are independent: height sets
	// the throw of the beam, width the size of the pool.
	let {
		/** Box width in px (also the viewBox width). */
		width = 400,
		/** Box height in px, the beam's throw. Independent of width. */
		height = 520,
		/** Beam-axis lean off vertical, degrees. Positive → head to the right of the pool. */
		tilt = -10,
		/** Pool (floor circle) radius in px. Defaults to 0.35 × width. */
		poolRadius = undefined as number | undefined,
		/** Dust motes drifting through the beam. */
		particles = 12,
		color = 'oklch(0.82 0.11 60)',
		/** Peak light opacity at the lamp head. */
		intensity = 0.5,
		/** 0 = feathered haze, 1 = crisp cone. Scale-aware blur. */
		hardness = 0.45,
		/** Lamp-head radius as a fraction of the pool radius (start point). */
		start = 0.08,
		/** Where the light dies along the falloff, 0–1 (end point). */
		reach = 1,
		class: className = ''
	}: {
		width?: number;
		height?: number;
		tilt?: number;
		poolRadius?: number;
		particles?: number;
		color?: string;
		intensity?: number;
		hardness?: number;
		start?: number;
		reach?: number;
		class?: string;
	} = $props();

	const uid = ++instance;
	const PAD = 8; // breathing room under the pool so its blur isn't clipped
	const SQUASH = 0.3; // floor-circle perspective: ry = rx × SQUASH

	const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
	const poolR = $derived(poolRadius ?? width * 0.35);
	const poolRy = $derived(poolR * SQUASH);
	/** Pool center: ALWAYS the box's bottom-center. */
	const foot = $derived({ x: width / 2, y: height - poolRy - PAD });
	/** Lamp head: ALWAYS on the box's top edge; tan() makes the vertical
	    drop exactly fill the box, so height is a true input at any tilt. */
	const head = $derived({ x: width / 2 + Math.tan((tilt * Math.PI) / 180) * foot.y, y: 0 });

	// Head edge: perpendicular to the beam axis (the lamp's opening).
	const axis = $derived({ x: foot.x - head.x, y: foot.y - head.y });
	const axisLen = $derived(Math.hypot(axis.x, axis.y) || 1);
	const perp = $derived({ x: -axis.y / axisLen, y: axis.x / axisLen });
	const headR = $derived(poolR * Math.max(0.02, Math.min(0.6, start)));
	const headL2 = $derived({ x: head.x - perp.x * headR, y: head.y - perp.y * headR });
	const headR2 = $derived({ x: head.x + perp.x * headR, y: head.y + perp.y * headR });
	// Tangent construction, flattened: the sides land on the ellipse's
	// horizontal extremes, so the cone visibly terminates in the circle.
	const baseL = $derived({ x: foot.x - poolR, y: foot.y });
	const baseR = $derived({ x: foot.x + poolR, y: foot.y });

	/** Feathering scales with the pool so the look is size-invariant. */
	const blur = $derived((6 + (1 - clamp01(hardness)) * 30) * (poolR / 150));

	const lerp2 = (A: { x: number; y: number }, B: { x: number; y: number }, t: number) => ({
		x: A.x + (B.x - A.x) * t,
		y: A.y + (B.y - A.y) * t
	});

	// Semi-random, fully deterministic: golden-ratio strides per index.
	const GOLD = 0.6180339887;
	const frac = (v: number) => v - Math.floor(v);
	const dust = $derived(
		Array.from({ length: particles }, (_, i) => {
			const a = frac((i + 1) * GOLD);
			const b = frac((i + 1) * GOLD * 7.13);
			const c = frac((i + 1) * GOLD * 3.71);
			const along = 0.08 + a * 0.86; // distance down the beam
			const across = 0.09 + b * 0.82; // position between the side edges
			const pos = lerp2(lerp2(headL2, baseL, along), lerp2(headR2, baseR, along), across);
			return {
				x: pos.x,
				y: pos.y,
				r: 1.8 + c * 3.2,
				dur: 4.5 + a * 5.5,
				delay: -(b * 12),
				dx: (c * 2 - 1) * 14,
				dy: 10 + b * 22,
				peak: 0.2 + c * 0.15
			};
		})
	);
</script>

<svg
	viewBox="0 0 {width} {height}"
	class={className}
	style="width: {width}px; height: auto; overflow: visible"
	aria-hidden="true"
>
	<defs>
		<linearGradient id="sl-fall-{uid}" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color={color} stop-opacity={intensity} />
			<stop offset="0.35" stop-color={color} stop-opacity={intensity * 0.55} />
			<stop offset={clamp01(reach) * 0.75} stop-color={color} stop-opacity={intensity * 0.22} />
			<stop offset={clamp01(reach)} stop-color={color} stop-opacity="0" />
		</linearGradient>
		<filter id="sl-blur-{uid}" x="-60%" y="-40%" width="220%" height="180%">
			<feGaussianBlur stdDeviation={blur} />
		</filter>
		<filter id="sl-pool-blur-{uid}" x="-60%" y="-120%" width="220%" height="340%">
			<feGaussianBlur stdDeviation={blur * 0.45} />
		</filter>
		<radialGradient id="sl-pool-{uid}">
			<stop offset="0" stop-color={color} stop-opacity={intensity * 0.7} />
			<stop offset="0.5" stop-color={color} stop-opacity={intensity * 0.28} />
			<stop offset="1" stop-color={color} stop-opacity="0" />
		</radialGradient>
	</defs>

	<!-- The pool: the cone ∩ floor ellipse, axis-aligned to the screen,
	     pinned to the box's bottom-center. -->
	<ellipse
		cx={foot.x}
		cy={foot.y}
		rx={poolR}
		ry={poolRy}
		fill="url(#sl-pool-{uid})"
		filter="url(#sl-pool-blur-{uid})"
	/>

	<!-- The beam: head edge to the ellipse's extremes. -->
	<polygon
		points="{headL2.x},{headL2.y} {headR2.x},{headR2.y} {baseR.x},{baseR.y} {baseL.x},{baseL.y}"
		fill="url(#sl-fall-{uid})"
		filter="url(#sl-blur-{uid})"
	/>

	<!-- Dust motes: born, drift, gone, twice per loop and never in sync. -->
	{#each dust as d, i (i)}
		<circle
			class="dust"
			cx={d.x}
			cy={d.y}
			r={d.r}
			fill="#fff"
			style="--dur: {d.dur}s; --del: {d.delay}s; --dx: {d.dx}px; --dy: {d.dy}px; --peak: {d.peak}"
		/>
	{/each}
</svg>

<style>
	.dust {
		opacity: 0;
		animation: dust-drift var(--dur) ease-in-out var(--del) infinite;
		will-change: transform, opacity;
	}
	@keyframes dust-drift {
		0% {
			transform: translate(0, 0);
			opacity: 0;
		}
		16% {
			opacity: var(--peak);
		}
		48% {
			opacity: calc(var(--peak) * 0.25);
		}
		72% {
			opacity: calc(var(--peak) * 0.8);
		}
		100% {
			transform: translate(var(--dx), var(--dy));
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.dust {
			animation: none;
			opacity: 0.18;
		}
	}
</style>
