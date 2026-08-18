// Reading a CAUGHT error for what it means about the thing that was asked for,
// as opposed to what to say about it (that is `error-message.ts`, next door).
//
// One question so far, and it is the one every id-addressed store has to answer
// in its catch: **is this thing gone, or did the read fail?** The two look
// identical from inside a `catch` and must not be treated alike — a store that
// cannot tell them apart either strands a person on a spinner for something that
// will never arrive, or tells them something is gone the moment their train
// enters a tunnel.
//
// It lives in its own module, importing nothing, for two reasons. It is shared
// by the stores AND by `integrations-view.ts`, which had grown its own copy; and
// the store tests mock `./api.js` wholesale, so a predicate living beside
// `ServerRequiredError` would be replaced by the test's own re-implementation —
// which would then be the only thing the test witnessed.

/**
 * Whether a caught error is the server saying **there is no such thing here**.
 *
 * A 404, and nothing else. Pendi's API answers one for a row that was deleted,
 * for a row the caller was never in, and for one whose membership has lapsed —
 * deliberately the same answer for all three, because an endpoint that
 * distinguished them would be an oracle for guessing ids (see
 * `media-comparisons.service.ts`'s `loadForMember`, which spells this out). A
 * caller cannot tell those apart and should not try: for the person reading the
 * page they have one meaning, and one sentence.
 *
 * **Every other failure is a FAILURE and must not come through here.** Offline,
 * a 5xx, a timeout, a proxy's interstitial, a parse error on a good response —
 * none of them says anything about whether the thing exists, and a store that
 * cached "gone" for any of them would tell somebody their comparison had ended
 * because their train went into a tunnel. Those stay uncached so a later read
 * retries.
 *
 * Duck-typed on `.status` rather than `instanceof PendiApiError`, for the reason
 * `error-message.ts` spells out at `statusOf`: an error can cross a
 * module-registry or realm boundary and stop matching the class while still
 * carrying the field, and a check keyed on an identity that did not survive the
 * trip is a check that never fires. The field is unambiguous — of everything
 * that reaches these catches, only a response-borne error carries a numeric
 * `status` at all, and only the client's own `PendiApiError` carries 404.
 */
export function isGone(err: unknown): boolean {
	return typeof err === 'object' && err !== null && (err as { status?: unknown }).status === 404;
}
