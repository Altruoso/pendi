/**
 * The webview's viewport truth: measures the on-screen keyboard, publishes what
 * bottom-pinned UI needs as CSS custom properties on `<html>`, and undoes the
 * page pan WebKit performs when a field is focused.
 *
 * Three separate quantities get conflated constantly, so name them once:
 *
 *   occlusion  `innerHeight - visualViewport.height`
 *              How much of the WINDOW the keyboard covers. Independent of how
 *              the engine chose to react to it. This is the honest "is the
 *              keyboard up, and how tall is it" signal → the `keyboard` store.
 *
 *   pan        `visualViewport.offsetTop`
 *              WebKit's "scroll assist": rather than shrinking the layout
 *              viewport, it slides the whole page up so the focused field clears
 *              the keyboard — taking `position: fixed` chrome with it, and
 *              sliding the page header off the top of the screen. On a page that
 *              can't scroll (every viewport-fit surface here) this is pure harm:
 *              the layout already had room, so we cancel it below.
 *
 *   lift       `occlusion - pan`, i.e. how far the LAYOUT viewport's bottom sits
 *              below the VISIBLE bottom → `--kb-inset-bottom`, what a
 *              bottom-anchored element must pad by to sit just above the
 *              keyboard. Note it is 0 when WebKit pans the full keyboard height:
 *              correct for placement (the element is already right above the
 *              keyboard), and precisely why it must NOT be used to answer "is the
 *              keyboard open" — that's what the store is for.
 *
 * It also owns `--safe-area-inset-bottom` across keyboard transitions. WebKit
 * ties `env(safe-area-inset-bottom)` to the keyboard — 0 while it covers the home
 * indicator, and inflated by the keyboard/accessory bar while it animates away —
 * so any surface reading it mid-transition reserves a phantom ~5rem at the bottom
 * and never gets it back. `tauri-plugin-safe-area-insets-css` publishes the var to
 * dodge exactly that, but it restores on `keyboardWillHide`, which fires at the
 * START of the dismissal, and it publishes nothing at all if its init throws. So
 * we snapshot a plausible value while no keyboard is up and re-assert it after
 * every transition; the plugin stays authoritative the rest of the time (it is
 * the only thing that knows Android's nav-bar height).
 */

import { keyboard } from '@pendi/app-core';

/** Tallest believable bottom system bar: iOS home indicator 34pt, Android
 *  3-button nav 48pt. Anything larger is keyboard contamination, not a bar. */
const MAX_SYSTEM_BAR = 64;
/** Occlusion below this is an input accessory / toolbar, not a keyboard. */
const KEYBOARD_FLOOR = 120;
/** How many times we'll fight WebKit's pan per keyboard session before letting
 *  it win — a page that legitimately wants the offset must not loop forever. */
const MAX_PAN_CORRECTIONS = 3;

/** `env(safe-area-inset-bottom)` in CSS px, read through a probe element. */
function envSafeAreaBottom(): number {
	const probe = document.createElement('div');
	probe.style.cssText =
		'position:fixed;left:0;bottom:0;width:0;height:env(safe-area-inset-bottom);visibility:hidden;pointer-events:none';
	document.body.appendChild(probe);
	const h = probe.getBoundingClientRect().height;
	probe.remove();
	return h;
}

export function trackKeyboardInset(): () => void {
	const vv = typeof window !== 'undefined' ? window.visualViewport : undefined;
	if (!vv) return () => {};

	const root = document.documentElement;
	/** The real bottom system bar, sampled only while no keyboard is up. */
	let stableSafeBottom = 0;
	let wasOpen = false;
	let panCorrections = 0;
	let settle = 0;
	/** `env()` costs a forced layout, and these events can fire per scroll frame —
	 *  so probe it once and let the plugin's (cheap, inline-style) value take over. */
	let probed = false;

	/** The published safe-area bottom, if it is a bar-sized number we can trust. */
	const publishedSafeBottom = () => {
		const v = parseFloat(root.style.getPropertyValue('--safe-area-inset-bottom'));
		return Number.isFinite(v) && v > 0 && v <= MAX_SYSTEM_BAR ? v : 0;
	};

	/**
	 * Undo WebKit's scroll assist. Only where the pan is unambiguously wrong: a
	 * document that cannot scroll has no business being scrolled, and there the
	 * pan is the reason the header slides under the status bar. On a genuinely
	 * scrollable page WebKit scrolls the document instead (leaving `offsetTop` at
	 * 0), which is the behaviour we want and never reaches this.
	 */
	const cancelPan = () => {
		if (vv.offsetTop <= 1 || panCorrections >= MAX_PAN_CORRECTIONS) return;
		const doc = document.scrollingElement ?? document.documentElement;
		if (doc.scrollHeight > doc.clientHeight + 1) return; // the page really does scroll
		panCorrections++;
		doc.scrollTop = 0;
		window.scrollTo(0, 0);
		// The layout has since lifted the focused field clear of the keyboard, so
		// re-running WebKit's own "reveal it" pass now resolves to no pan at all.
		const active = document.activeElement;
		if (active instanceof HTMLElement) active.scrollIntoView({ block: 'nearest' });
	};

	const update = () => {
		const occlusion = Math.max(0, window.innerHeight - vv.height);
		const lift = Math.max(0, occlusion - vv.offsetTop);
		const open = occlusion > KEYBOARD_FLOOR;

		root.style.setProperty('--kb-inset-bottom', `${Math.round(lift)}px`);
		keyboard.set(open, Math.round(occlusion));

		if (!open) {
			// Learn the real bar in a quiet moment: the published value (the plugin's,
			// or ours from a previous pass) if it's bar-sized, else `env()` once.
			const published = publishedSafeBottom();
			if (published > 0) stableSafeBottom = published;
			else if (!probed) {
				probed = true;
				const measured = envSafeAreaBottom();
				if (measured > 0 && measured <= MAX_SYSTEM_BAR) stableSafeBottom = measured;
			}
			// Then assert it — every pass, not just after a keyboard, so no surface is
			// ever left reading a raw `env(safe-area-inset-bottom)` that WebKit has
			// inflated by a keyboard it is still animating away. This is the fix for
			// bottom chrome that never came back down after a keyboard session.
			if (stableSafeBottom > 0) {
				root.style.setProperty('--safe-area-inset-bottom', `${stableSafeBottom}px`);
			}
			panCorrections = 0;
		} else if (!wasOpen) {
			// The keyboard covers the home indicator, so there is no bar to clear;
			// leaving the real inset here would float the composer above the keys.
			root.style.setProperty('--safe-area-inset-bottom', '0px');
		}
		wasOpen = open;

		// Let the pan/resize pair settle before judging it — the two arrive as
		// separate events and mid-flight geometry is meaningless.
		cancelAnimationFrame(settle);
		settle = requestAnimationFrame(() => requestAnimationFrame(cancelPan));
	};

	vv.addEventListener('resize', update);
	vv.addEventListener('scroll', update);
	update();

	return () => {
		cancelAnimationFrame(settle);
		vv.removeEventListener('resize', update);
		vv.removeEventListener('scroll', update);
		root.style.removeProperty('--kb-inset-bottom');
		keyboard.set(false, 0);
	};
}
