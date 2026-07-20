/**
 * Scroll-aware nav tuck — the shared reading-direction hint behind the bottom
 * nav pill.
 *
 * Reading down tucks the pill out of the way; scrolling up (or pausing, or
 * nearing either end of the page) brings it back. Both shells mount the pill
 * themselves — the web/desktop `app-shell` and the native MOBILE branch of the
 * native `+layout.svelte`, which deliberately bypasses `app-shell` to keep the
 * platform nav — so the behaviour lives here rather than in either of them, and
 * the two can never drift apart.
 *
 * The pill stays dumb: it just receives `tucked` and slides, while STILL
 * publishing `--sysnav-inset-bottom` (a tucked pill returns any moment, so page
 * padding must not jump). Under `prefers-reduced-motion` it never tucks.
 *
 * The scroller is the window in both shells: the native shell's `body` is the
 * scroll container (see the native `layout.css` — safe-area padding plus
 * `min-height: 100dvh`, no inner viewport-height overflow wrapper), exactly like
 * the web. That covers the phone surfaces, including Reader, whose inner-scroller
 * layout is `md:`-gated and so is a plain window scroller wherever the pill shows.
 *
 * Two surfaces are at rest, for different reasons. `/share` never tucks because
 * the shells drop `showNav` there, which disables this outright. Life's Pendi
 * sub-tab is a genuine `overflow-hidden` viewport-fit surface WITH the nav shown;
 * it degrades correctly rather than by design — the window emits no scroll events,
 * and `max` is ~0, so the bottom-of-page branch pins `tucked` false.
 *
 * Call it once during component init and read `.tucked`; the `$effect` it
 * registers is owned by the calling component, so teardown is automatic.
 *
 * @param enabled Whether tucking should be active at all (e.g. the nav is shown
 *   and the shell isn't in sidebar mode). Reactive: read inside the effect, so
 *   turning it off immediately unsticks the pill.
 */
export function createNavTuck(enabled: () => boolean): { readonly tucked: boolean } {
	let tucked = $state(false);

	$effect(() => {
		if (!enabled()) {
			tucked = false;
			return;
		}
		const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
		let lastY = window.scrollY;
		let idle: ReturnType<typeof setTimeout> | undefined;
		const onScroll = () => {
			if (reduced.matches) {
				tucked = false;
				return;
			}
			const y = window.scrollY;
			const dy = y - lastY;
			lastY = y;
			// Idle reveal keeps the nav reachable for keyboard/switch users too
			// (the tucked pill is inert until it returns).
			if (idle) clearTimeout(idle);
			idle = setTimeout(() => (tucked = false), 1500);
			const max = document.documentElement.scrollHeight - window.innerHeight;
			if (y <= 48 || y >= max - 8) tucked = false;
			else if (dy > 4) tucked = true;
			else if (dy < -4) tucked = false;
		};
		window.addEventListener('scroll', onScroll, { passive: true });
		return () => {
			window.removeEventListener('scroll', onScroll);
			if (idle) clearTimeout(idle);
			tucked = false;
		};
	});

	return {
		get tucked() {
			return tucked;
		}
	};
}
