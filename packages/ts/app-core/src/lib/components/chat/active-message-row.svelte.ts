// Touch chat ergonomics. Where there is no hover the hover-only message actions
// are unreachable, so tapping a bubble reveals its actions by putting that
// message's id in `activeId` — one row's actions open at a time. Desktop keeps
// using hover and ignores all of this. One shared matchMedia listener, not one per
// bubble.

let _touch = $state(false);

// Wired at module load, NOT lazily inside isTouch(): that is read from a
// `$derived`, and mutating `$state` during a derived is a hard error
// (state_unsafe_mutation). Module init and the change event are both outside any
// reactive context.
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
