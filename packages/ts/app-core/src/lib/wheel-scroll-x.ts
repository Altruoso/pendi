/**
 * Let a horizontal rail scroll with a plain vertical mouse wheel: a desktop with
 * a wheel and no trackpad has no other way into an `overflow-x-auto` strip whose
 * scrollbar is hidden. The event is consumed ONLY when the rail can actually move
 * that way, so at either end the page scrolls normally, and real horizontal
 * gestures are left alone.
 */
export function wheelScrollX(node: HTMLElement) {
	const onWheel = (e: WheelEvent) => {
		if (Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return; // a real x-gesture
		const max = node.scrollWidth - node.clientWidth;
		if (max <= 0) return; // nothing overflows
		const next = Math.max(0, Math.min(max, node.scrollLeft + e.deltaY));
		if (next === node.scrollLeft) return; // at an end: let the page take it
		e.preventDefault();
		node.scrollLeft = next;
	};
	node.addEventListener('wheel', onWheel, { passive: false });
	return {
		destroy() {
			node.removeEventListener('wheel', onWheel);
		}
	};
}
