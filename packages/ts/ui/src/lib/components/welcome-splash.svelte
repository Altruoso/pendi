<script lang="ts">
	import type { Snippet } from 'svelte';

	import PendiMark from './pendi-mark.svelte';
	import {
		SPOT_ANGLES,
		SPOT_KEYS,
		SPOT_LABELS,
		SPOT_CHIP_LABELS,
		daypartForHour,
		type Daypart,
		type IllustrationKit,
		type SpotKey
	} from './illustration/kit.js';
	import retroWarm from './illustration/retro-warm/index.js';

	// Pendi's front door.
	//
	// Two acts, deliberately scoped to the signed-out welcome surface. DESIGN.md's
	// "no page-load choreography" rule still holds everywhere else — this is the one
	// place a person arrives cold and we get to introduce ourselves.
	//
	//   Act 1 — six dots, one per kind of thing a day is made of, sit in a ring while
	//           we load. They gather inward and merge into a single dot, which is the
	//           pendulum's bob: the mark lands there and settles.
	//   Act 2 — the six kinds bloom back out to the angles they came from, each chip
	//           turning over now and then to name itself, while the copy and the call
	//           to action arrive underneath.
	//
	// The gather-then-give-back is the whole idea: a day's parts come to Pendi, and
	// Pendi hands them back arranged.
	//
	// Artwork is a swappable `kit` because the brand direction is genuinely open —
	// see docs/brand/Pendi_Logo_Design_Brief.md, which recommends converging on Mark
	// B. Both directions are built; the prop is how you compare them.

	type Ring = { angle: number; radius: string; scale: number };

	let {
		loading = false,
		/** Shortest time the loader stays up, so a fast boot doesn't flash. */
		minLoaderMs = 450,
		kit = retroWarm,
		daypart,
		heading = 'A day actually worth living.',
		subheading = 'Pendi learns your energy and your rhythms, then builds the day around them.',
		wordmark = 'Pendi',
		cta,
		onready,
		class: className = ''
	}: {
		loading?: boolean;
		minLoaderMs?: number;
		kit?: IllustrationKit;
		/** Defaults to the visitor's local clock. Pass explicitly to pin it. */
		daypart?: Daypart;
		heading?: string;
		subheading?: string;
		wordmark?: string;
		cta?: Snippet;
		onready?: () => void;
		class?: string;
	} = $props();

	// Angles match the loader rosette exactly, so every chip blooms out along the
	// radius its dot came in on. Radius and scale vary per chip on purpose: six
	// identical objects evenly spaced is the sparsest arrangement possible, and it
	// was the main reason the first cut read as empty.
	const RING: Record<SpotKey, Ring> = {
		work: { angle: SPOT_ANGLES.work, radius: '7.4rem', scale: 1.14 },
		rest: { angle: SPOT_ANGLES.rest, radius: '6.4rem', scale: 0.86 },
		movement: { angle: SPOT_ANGLES.movement, radius: '7.7rem', scale: 1 },
		break: { angle: SPOT_ANGLES.break, radius: '6.7rem', scale: 0.92 },
		connection: { angle: SPOT_ANGLES.connection, radius: '7.9rem', scale: 1.2 },
		personal: { angle: SPOT_ANGLES.personal, radius: '6.9rem', scale: 0.95 }
	};

	// Derived, not hand-written: the theme tokens are named after the kind keys, so
	// one list can no longer drift from the other. The fallback matters — a var()
	// that resolves empty makes the whole declaration invalid at computed-value
	// time, which falls back to `initial` (transparent), NOT to any earlier
	// declaration. That is why a plain preceding `background` does not rescue it.
	const tintFor = (key: SpotKey) => `var(--kind-${key}, var(--primary))`;

	// Measured off the reference recordings, then eased toward Pendi's calmer register.
	const COLLAPSE_MS = 280;
	const SETTLE_MS = 330;

	type Phase = 'loader' | 'collapse' | 'brand' | 'hero';
	let phase = $state<Phase>('loader');
	let swing = $state(0);
	let blink = $state(false);
	let flipped = $state<Record<string, boolean>>({});

	const reduced = () =>
		typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

	let mountedAt = 0;
	const timers: ReturnType<typeof setTimeout>[] = [];
	const after = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));

	$effect(() => {
		mountedAt = performance.now();
		return () => timers.forEach(clearTimeout);
	});

	// Leave the loader the moment loading clears, but never so fast it flashes.
	$effect(() => {
		if (loading || phase !== 'loader') return;
		const held = performance.now() - mountedAt;
		const wait = Math.max(0, minLoaderMs - held);

		if (reduced()) {
			after(wait, () => {
				phase = 'hero';
				onready?.();
			});
			return;
		}

		after(wait, () => {
			phase = 'collapse';
			after(COLLAPSE_MS, () => {
				phase = 'brand';
				after(SETTLE_MS, () => {
					phase = 'hero';
					onready?.();
					startAmbient();
				});
			});
		});
	});

	// Act 2's ambient life. Every satellite runs its own cadence so the cluster never
	// pulses in unison — that synchronised look is what makes a hero read as a GIF.
	function startAmbient() {
		if (reduced()) return;

		const tick = () => {
			swing = swing >= 0 ? -3.2 : 3.2;
			after(2600, tick);
		};
		after(200, tick);

		const scheduleBlink = () => {
			after(3200 + Math.random() * 4200, () => {
				blink = true;
				after(120, () => {
					blink = false;
					scheduleBlink();
				});
			});
		};
		scheduleBlink();

		SPOT_KEYS.forEach((key, i) => {
			const scheduleFlip = () => {
				after(4200 + i * 900 + Math.random() * 3600, () => {
					flipped = { ...flipped, [key]: !flipped[key] };
					scheduleFlip();
				});
			};
			scheduleFlip();
		});
	}

	const showDots = $derived(phase === 'loader' || phase === 'collapse');
	const showMark = $derived(phase === 'brand' || phase === 'hero');
	const Backdrop = $derived(kit.backdrop);

	// Safe to read the clock in a derived: it is referenced only inside the
	// `showMark` branch, which no server render ever reaches (the phase machine
	// advances on timers). Deriveds are lazy, so the server's hour is never
	// evaluated and cannot be baked into the markup.
	const activeDaypart = $derived(daypart ?? daypartForHour(new Date().getHours()));
