/**
 * Shared on-screen-keyboard state.
 *
 * One writer (the native shell's viewport tracker, `$lib/keyboard.ts` — the only
 * place that can measure a webview keyboard) and many readers, so the chrome can
 * react to the keyboard without every shell re-deriving it. Stays `false`
 * everywhere nothing tracks it (web today), which is exactly the pre-existing
 * behaviour.
 *
 * `height` is the keyboard's TRUE occlusion — how much of the window it covers —
 * measured independently of whether WebKit chose to shrink the layout viewport or
 * to pan the page under it. That distinction matters: `--kb-inset-bottom` (the CSS
 * var bottom-pinned UI pads by) is the distance from the LAYOUT viewport's bottom
 * to the VISIBLE bottom, which collapses to 0 in the panned case even though a
 * keyboard is very much on screen. Deciding "is the keyboard up?" off that var
 * therefore gets it wrong exactly when it matters, so it is decided off `height`.
 */
class KeyboardState {
	/** Whether an on-screen keyboard is currently covering part of the window. */
	open = $state(false);
	/** Its occluded height in CSS px (0 when closed). */
	height = $state(0);

	set(open: boolean, height: number) {
		this.open = open;
		this.height = height;
	}
}

export const keyboard = new KeyboardState();
