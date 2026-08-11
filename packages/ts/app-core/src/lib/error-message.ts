/**
 * The Pendi API's thrown message is WIRE text, not a sentence for a person:
 * `"Pendi API 403 Forbidden for /messages/dm: You can only message accepted friends"`.
 * Only the tail is the reason, and the client already parses it out into
 * `PendiApiError.detail`.
 */
const API_PREFIX = /^Pendi API \d+ [^:]*:?\s*/;

/**
 * HTTP reason phrases — the status line spelled in English, and the WHOLE body
 * message a NO-ARGUMENT Nest exception sends. `auth.guard.ts` throws
 * `new UnauthorizedException()` and `adult.guard.ts` throws
 * `new ForbiddenException()`, so `detail` arrives as the bare word
 * "Unauthorized" or "Forbidden"; a proxy in front of the API writes the same
 * words for the same statuses. None of them is a sentence anybody wrote for
 * this refusal — they are the status code read aloud — and any of them in a
 * toast is colder than the surface's own fallback.
 *
 * Matched case-insensitively against the whole trimmed string (Nest spells the
 * 500 one "Internal server error" and the others in title case), so a real
 * reason that merely CONTAINS one of these words is untouched.
 */
const STATUS_PHRASES = new Set([
	'bad request',
	'unauthorized',
	'payment required',
	'forbidden',
	'not found',
	'method not allowed',
	'not acceptable',
	'request timeout',
	'conflict',
	'gone',
	'precondition failed',
	'payload too large',
	'content too large',
	'unsupported media type',
	'unprocessable entity',
	'unprocessable content',
	'too many requests',
	'internal server error',
	'not implemented',
	'bad gateway',
	'service unavailable',
	'gateway timeout',
	'http version not supported'
]);

/**
 * A token that begins with `/` — a URL path. No sentence in Pendi's voice
 * contains one; a web framework's own 404 always does.
 *
 * This app installs no exception filter (`main.ts` sets a global prefix and
 * nothing else), so an unmatched route is answered by Nest's built-in handler:
 * `throw new NotFoundException(\`Cannot ${method} ${url}\`)`, where `url` is
 * Express's `originalUrl` — the `/api` prefix and the query string included. The
 * client parses that JSON body and sets `detail` to
 * `"Cannot GET /api/tracker-comparison/c1"`, which opens with a letter, is not a
 * status phrase, and arrived with a 404. Every other rule here waves it through.
 *
 * It is not a hypothetical shape: a web deploy or a store binary one version
 * ahead of the API it talks to calls routes that do not exist yet — the normal
 * state of a rollout for a few minutes, and of a self-hosted API for much
 * longer. The status line is not the only wire detail worth refusing; the route
 * is the other, and this is the rule that makes the promise true.
 *
 * Anchored at a token boundary so it means "a path", not "a slash": the API's
 * own "from/to must be YYYY-MM-DD" and a tail like "…a working RSS/Atom feed"
 * keep their slash mid-word and pass. Checked across the whole corpus — exactly
 * one authored message contains a slash, and it is that one.
 */
const PATH_TOKEN = /(?:^|\s)\//;

/**
 * Error names the JS RUNTIME authors, never our product. A failed `fetch`
 * throws `TypeError("Failed to fetch")` and the client does not wrap it; an
 * aborted one throws a `DOMException` named `AbortError` ("The operation was
 * aborted."); a bug in our own code throws a `TypeError` or a `ReferenceError`
 * naming a variable the user has never heard of. Each describes the machine
 * rather than the request, so the surface's own sentence wins.
 *
 * Keyed on `.name` rather than `instanceof`, for the same reason `.detail` is
 * duck-typed below: a name survives the realm and module-registry boundaries a
 * class identity does not, and `DOMException` is not a global everywhere this
 * package runs.
 */
const RUNTIME_ERROR_NAMES = new Set([
	'TypeError',
	'RangeError',
	'ReferenceError',
	'SyntaxError',
	'EvalError',
	'URIError',
	'AggregateError',
	// DOMException's own names, as thrown by fetch and by abort signals.
	'AbortError',
	'TimeoutError',
	'NetworkError',
	'SecurityError',
	'NotAllowedError',
	'InvalidStateError',
	'QuotaExceededError'
]);

