/** The wire prefix on a thrown message — `"Pendi API 403 Forbidden for
 *  /messages/dm: …"`. Only the tail is a reason for a person. */
const API_PREFIX = /^Pendi API \d+ [^:]*:?\s*/;

/**
 * HTTP reason phrases — the status code read aloud, and the whole body message a
 * no-argument Nest exception sends (`new ForbiddenException()` arrives as the bare
 * word "Forbidden"). Matched lower-cased against the WHOLE trimmed string, so a
 * real reason merely containing one of these words is untouched.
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
 * A token that begins with `/` — a URL path. This is what stops Nest's own
 * unmatched-route 404 (`"Cannot GET /api/tracker-comparison/c1"`), the one body
 * that passes every other rule here. Anchored at a token boundary so it means "a
 * path" and not "a slash": "from/to must be YYYY-MM-DD" keeps its slash mid-word
 * and passes.
 */
const PATH_TOKEN = /(?:^|\s)\//;

/**
 * Error names the JS RUNTIME authors, never our product. Keyed on `.name` rather
 * than `instanceof`, for the same reason `.detail` is duck-typed below: a name
 * survives the realm and module-registry boundaries a class identity does not, and
 * `DOMException` is not a global everywhere this package runs.
 */
const RUNTIME_ERROR_NAMES = new Set([
	'TypeError',
	'RangeError',
	'ReferenceError',
	'SyntaxError',
	'EvalError',
	'URIError',
	'AggregateError',
	// DOMException's own names.
	'AbortError',
	'TimeoutError',
	'NetworkError',
	'SecurityError',
	'NotAllowedError',
	'InvalidStateError',
	'QuotaExceededError'
]);

/**
 * A string worth putting in front of a person, or `null`. A WHITELIST: the ways a
 * failed call can hand us machine output are open-ended and the ways it can hand
 * us prose are not.
 *
 * The leading letter-or-digit test stops every serialized body at once — a
 * validation array, a JSON object body and Cloudflare's 5xx interstitial all open
 * with punctuation. The 5xx rule deliberately also refuses the few reasons the API
 * authors at 503 ("Uploads are not available"): the caller's own sentence says as
 * much in Pendi's voice, and the trade closes the interstitial hole for good rather
 * than one status at a time. A caller passing no `status` gets the first three
 * rules.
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
 * **Not `e instanceof Error ? e.message : fallback`** — for a `PendiApiError` that
 * puts a status code and a route in front of the user, and the human half lives on
 * `.detail`. Duck-typed on that field rather than `instanceof PendiApiError`: an
 * error can cross a module-registry boundary and stop matching the class while
 * still carrying the field (see `store-purchase.test.ts`).
 */
export function errorMessage(e: unknown, fallback: string): string {
	const status = statusOf(e);
	// Before `instanceof Error`, so an unreadable detail falls back rather than
	// leaking the same machine output back out of `.message`.
	if (typeof e === 'object' && e !== null && 'detail' in e) {
		const detail = (e as { detail?: unknown }).detail;
		if (typeof detail === 'string') return readable(detail, status) ?? fallback;
	}
	if (e instanceof Error) {
		if (RUNTIME_ERROR_NAMES.has(e.name)) return fallback;
		// A status with no string `detail` means the client found no `message` in the
		// body and put the body's first 300 characters in `.message` instead, so the
		// tail here is a raw body slice by CONSTRUCTION. Refusing wholesale keeps us
		// out of recognising each proxy's dialect: Cloudflare's `error code: 1015`
		// opens with a letter, Go's `404 page not found` with a digit, and neither is
		// a status phrase. `PendiAiError` falls back here too, deliberately — its
		// surfaces branch on the class and point at the manual path.
		if (status !== undefined) return fallback;
		return readable(e.message.replace(API_PREFIX, '')) ?? fallback;
	}
	return fallback;
}
