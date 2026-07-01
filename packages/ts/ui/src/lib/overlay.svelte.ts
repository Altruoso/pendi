// Shared "is a modal-ish overlay open" state.
//
// A floating bottom surface (the nav pill) and a bottom sheet fight over the same
// screen edge: the fixed, z-50 pill floats OVER an open sheet and clips its footer.
// Rather than pad every sheet around the pill, containers hide the pill while a
// sheet is up. This store is the neutral hand-off between the two: the sheet
// DECLARES that it is open (`push()`), and the container DECIDES what to do about
// it (read `overlay.open`, suppress the pill). The pill itself stays dumb — it
// never learns that sheets exist.
//
// A counter, not a boolean, so stacked or overlapping sheets don't clear the state
// the moment the first one closes. Lives in @pendi/ui so the shared ResponsiveModal
// (writer) and the app shell (reader) can both reach it without an import cycle.
class OverlayState {
	#count = $state(0);

	/** True while at least one overlay (sheet / dialog) is open. */
	get open(): boolean {
		return this.#count > 0;
	}

	/** Declare an overlay open. Returns a disposer that declares it closed again;
	 *  pair every `push()` with its returned close (an `$effect` cleanup is ideal).
	 *  Idempotent per call — calling the disposer twice is a no-op. */
	push(): () => void {
		this.#count++;
		let released = false;
		return () => {
			if (released) return;
			released = true;
			this.#count = Math.max(0, this.#count - 1);
		};
	}
}

export const overlay = new OverlayState();
