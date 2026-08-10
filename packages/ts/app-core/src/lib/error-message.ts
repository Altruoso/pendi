/**
 * The Pendi API's thrown message is WIRE text, not a sentence for a person:
 * `"Pendi API 403 Forbidden for /tracker-comparison/abc: not an accepted friend"`.
 * Only the tail is the reason, and the client already parses it out into
 * `PendiApiError.detail`.
 */
const API_PREFIX = /^Pendi API \d+ [^:]*:?\s*/;

/**
 * A string worth putting in front of a person, or `null`.
 *
 * A Nest `BadRequestException(zodError.issues)` reaches the client as a
 * SERIALIZED ARRAY, and a non-JSON error body reaches it as a truncated blob.
 * Both are machine output. Showing either is worse than showing nothing,
 * because the surface's own fallback sentence was at least written in Pendi's
 * voice — so they are rejected here and the caller's default wins.
 */
function readable(text: string | undefined): string | null {
	const t = text?.trim();
	if (!t) return null;
	if (t.startsWith('[') || t.startsWith('{')) return null;
	return t;
}

/**
 * The human-readable reason a call failed, or `fallback` when there isn't one.
 *
 * The obvious one-liner — `e instanceof Error ? e.message : fallback` — is
 * wrong in a way nothing catches: for a `PendiApiError` it puts a status code
 * and a route in front of the user. The human half lives on `.detail` (the
 * server's own `message`), and until now nothing in the app read it. Two
 * surfaces had independently grown the same hand-rolled prefix-stripping regex
 * to dig it back out, which is the shape of a missing helper.
 *
 * What it buys, concretely: a person refused for a specific, actionable reason
 * ("not an accepted friend", "that tracker belongs to someone else") gets told
 * that reason instead of "Couldn't do that just now."
 *
 * Duck-typed on `.detail` rather than `instanceof PendiApiError` on purpose: an
 * error can cross a module-registry boundary and stop matching the class while
 * still carrying the field (see `store-purchase.test.ts`, which builds one from
 * a freshly-imported registry for exactly that reason).
 *
 * @param e The caught value — anything, including a non-Error.
 * @param fallback The surface's own sentence, used whenever the error carries
 *   no reason a person would want to read.
 */
export function errorMessage(e: unknown, fallback: string): string {
	// `PendiApiError.detail` — the server's reason, already free of the prefix.
	// Checked before `instanceof Error` so an unreadable detail falls back
	// rather than leaking the same machine output back out of `.message`.
	if (typeof e === 'object' && e !== null && 'detail' in e) {
		const detail = (e as { detail?: unknown }).detail;
		if (typeof detail === 'string') return readable(detail) ?? fallback;
	}
	if (e instanceof Error) {
		return readable(e.message.replace(API_PREFIX, '')) ?? fallback;
	}
	return fallback;
}
