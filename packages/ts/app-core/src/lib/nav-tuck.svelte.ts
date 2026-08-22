/**
 * Scroll-aware nav tuck — the shared reading-direction hint behind the bottom
 * nav pill.
 *
 * Reading down tucks the pill out of the way; scrolling up (or pausing, or
 * nearing either end of the page) brings it back. It lives here because BOTH
 * shells mount the pill themselves — the native mobile branch deliberately
 * bypasses `app-shell` to keep the platform nav — so the two cannot drift.
 *
 * A tucked pill still publishes `--sysnav-inset-bottom`, because it returns at
 * any moment and page padding must not jump. Under `prefers-reduced-motion` it
 * never tucks.
 *
 * **The scroller is the WINDOW in both shells**, the native shell's `body`
 * included. A viewport-fit surface with the nav shown degrades rather than
 * breaks: the window emits no scroll events and `max` is ~0, so the
 * bottom-of-page branch pins `tucked` false.
 *
 * @param enabled Reactive, and read inside the effect, so turning it off
 *   immediately unsticks the pill.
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
			// The idle reveal is what keeps the nav reachable for keyboard and switch
			// users: a tucked pill is inert until it returns.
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
