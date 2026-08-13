/**
 * What a failed save from the project and step editors is allowed to say.
 *
 * Fallbacks in `errorMessage`'s sense — read only when the failure carried no
 * reason worth reading. Both modals write to our own API, which authors the
 * reasons that matter here ("Only the project owner can change this.", "Those
 * dependencies would loop back on themselves, so nothing could ever start. Try
 * pointing them one way."), and those still win.
 *
 * ## Why one sentence each, and not a title plus a description
 *
 * Both editors used to raise a two-part toast: a title that named the save and a
 * description holding `e.message`. `errorMessage` ALWAYS returns a string — the
 * server's reason or the fallback — so keeping both parts prints the operation
 * twice ("Couldn't save the step." over "Couldn't save that step just now."), and
 * the one case a description earned its place, the wire text, is the case this
 * change exists to delete. One sentence, and the server's reason takes its place
 * whenever there is one.
 *
 * The step editor's old description was a guess at the reason rather than the
 * reason ("Check it doesn't depend on itself through others"), shown for every
 * failure including a dead network. The API now says that itself, in a better
 * sentence, for exactly the failure it describes — so the guess goes.
 *
 * Pure and dependency-free on purpose — `vitest.config.ts` runs without
 * SvelteKit's resolution, so the test imports this relatively.
 */
export const EDITOR_ERROR = {
	/** The project modal: creating a project, or saving edits to one. */
	saveProject: "Couldn't save that project just now.",
	/** The step modal: adding a step to a project, or saving edits to one. */
	saveStep: "Couldn't save that step just now."
} as const;
