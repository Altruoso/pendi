<script lang="ts">
	// The shell's TOP chrome — everything rendered in flow ABOVE the page — which
	// publishes its own measured height as `--app-chrome-top` on <html>, the way
	// the nav pill publishes the inset it occupies at the bottom: the piece taking
	// the space owns the var, so the surfaces stay dumb. A viewport-fit surface
	// subtracts it rather than measuring the banner itself, or it comes out
	// exactly chrome-height too tall and pushes its own bottom below the fold.
	//
	// MEASURED, not assumed: the banner self-gates and wraps to two lines on
	// narrow screens. Nothing showing is a zero-height wrapper and so `0px`, and a
	// shell that drops the chrome unmounts this and takes the var with it — either
	// way a reader's `var(--app-chrome-top, 0px)` falls back to the no-chrome
	// height exactly.
	import VerifyEmailBanner from './verify-email-banner.svelte';

	let host = $state<HTMLDivElement | null>(null);

	$effect(() => {
		const el = host;
		if (!el) return;
		// The FRACTIONAL height: `clientHeight` rounds, and a rounded-down banner
		// leaves a sliver of page scroll behind.
		const publish = () =>
			document.documentElement.style.setProperty(
				'--app-chrome-top',
				`${el.getBoundingClientRect().height}px`
			);
		publish();
		const ro = new ResizeObserver(publish);
		ro.observe(el);
		return () => {
			ro.disconnect();
			document.documentElement.style.removeProperty('--app-chrome-top');
		};
	});
</script>

<div bind:this={host}>
	<VerifyEmailBanner />
</div>