</script>

<div class="splash {className}" data-phase={phase} data-kit={kit.name}>
	<div class="splash__stage">
		<!-- Act 1: the rosette. Six dots at 60° apart, one per kind. -->
		{#if showDots}
			<div class="rosette" class:rosette--collapsing={phase === 'collapse'} aria-hidden="true">
				{#each SPOT_KEYS as key, i (key)}
					<span
						class="rosette__dot"
						style="--angle: {RING[key].angle}deg; --tint: {tintFor(key)}; --order: {i};"
					></span>
				{/each}
			</div>
		{/if}

		<!-- Act 2: the mark lands where the merged dot was, then the kinds bloom back out. -->
		{#if showMark}
			<!-- Sat behind everything at low opacity. Its only job is visual mass: the
			     reference hero covers roughly twice the area ours did without it. -->
			<div class="backdrop" class:backdrop--in={phase === 'hero'} aria-hidden="true">
				<Backdrop size={360} daypart={activeDaypart} />
			</div>

			<div class="cluster">
				{#each SPOT_KEYS as key, i (key)}
					{@const Spot = kit.spots[key]}
					<span
						class="sat"
						class:sat--out={phase === 'hero'}
						style="--angle: {RING[key].angle}deg; --radius: {RING[key].radius}; --scale: {RING[key]
							.scale}; --tint: {tintFor(key)}; --order: {i};"
					>
						<span class="sat__card" class:sat__card--flipped={flipped[key]}>
							<span class="sat__face sat__face--front">
								<Spot size={30} />
							</span>
							<!-- The reference flips its chips to swap one token for another. Ours
							     turns over and says what it is — a real content swap that needs no
							     second drawing, and puts the display face to work. -->
							<span class="sat__face sat__face--back">{SPOT_CHIP_LABELS[key]}</span>
						</span>
						<span class="sr-only">{SPOT_LABELS[key]}</span>
					</span>
				{/each}

				<span class="mark">
					<PendiMark size={182} align="bob-center" {swing} {blink} />
				</span>
			</div>
		{/if}
	</div>

	{#if showMark}
		<div class="copy">
			<p class="copy__wordmark">{wordmark}</p>
			{#if phase === 'hero'}
				<h1 class="copy__heading">{heading}</h1>
				<p class="copy__sub">{subheading}</p>
				{#if cta}
					<div class="copy__cta">{@render cta()}</div>
				{/if}
			{/if}
		</div>
	{/if}
</div>

<style>
	.splash {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		text-align: center;
	}

	.splash__stage {
		position: relative;
		display: grid;
		place-items: center;
		width: 20rem;
		height: 20rem;
	}

	/* ---- Act 1: rosette ------------------------------------------------- */

	.rosette {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		--ring: 2.6rem;
	}

	.rosette__dot {
		position: absolute;
		width: 1.35rem;
		height: 1.35rem;
		border-radius: 9999px;
		background: var(--tint);
		transform: rotate(var(--angle)) translateX(var(--ring)) rotate(calc(-1 * var(--angle)));
		/* The reference loader is perfectly still. A still loader is a lovely brand
		   moment and a poor progress signal, so each dot breathes once in turn —
		   enough to read as "working", far short of a spinner's urgency. */
		animation: dot-breathe 2.4s ease-in-out infinite;
		animation-delay: calc(var(--order) * 200ms);
	}

	@keyframes dot-breathe {
		0%,
		62%,
		100% {
			opacity: 0.45;
		}
		31% {
			opacity: 1;
		}
	}

	/* The gather. Each dot rides its own radius down to the centre and shrinks out,
	   staggered, so the ring reads as merging into a single point rather than
	   fading. Radius lives on the dot's own transform — animating a custom property
	   would need @property, which our iOS floor predates. */
	.rosette--collapsing .rosette__dot {
		animation: dot-merge 170ms ease-in forwards;
		animation-delay: calc(var(--order) * 22ms);
	}

	@keyframes dot-merge {
		to {
			opacity: 0;
			transform: rotate(var(--angle)) translateX(0) rotate(calc(-1 * var(--angle))) scale(0.55);
		}
	}

	/* ---- Act 2: mark + satellites --------------------------------------- */

	.backdrop {
		position: absolute;
		display: grid;
		place-items: center;
		/* Feathered to nothing at the edges. A square SVG dropped behind the cluster
		   reads as a pasted rectangle no matter how low its opacity; the reference
		   heroes all dissolve into their background. */
		-webkit-mask-image: radial-gradient(circle at 50% 48%, #000 38%, transparent 72%);
		mask-image: radial-gradient(circle at 50% 48%, #000 38%, transparent 72%);
		opacity: 0;
		transform: scale(0.94);
		transition:
			opacity 620ms ease-out 120ms,
			transform 760ms cubic-bezier(0.22, 1, 0.36, 1) 120ms;
		pointer-events: none;
	}
	.backdrop--in {
		opacity: var(--backdrop-opacity, 0.5);
		transform: scale(1);
	}

	/* A fixed alpha cannot survive both surfaces. The kit's colours are mid-to-dark,
	   so on warm linen they need to darken and on near-black they need to lighten —
	   at one opacity the backdrop was legible on Dusk by luck and invisible on Dawn,
	   Light and Dark alike. Blending against the surface is what makes it hold
	   everywhere; the kit stays theme-agnostic and the consumer does the adapting. */
	.backdrop {
		mix-blend-mode: multiply;
		--backdrop-opacity: 0.45;
	}

	:global(html.dark) .backdrop {
		mix-blend-mode: screen;
		--backdrop-opacity: 0.4;
	}

	.cluster {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
	}

	/* The mark arrives already opaque at 0.9 and settles to 1 — the reference
	   reveals its wordmark the same way, with no fade at all. The confidence is
	   the point: it does not creep in, it is simply there and then it relaxes. */
	.mark {
		display: grid;
		place-items: center;
		animation: mark-settle 330ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
	}

	@keyframes mark-settle {
		from {
			transform: scale(0.9);
		}
		to {
			transform: scale(1);
		}
	}

	.sat {
		position: absolute;
		width: 3.25rem;
		height: 3.25rem;
		perspective: 460px;
		opacity: 0;
		transform: rotate(var(--angle)) translateX(0) rotate(calc(-1 * var(--angle))) scale(0.6);
		transition:
			opacity 340ms ease-out,
			transform 480ms cubic-bezier(0.22, 1, 0.36, 1);
		transition-delay: calc(var(--order) * 55ms);
	}

	.sat--out {
		opacity: 1;
		transform: rotate(var(--angle)) translateX(var(--radius)) rotate(calc(-1 * var(--angle)))
			scale(var(--scale));
	}

	.sat__card {
		position: relative;
		display: block;
		width: 100%;
		height: 100%;
		-webkit-transform-style: preserve-3d;
		transform-style: preserve-3d;
		transition: transform 700ms cubic-bezier(0.45, 0, 0.2, 1);
	}
	.sat__card--flipped {
		transform: rotateY(180deg);
	}

	.sat__face {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		border-radius: 9999px;
		-webkit-backface-visibility: hidden;
		backface-visibility: hidden;
		/* A preceding solid declaration does NOT rescue this: when a var() inside
		   color-mix resolves empty the property is invalid at computed-value time,
		   which falls back to `initial`, not to an earlier declaration. The real
		   guard is the fallback inside var(--kind-*, …) where --tint is built. */
		background: color-mix(in oklch, var(--tint) 14%, var(--card));
		border: 1px solid color-mix(in oklch, var(--tint) 34%, transparent);
		box-shadow: 0 2px 8px color-mix(in oklch, var(--foreground) 10%, transparent);
	}

	/* WKWebView drops the background of a backface-hidden element mid-rotation
	   while still painting its text, so a turning chip reads as a label floating on
	   nothing. Hiding the off-side face outright — stepped at the halfway point of
	   the turn — means the flip stops depending on backface-visibility being
	   honoured at all; the prefixed properties above are belt and braces. */
	.sat__face--front {
		opacity: 1;
		transition: opacity 0s linear 350ms;
	}
	.sat__card--flipped .sat__face--front {
		opacity: 0;
	}
	.sat__card--flipped .sat__face--back {
		opacity: 1;
	}

	.sat__face--back {
		opacity: 0;
		transition: opacity 0s linear 350ms;
		transform: rotateY(180deg);
		font-family: var(--font-display);
		font-size: 0.6rem;
		font-weight: 600;
		line-height: 1;
		letter-spacing: -0.02em;
		padding: 0 0.15rem;
		color: color-mix(in oklch, var(--tint) 55%, var(--foreground));
	}

	/* ---- Copy ------------------------------------------------------------ */

	.copy {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.5rem;
		max-width: 22rem;
	}

	.copy__wordmark {
		font-family: var(--font-display);
		font-size: 1.75rem;
		font-weight: 600;
		letter-spacing: -0.01em;
		/* 28px semibold is LARGE text, so this takes the 3:1 graphical/large-text
		   bar — exactly what the mark family is built for. The raw accent draws it
		   at 2.72:1 on the shipped Dawn + Clementine default, and this is the Pendi
		   wordmark on first run. */
		color: var(--primary-mark);
		animation: mark-settle 330ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
	}

	.copy__heading {
		font-family: var(--font-display);
		font-size: 1.375rem;
		font-weight: 600;
		line-height: 1.25;
		color: var(--foreground);
		animation: rise-in 420ms cubic-bezier(0.22, 1, 0.36, 1) 90ms backwards;
	}

	.copy__sub {
		font-size: 0.9375rem;
		line-height: 1.5;
		color: var(--muted-foreground);
		animation: rise-in 420ms cubic-bezier(0.22, 1, 0.36, 1) 200ms backwards;
	}

	.copy__cta {
		margin-top: 0.75rem;
		width: 100%;
		display: flex;
		flex-direction: column;
		align-items: center;
		animation: rise-in 420ms cubic-bezier(0.22, 1, 0.36, 1) 320ms backwards;
	}

	@keyframes rise-in {
		from {
			opacity: 0;
			transform: translateY(10px);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}

	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
		border-width: 0;
	}

	/* Under reduced motion everything lands settled — no invisible content, ever. */
	@media (prefers-reduced-motion: reduce) {
		.rosette__dot,
		.rosette--collapsing .rosette__dot,
		.mark,
		.copy__wordmark,
		.copy__heading,
		.copy__sub,
		.copy__cta {
			animation: none;
		}
		.copy__heading,
		.copy__sub,
		.copy__cta {
			opacity: 1;
			transform: none;
		}
		.mark,
		.copy__wordmark {
			transform: none;
		}
		.sat,
		.sat__card,
		.backdrop {
			transition: none;
		}
		.backdrop {
			opacity: 0.16;
			transform: scale(1);
		}
		.sat {
			opacity: 1;
			transform: rotate(var(--angle)) translateX(var(--radius)) rotate(calc(-1 * var(--angle)))
				scale(var(--scale));
		}
	}
</style>
