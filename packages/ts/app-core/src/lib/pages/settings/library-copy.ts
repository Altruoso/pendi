/**
 * What a failed Library action is allowed to say.
 *
 * Fallbacks in `errorMessage`'s sense — read only when the failure carried no
 * reason worth reading. The Library talks to our own API, which authors plenty
 * of reasons a person can act on ("That shortcode is already taken", "Image must
 * be 2 MB or smaller", "Unsupported file type"), and those still win. What used
 * to reach the screen alongside them was `e.message`, i.e.
 * `"Pendi API 413 Payload Too Large for /library: …"` — status line and route
 * included.
 *
 * Two of the three land in an inline slot rather than a toast (`error` under the
 * upload form, `mediaError` under the Showcase row), so they sit on screen until
 * the next attempt instead of passing. That is why each names its own half of
 * the page: "add to your library" and "add to your Showcase" are two different
 * uploads with two different size limits, and a person staring at the wrong one
 * has no way to tell.
 *
 * Pure and dependency-free on purpose — `vitest.config.ts` runs without
 * SvelteKit's resolution, so the test imports this relatively.
 */
export const LIBRARY_ERROR = {
	/** The emoji / sticker / gif upload form. */
	addItem: "Couldn't add that to your library just now.",
	/** "Export" on a saved item — a tree becomes a .glb, everything else its bytes. */
	exportItem: "Couldn't export that just now.",
	/** The Showcase media upload (full-fidelity image or video for the widget). */
	addShowcaseMedia: "Couldn't add that to your Showcase just now."
} as const;
