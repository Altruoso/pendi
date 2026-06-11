<script lang="ts" module>
	// Gradient/mask ids must be unique per instance and identical between the
	// prerender and hydration passes — a module counter gives both.
	let instance = 0;
</script>

<script lang="ts">
	// A theatrical spotlight: a tilted light frustum with drifting dust motes,
	// landing in a circular pool on the floor plane so whatever sits in the
	// pool reads as "highlighted". Pure SVG + CSS (transform/opacity only).
	let {
		/** Dust motes drifting through the beam. */
		particles = 12,
		/** Beam lean in degrees; rotates around the lamp head. */
		tilt = -10,
		color = 'oklch(0.82 0.11 60)',
		/** Peak light opacity at the lamp head. */
		intensity = 0.5,
		/** 0 = feathered edges, 1 = crisp cone. Drives edge mask + blur. */
		hardness = 0.45,
		/** Lamp-head radius as a fraction of the base radius (start point). */
		start = 0.08,
		/** How far down the cone reaches before dying out (end point, 0–1). */
		reach = 1,
		class: className = ''
	}: {
		particles?: number;
		tilt?: number;
		color?: string;
		intensity?: number;
		hardness?: number;
		start?: number;
		reach?: number;
		class?: string;
	} = $props();

	const uid = ++instance;
	const APEX_X = 50;
	const H = 110;
	const BASE_HALF = 34;

	const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
	const rad = $derived((tilt * Math.PI) / 180);
	const span = $derived(H * clamp01(reach));
	const sinT = $derived(Math.sin(rad));
	const cosT = $derived(Math.cos(rad));
	/** Where the beam's centerline meets the floor (SVG y points down). */
	const footX = $derived(APEX_X - sinT * span);
	const footY = $derived(cosT * span);
	const topHalf = $derived(BASE_HALF * Math.max(0.02, Math.min(0.6, start)));
	/** Feathering: hardness 0 → heavy blur (haze), 1 → tight cone. */
	const blur = $derived(1.5 + (1 - clamp01(hardness)) * 7);

	// Beam geometry in SCREEN space. The head edge sits perpendicular to the
	// beam axis (a lamp opening); the base edge is the pool's horizontal
	// major axis, so the cone visibly ends IN the circle — no angled seam.
	const headL = $derived({ x: APEX_X - topHalf * cosT, y: -topHalf * sinT });
	const headR = $derived({ x: APEX_X + topHalf * cosT, y: topHalf * sinT });
	const baseL = $derived({ x: footX - BASE_HALF, y: footY });
	const baseR = $derived({ x: footX + BASE_HALF, y: footY });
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
			const pos = lerp2(lerp2(headL, baseL, along), lerp2(headR, baseR, along), across);
			return {
				x: pos.x,
				y: pos.y,
				r: 0.45 + c * 0.85,
				dur: 4.5 + a * 5.5,
				delay: -(b * 12),
				dx: (c * 2 - 1) * 3.5,
				dy: 3 + b * 6,
				peak: 0.45 + c * 0.45
			};
		})
	);
</script>

<svg viewBox="0 0 100 130" class={className} style="overflow: visible" aria-hidden="true">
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

	<!-- The pool: a circle cast on the floor plane (flat ellipse in perspective),
	     pinned to the beam's foot no matter the tilt. -->
	<ellipse
		cx={footX}
		cy={footY}
		rx={BASE_HALF}
		ry={BASE_HALF * 0.32}
		fill="url(#sl-pool-{uid})"
		filter="url(#sl-pool-blur-{uid})"
	/>

	<!-- The cone, head to pool rim — drawn in screen space so its base edge
	     coincides exactly with the ellipse's major axis. -->
	<polygon
		points="{headL.x},{headL.y} {headR.x},{headR.y} {baseR.x},{baseR.y} {baseL.x},{baseL.y}"
		fill="url(#sl-fall-{uid})"
		filter="url(#sl-blur-{uid})"
	/>
	<!-- Dust motes: born, drift, gone — twice per loop, never in sync. -->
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
			opacity: 0.3;
		}
	}
</style>
