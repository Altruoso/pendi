// Touch chat ergonomics, ported from syren. Two pieces:
//
// 1. `isTouch()` — true on devices with no hover (phones/tablets), where the
//    hover-only message actions are unreachable. A single shared matchMedia
//    listener (not one per bubble) drives a module-level rune.
//
// 2. The "active message row" rune — on touch, tapping a bubble reveals its
//    actions (reply / report) by setting `activeId` to that message's id;
//    tapping another bubble moves the rune, so only one row's actions are ever
//    open at once. Desktop keeps using hover and ignores this.

let _touch = $state(false);

// Wire one global listener at module load — NOT lazily inside isTouch(), because
// isTouch() is read from a $derived and mutating $state during a derived is a
// hard error (state_unsafe_mutation). Module init + the change event are both
// outside any reactive context, so writing _touch here is safe.
if (typeof window !== 'undefined' && window.matchMedia) {
	const mql = window.matchMedia('(hover: none)');
	_touch = mql.matches;
	mql.addEventListener('change', () => (_touch = mql.matches));
}

/** Reactive: true on no-hover (touch) devices. */
export function isTouch(): boolean {
	return _touch;
}

let _activeId = $state<string | null>(null);

/** The message id whose action bar is currently revealed on touch (or null). */
export function getActiveMessageRow(): { readonly value: string | null } {
	return {
		get value() {
			return _activeId;
		}
	};
}

export function setActiveMessageRow(id: string | null): void {
	_activeId = id;
}
