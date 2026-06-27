/**
 * Publishes the on-screen keyboard's height as the `--kb-inset-bottom` CSS
 * custom property on `<html>`, so bottom-pinned UI (the chat composer) can lift
 * above it. Mirrors how the nav publishes `--sysnav-inset-bottom`.
 *
 * iOS's WKWebView does NOT shrink the layout viewport when the keyboard opens —
 * `window.innerHeight` stays full-screen and only `visualViewport` shrinks — so
 * we derive the covered height from the visual viewport:
 *   overlap = layoutHeight − visualHeight − visualOffsetTop
 * That's the keyboard's height (0 while it's closed). No-op where
 * `visualViewport` is unavailable.
 */
export function trackKeyboardInset(): () => void {
	const vv = typeof window !== 'undefined' ? window.visualViewport : undefined;
	if (!vv) return () => {};

	const root = document.documentElement;
	const update = () => {
		const overlap = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
		root.style.setProperty('--kb-inset-bottom', `${Math.round(overlap)}px`);
	};

	vv.addEventListener('resize', update);
	vv.addEventListener('scroll', update);
	update();

	return () => {
		vv.removeEventListener('resize', update);
		vv.removeEventListener('scroll', update);
		root.style.removeProperty('--kb-inset-bottom');
	};
}
