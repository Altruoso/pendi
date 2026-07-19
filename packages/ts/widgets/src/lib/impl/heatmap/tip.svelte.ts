// Shared hover/tap tooltip state for the tracker charts (heatmap, histogram, line).
// One factory so all three behave identically across devices: pointer devices show
// the tip on hover and let it follow the cursor; touch devices show it on tap and
// auto-dismiss after a moment. The position is stored RELATIVE to the chart's own
// wrapper element, so the bubble component can clamp itself inside the chart.

export interface TipData {
	x: number;
	y: number;
	value: string;
	date: string;
}

export function createTip() {
	let data = $state<TipData | null>(null);
	let timer: ReturnType<typeof setTimeout> | undefined;

	function at(e: PointerEvent, el: HTMLElement | null, value: string, date: string) {
		if (!el) return;
		const r = el.getBoundingClientRect();
		data = { x: e.clientX - r.left, y: e.clientY - r.top, value, date };
		// Touch has no "leave" — dismiss it on a timer so it never gets stuck.
		if (e.pointerType === 'touch') {
			clearTimeout(timer);
			timer = setTimeout(() => (data = null), 2500);
		}
	}

	return {
		get data() {
			return data;
		},
		/** Pointer hover in (mouse/pen only). */
		enter(e: PointerEvent, el: HTMLElement | null, value: string, date: string) {
			if (e.pointerType !== 'touch') at(e, el, value, date);
		},
		/** Follow the cursor while hovering (mouse/pen only). */
		move(e: PointerEvent, el: HTMLElement | null, value: string, date: string) {
			if (e.pointerType !== 'touch' && data) at(e, el, value, date);
		},
		/** Tap (touch only) — shows the tip and auto-dismisses it. */
		tap(e: PointerEvent, el: HTMLElement | null, value: string, date: string) {
			if (e.pointerType === 'touch') at(e, el, value, date);
		},
		/** Pointer out (mouse/pen only). */
		leave(e: PointerEvent) {
			if (e.pointerType !== 'touch') data = null;
		},
		clear() {
			clearTimeout(timer);
			data = null;
		}
	};
}
