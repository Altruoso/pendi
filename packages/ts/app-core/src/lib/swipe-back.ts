/**
 * Drag a pushed page rightwards to go back, the way a phone's chrome does it.
 *
 * Routing stays out of here: the caller passes `onBack`, so this file is a
 * gesture and nothing else — which is also what lets its two decisions be unit
 * tested, since the package's vitest run is deliberately plugin-free.
 */

/** Travel, in px, before a touch is read as anything. Below it a finger is still
 *  ambiguous between a tap, a scroll and a swipe. */
const SLOP_PX = 12;
/** Past this fraction of the pane, releasing goes back. */
const COMMIT_FRACTION = 0.25;
/** …but never ask for more than this, so a wide tablet pane stays reachable. */
const COMMIT_MAX_PX = 160;
/** A flick commits on speed alone, in px/ms… */
const FLICK_VELOCITY = 0.5;
/** …provided it actually travelled, so a tap with jitter is not a flick. */
const FLICK_MIN_PX = 24;
/** How long the pane takes to leave once the gesture commits. */
const GLIDE_MS = 200;

export type SwipePhase = 'pending' | 'engage' | 'reject';

/**
 * Rightward, and more horizontal than vertical, once past the slop. A tie counts
 * as vertical: the message list scrolls under this gesture, and a diagonal drag
 * belongs to whichever of the two the user was more clearly doing.
 */
export function decideDirection(dx: number, dy: number): SwipePhase {
	if (Math.hypot(dx, dy) < SLOP_PX) return 'pending';
	if (dx <= 0) return 'reject';
	return dx > Math.abs(dy) ? 'engage' : 'reject';
}

/** Far enough, or fast enough. `elapsedMs` spans the whole gesture. */
export function shouldCommit(dx: number, width: number, elapsedMs: number): boolean {
	if (dx <= 0) return false;
	if (dx >= Math.min(width * COMMIT_FRACTION, COMMIT_MAX_PX)) return true;
	if (dx < FLICK_MIN_PX || elapsedMs <= 0) return false;
	return dx / elapsedMs >= FLICK_VELOCITY;
}

export interface SwipeBackOptions {
	onBack: () => void;
}

/** Fields where a drag moves the caret, not the page. */
const INTERACTIVE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** Whether this element scrolls sideways under the finger itself. */
function scrollsX(el: Element): boolean {
	if (el.scrollWidth <= el.clientWidth) return false;
	const overflow = getComputedStyle(el).overflowX;
	return overflow === 'auto' || overflow === 'scroll';
}

/**
 * A touch that belongs to something else. `data-no-swipe-back` is the opt-out for
 * anything that covers the pane while living inside it — the image lightbox is
 * `fixed`, but it is still a descendant, so its events reach here.
 */
function isExcluded(target: Element | null, root: HTMLElement): boolean {
	for (let el = target; el; el = el.parentElement) {
		if (el instanceof HTMLElement && el.dataset.noSwipeBack !== undefined) return true;
		if (el.matches(INTERACTIVE)) return true;
		if (scrollsX(el)) return true;
		if (el === root) break;
	}
	return false;
}

export function swipeBack(node: HTMLElement, options: SwipeBackOptions) {
	let opts = options;
	let pointerId: number | null = null;
	let startX = 0;
	let startY = 0;
	let startedAt = 0;
	let phase: SwipePhase = 'reject';
	let dx = 0;
	let glide: ReturnType<typeof setTimeout> | null = null;

	const stillPrefers = () =>
		typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

	/** Tracking the finger is direct manipulation, so it survives reduced motion;
	 *  the eased settle afterwards is the part that does not. */
	function paint(x: number, settle: boolean) {
		node.style.transition = settle && !stillPrefers() ? `transform ${GLIDE_MS}ms ease-out` : '';
		node.style.transform = x > 0 ? `translateX(${x}px)` : '';
	}

	function clear() {
		pointerId = null;
		phase = 'reject';
		dx = 0;
	}

	function onDown(e: PointerEvent) {
		if (pointerId !== null) {
			// A second finger: a pinch or a two-handed scroll, never this gesture.
			paint(0, true);
			clear();
			return;
		}
		if (e.pointerType !== 'touch') return;
		if (isExcluded(e.target instanceof Element ? e.target : null, node)) return;
		pointerId = e.pointerId;
		startX = e.clientX;
		startY = e.clientY;
		startedAt = e.timeStamp;
		phase = 'pending';
	}

	function onMove(e: PointerEvent) {
		if (e.pointerId !== pointerId) return;
		dx = e.clientX - startX;
		if (phase === 'pending') {
			phase = decideDirection(dx, e.clientY - startY);
			// Rejected for this touch and not reconsidered: once the finger is
			// scrolling, letting it become a swipe mid-stroke is how a page lurches.
			if (phase === 'reject') return clear();
			if (phase === 'engage') node.setPointerCapture(e.pointerId);
		}
		if (phase === 'engage') paint(Math.max(0, dx), false);
	}

	function onUp(e: PointerEvent) {
		if (e.pointerId !== pointerId) return;
		const engaged = phase === 'engage';
		const travelled = dx;
		const elapsed = e.timeStamp - startedAt;
		clear();
		if (!engaged) return;
		if (!shouldCommit(travelled, node.clientWidth, elapsed)) return paint(0, true);
		if (stillPrefers()) return opts.onBack();
		// Leave with the pane still moving: navigating first would swap the page out
		// from under a gesture the user can still see mid-flight.
		paint(node.clientWidth, true);
		glide = setTimeout(opts.onBack, GLIDE_MS);
	}

	function onCancel(e: PointerEvent) {
		if (e.pointerId !== pointerId) return;
		clear();
		paint(0, true);
	}

	node.addEventListener('pointerdown', onDown);
	node.addEventListener('pointermove', onMove);
	node.addEventListener('pointerup', onUp);
	node.addEventListener('pointercancel', onCancel);

	return {
		update(next: SwipeBackOptions) {
			opts = next;
		},
		destroy() {
			if (glide) clearTimeout(glide);
			node.removeEventListener('pointerdown', onDown);
			node.removeEventListener('pointermove', onMove);
			node.removeEventListener('pointerup', onUp);
			node.removeEventListener('pointercancel', onCancel);
		}
	};
}
