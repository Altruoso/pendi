/**
 * What a failed invite acceptance is allowed to say.
 *
 * A fallback in `errorMessage`'s sense — read only when the failure carried no
 * reason worth reading. The API authors the ones that matter ("Invite not
 * found", "This invite is no longer open"), and those still win.
 *
 * Unlike every other fallback in this sweep, this one is NOT a toast: it is the
 * body paragraph of a whole-page state whose heading already reads "Couldn't
 * accept", and it stays on screen. So it does not repeat the heading — it spends
 * its line on what a person can do next, which is the only thing left to say
 * when a one-shot link did not work.
 *
 * "May have" is doing real work: the page cannot tell an expired link from a
 * spent one from a link for a circle somebody has since left, and inventing a
 * specific cause would be a guess dressed as a diagnosis.
 *
 * Pure and dependency-free on purpose — `vitest.config.ts` runs without
 * SvelteKit's resolution, so the test imports this relatively.
 */
export const INVITE_ERROR = {
	/** Opening an invite link while signed in. */
	accept: 'That invite link may have expired, or already been used. Ask for a fresh one.'
} as const;
