// Reading a CAUGHT error for what it means about the thing that was asked for,
// as opposed to what to say about it (that is `error-message.ts`, next door).
//
// Its own module, importing nothing, because the store tests mock `./api.js`
// wholesale: a predicate living beside `ServerRequiredError` would be replaced by
// the test's own re-implementation, which would then be the only thing the test
// witnessed.

/**
 * Whether a caught error is the server saying **there is no such thing here**.
 *
 * A 404, and nothing else. The API answers one for a row that was deleted, for a
 * row the caller was never in, and for one whose membership has lapsed —
 * deliberately the same answer for all three, because an endpoint that
 * distinguished them would be an oracle for guessing ids (see
 * `media-comparisons.service.ts`'s `loadForMember`).
 *
 * **Every other failure is a FAILURE and must not come through here.** Offline, a
 * 5xx, a timeout, a proxy's interstitial and a parse error say nothing about
 * whether the thing exists, and a store that cached "gone" for one of them would
 * tell somebody their comparison had ended because their train went into a
 * tunnel.
 *
 * Duck-typed on `.status` rather than `instanceof PendiApiError`, for the reason
 * `error-message.ts` gives at `statusOf`: an error can cross a module-registry or
 * realm boundary and stop matching the class while still carrying the field.
 */
export function isGone(err: unknown): boolean {
	return typeof err === 'object' && err !== null && (err as { status?: unknown }).status === 404;
}