/**
 * A string worth putting in front of a person, or `null`.
 *
 * A WHITELIST, deliberately: text passes only by looking like a sentence
 * somebody wrote, because the ways a failed call can hand us machine output are
 * open-ended and the ways it can hand us prose are not. Four rules:
 *
 *  1. **It opens with a letter or a digit.** That one shape test stops every
 *     serialized body at once: a validation array (`[{"code":…`), an object
 *     body (`{"statusCode":…`), and the interstitial HTML that Cloudflare
 *     returns for a 5xx in front of pendi.io (`<!DOCTYPE html>…`, which the
 *     client copies into the message 300 characters at a time) all open with
 *     punctuation. Every hand-written exception message in the API opens with a
 *     letter, so the rule costs the real corpus nothing — checked across all 130
 *     of them, along with rules 2 and 3.
 *
 *     The digit stays admitted on purpose. Nothing in the corpus opens with one
 *     today, but "3 photos could not be saved" is an ordinary thing to write and
 *     five tracks are about to write messages. The digit-leading machine strings
 *     worth fearing — Go's `404 page not found`, a bare `502 Bad Gateway` — are
 *     all PLAIN-TEXT bodies, and {@link errorMessage} refuses those by where
 *     they came from rather than by how they start, which is the stronger test:
 *     it holds for `error code: 1015` too, and that one opens with a letter.
 *  2. **It does not name a route** — see {@link PATH_TOKEN}. This is what stops
 *     our own framework's 404, the one body that satisfies every other rule.
 *  3. **It is not a status phrase** — see {@link STATUS_PHRASES}. No authored
 *     message in the API is one.
 *  4. **The response was not a 5xx.** A server-side failure has no reason a
 *     person can act on, and the text arriving with one is as likely to have
 *     been written by a proxy as by us. This does also refuse the few reasons
 *     the API itself authors at 503 ("Uploads are not available"); the caller's
 *     own sentence says as much in Pendi's voice, and the trade closes the
 *     interstitial hole for good rather than one status at a time.
 *
 * A caller passing no `status` (an ordinary `Error`, which carries none) gets
 * rules 1 to 3.
 */
function readable(text: string | undefined, status?: number): string | null {
	const t = text?.trim();
	if (!t) return null;
	if (!/^[\p{L}\p{N}]/u.test(t)) return null;
	if (PATH_TOKEN.test(t)) return null;
	if (STATUS_PHRASES.has(t.toLowerCase())) return null;
	if (status !== undefined && status >= 500) return null;
	return t;
}

/** `PendiApiError.status`, duck-typed for the same reason `.detail` is. */
function statusOf(e: unknown): number | undefined {
	if (typeof e === 'object' && e !== null && 'status' in e) {
		const s = (e as { status?: unknown }).status;
		if (typeof s === 'number') return s;
	}
	return undefined;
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
 * ("You can only message accepted friends", "Pick one of your own trackers for
 * this.") gets told that reason instead of "Couldn't do that just now."
 *
 * What it refuses is the other half of the job, and it is a whitelist rather
 * than a list of known-bad strings: see {@link readable} for the shape a
 * sentence has to have, and {@link RUNTIME_ERROR_NAMES} for the errors the
 * platform wrote rather than us. One refusal is not about shape at all — a
 * response-borne error with no `detail` has only a raw body slice left in its
 * message, which the branch below explains. Anything that fails any of those
 * never reaches a person — the caller's own sentence does.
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
	const status = statusOf(e);
	// `PendiApiError.detail` — the server's reason, already free of the prefix.
	// Checked before `instanceof Error` so an unreadable detail falls back
	// rather than leaking the same machine output back out of `.message`.
	if (typeof e === 'object' && e !== null && 'detail' in e) {
		const detail = (e as { detail?: unknown }).detail;
		if (typeof detail === 'string') return readable(detail, status) ?? fallback;
	}
	if (e instanceof Error) {
		if (RUNTIME_ERROR_NAMES.has(e.name)) return fallback;
		// Reaching here WITH a status means the error came from a response and
		// still carries no string `detail` — and the client leaves `detail` unset
		// only when the body handed it no `message` to read: a body that wasn't
		// JSON, JSON without the field, or no body at all. In the first two it puts
		// the body's own first 300 characters in the message instead (`apiError`),
		// and the third leaves the tail empty. So the tail here is a raw body slice
		// by CONSTRUCTION, not by guess, and refusing the branch wholesale keeps us
		// out of the business of recognising each proxy's dialect one at a time:
		// Cloudflare's `error code: 1015` on a 429 opens with a letter, Go's
		// `404 page not found` with a digit, and neither is a status phrase.
		//
		// This is also why `PendiAiError` — a status with no `detail` — falls back
		// here. That is the right answer, not a casualty: every surface branches on
		// it by class first and writes copy pointing at the manual path, which a
		// generic toast of the server's sentence would quietly bypass.
		//
		// A rethrown or cross-realm `Error` carries no status, so the case this
		// branch exists for — wire text that lost its class — still gets read.
		if (status !== undefined) return fallback;
		return readable(e.message.replace(API_PREFIX, '')) ?? fallback;
	}
	return fallback;
}
