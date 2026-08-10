/**
 * What a failed journal attachment is allowed to say.
 *
 * Fallbacks in `errorMessage`'s sense — read only when the failure carried no
 * reason worth reading. The upload goes to our own API, which authors the ones
 * worth keeping ("File is too large", "Unsupported file type"); those still win.
 * What used to sit beside them was `e.message`, i.e.
 * `"Pendi API 415 Unsupported Media Type for /library: …"`.
 *
 * Two sentences rather than one, for two acts that were sharing "Couldn't add
 * that file.": the toolbar's Add drops a new file into the entry, and a chip's
 * Replace swaps the file inside a block that is already there. Told "couldn't
 * add", a person who pressed Replace looks for a file that was never being
 * added — and the block they were replacing is still sitting there, unchanged
 * and unmentioned.
 *
 * Pure and dependency-free on purpose — `vitest.config.ts` runs without
 * SvelteKit's resolution, so the test imports this relatively.
 */
export const JOURNAL_ERROR = {
	/** The toolbar's Add — a new image or video into the entry. */
	attachFile: "Couldn't add that file to your entry just now.",
	/** Replace on an existing media chip — the block stays, its file swaps. */
	replaceFile: "Couldn't swap that file just now."
} as const;
