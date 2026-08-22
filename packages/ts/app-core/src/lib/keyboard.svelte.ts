/**
 * Shared on-screen-keyboard state: one writer (the native shell's viewport
 * tracker, `$lib/keyboard.ts` — the only place that can measure a webview
 * keyboard) and many readers. Stays `false` wherever nothing tracks it (web).
 *
 * **This, not `--kb-inset-bottom`, is how anything decides "is the keyboard
 * up".** That var is the distance from the LAYOUT viewport's bottom to the
 * visible bottom, so WebKit's panned case collapses it to 0 with a keyboard very
 * much on screen; `height` is the true occlusion and is measured either way.
 */
class KeyboardState {
	open = $state(false);
	/** Its occluded height in CSS px (0 when closed). */
	height = $state(0);

	set(open: boolean, height: number) {
		this.open = open;
		this.height = height;
	}
}

export const keyboard = new KeyboardState();
