/**
 * An `errorMessage` fallback, read only when the failure carried no reason of
 * its own. NOT a toast: it is the body of a whole-page state whose heading
 * already reads "Couldn't accept", so it never repeats the heading and spends
 * its line on what to do next.
 *
 * "May have" is load-bearing — the page cannot tell an expired link from a spent
 * one from a link for a circle somebody has since left.
 */
export const INVITE_ERROR = {
	/** Opening an invite link while signed in. */
	accept: 'That invite link may have expired, or already been used. Ask for a fresh one.'
} as const;
