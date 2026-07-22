<script lang="ts">
	/**
	 * The one loader.
	 *
	 * Act one of `welcome-splash` — a rosette of six dots, one per kind a day is
	 * made of, each breathing once in turn. Extracted so the app's loading state
	 * and its front door are the same object rather than two things that merely
	 * resemble each other: the angles come from `SPOT_ANGLES`, which both read,
	 * and the tints, the 2.4s breathe and the 200ms stagger match it exactly.
	 * The splash owns the acts that follow — the gather, the mark, the bloom —
	 * so it keeps its own markup; what it no longer keeps is its own geometry.
	 *
	 * It breathes rather than sitting still, for the reason the splash gives: a
	 * still loader is a lovely brand moment and a poor progress signal. It also
	 * never spins. A spinner reads as urgency, and almost nothing Pendi waits on
	 * is urgent.
	 *
	 * Sizes are the three the app actually needs, not a scale someone has to
	 * choose from: `sm` sits inside a button or a row, `md` inside a card or a
	 * section, `lg` owns a screen. `label` is announced to assistive tech and
	 * otherwise unseen; pass something specific ("Loading your day") wherever
	 * the wait has a subject.
	 */
	import { SPOT_ANGLES, SPOT_KEYS } from './illustration/kit.js';
	import { cn } from '$lib/utils.js';

	let {
		size = 'md',
		label = 'Loading',
		/** Fill the viewport and centre in it — the boot / route-change case. */
		fullscreen = false,
		class: className = ''
	}: {
		size?: 'sm' | 'md' | 'lg';
		label?: string;
		fullscreen?: boolean;
		class?: string;
	} = $props();

	/** Derived from the theme tokens, never hand-listed: the tokens are named
	 *  after the kind keys, so the two lists cannot drift. The `var()` fallback
	 *  is load-bearing — a var that resolves empty invalidates the whole
	 *  declaration at computed-value time and falls back to `initial`
	 *  (transparent), not to any earlier declaration. */
	const tintFor = (key: (typeof SPOT_KEYS)[number]) => `var(--kind-${key}, var(--primary))`;
</script>

<div
	class={cn('loader', fullscreen && 'flex min-h-dvh w-full items-center justify-center', className)}
	role="status"
	aria-live="polite"
>
	<span class="rosette" data-size={size} aria-hidden="true">
		{#each SPOT_KEYS as key, i (key)}
			<span
				class="rosette__dot"
				style="--angle: {SPOT_ANGLES[key]}deg; --tint: {tintFor(key)}; --order: {i};"
			></span>
		{/each}
	</span>
	<span class="sr-only">{label}</span>
</div>

<style>
	.rosette {
		position: relative;
		display: grid;
		place-items: center;
		/* The box is twice the ring plus a dot, so the dots never clip and the
		   caller can centre it without knowing the geometry. */
		width: calc(var(--ring) * 2 + var(--dot));
		height: calc(var(--ring) * 2 + var(--dot));
	}

	.rosette[data-size='sm'] {
		--ring: 0.5rem;
		--dot: 0.3rem;
	}
	.rosette[data-size='md'] {
		--ring: 1.1rem;
		--dot: 0.6rem;
	}
	.rosette[data-size='lg'] {
		--ring: 2.6rem;
		--dot: 1.35rem;
	}

	.rosette__dot {
		position: absolute;
		width: var(--dot);
		height: var(--dot);
		border-radius: 9999px;
		background: var(--tint);
		transform: rotate(var(--angle)) translateX(var(--ring)) rotate(calc(-1 * var(--angle)));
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

	/* Motion is the whole signal here, so reduced-motion keeps a static ring
	   rather than removing it: the dots stay at full opacity and simply do not
	   breathe. Something visible must remain, or the surface reads as finished. */
	@media (prefers-reduced-motion: reduce) {
		.rosette__dot {
			animation: none;
			opacity: 0.8;
		}
	}
</style>
