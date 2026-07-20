<script lang="ts">
	// The shell's TOP chrome: everything the app renders in flow ABOVE the page
	// (today just the verify-email banner). It also publishes its own measured
	// height as `--app-chrome-top` on <html>, the same way the nav pill publishes
	// `--sysnav-inset-bottom` for the space it occupies at the bottom: the piece
	// that takes the space owns the var, so the surfaces stay dumb.
	//
	// Why it exists: viewport-fit surfaces (the reader's two-pane layout, the Life
	// chat pane, a chat thread) size themselves to the viewport so the page itself
	// stops scrolling. In-flow chrome above them makes every one of those exactly
	// chrome-height too tall, which brings back an outer scrollbar and pushes each
	// pane's bottom (and its nav-pill clearance) below the fold. Those surfaces
	// subtract `var(--app-chrome-top, 0px)` instead of each measuring the banner.
	//
	// Measured, not assumed: the banner self-gates (nothing to show for a verified
	// or standalone user) and wraps to two lines on narrow screens, so a
	// ResizeObserver on the wrapper keeps the var honest as it appears, wraps, and
	// goes away. Nothing showing means a zero-height wrapper, so the var is 0px,
	// and a shell that drops the chrome entirely (the immersive chat routes)
	// unmounts this and the var goes away with it. Either way every reader's
	// `var(--app-chrome-top, 0px)` falls back to exactly the old behaviour.
	import VerifyEmailBanner from './verify-email-banner.svelte';

	let host = $state<HTMLDivElement | null>(null);

	$effect(() => {
		const el = host;
		if (!el) return;
		// getBoundingClientRect keeps the fractional height (clientHeight rounds,
		// and a rounded-down banner leaves a sliver of page scroll behind).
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
