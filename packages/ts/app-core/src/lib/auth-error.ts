/**
 * The shape every rejection from the auth store carries, and the one place that
 * builds it.
 *
 * ## What was missing
 *
 * Twenty of the store's twenty-one throw sites rejected with a bare
 * `new Error(error.message ?? …)`. That throws away the two fields Better Auth
 * actually hands back — the HTTP `status` and the machine `code` — and it is the
 * same pair `PendiApiError` carries for every other call in the app.
 * {@link errorMessage} reads a caught value's `.status` and `.detail` by DUCK
 * TYPE rather than by class, precisely so an error can come from anywhere and
 * still be read; the auth store was the one producer in the app not filling them
 * in, so its errors reached that helper as anonymous `Error`s and only its shape
 * rules could apply. Rule 4 — *no text that arrived with a 5xx* — had nothing to
 * test against, so a gateway's or a self-hosted API's JSON `message` on a 502 was
 * shown verbatim.
 *
 * The twenty-first is `login()`, which already attached `status` and `code` —
 * just not `detail`. It is the exception to everything below, and it is stated
 * rather than glossed over, because a proof that overstates its own premise is
 * weaker than one that names its exceptions.
 *
 * Filling the fields in is therefore not a new convention: it is the auth store
 * finally speaking the one this codebase already had.
 *
 * ## The invariant that makes this safe
 *
 * `detail` is **always set to exactly the string that is in `message`**. That is
 * what makes the change provably non-disclosing rather than merely intended to
 * be. `errorMessage` reads `detail` first, so the text it now considers is the
 * same text it considered before, run through the same rules 1–3 (opens with a
 * letter or digit, names no route, is not a status phrase) — plus rule 4, which
 * it could not reach before. For those twenty sites the set of strings that can
 * reach a person is therefore a strict SUBSET of the set that could reach one
 * before: nothing new becomes visible, and 5xx-borne text stops being.
 *
 * ## The two places that is NOT the whole story
 *
 * Both are deliberate, both are argued, and both are pinned in
 * `auth-error.test.ts` rather than left as prose.
 *
 * 1. **`login()` widens rather than narrows.** Carrying a status but no `detail`
 *    put it on `errorMessage`'s "response-borne with nothing to say" branch,
 *    which returns the caller's fallback for every status. Adding `detail` moves
 *    it onto the ordinary branch, so a 4xx reason can now pass where nothing
 *    could before. Not a disclosure: no surface routes a login rejection through
 *    `errorMessage` (`login.svelte` reads `status`/`code` and writes its own
 *    deliberately ambiguous sentence, touching neither `message` nor `detail`),
 *    and the newly-passable strings carry no enumeration signal in any case —
 *    sign-in answers `INVALID_EMAIL_OR_PASSWORD` at 401 for an unknown address
 *    and a wrong password alike.
 * 2. **The subset argument assumes no auth string opens with the API prefix.**
 *    The old statusless path ran `message.replace(API_PREFIX, …)` before the
 *    shape rules; the `detail` path does not strip. So a string beginning
 *    `"Pendi API 400 x: {…}"` would now be judged whole where its stripped tail
 *    was judged before, and could pass where it once failed. Unreachable rather
 *    than handled: that prefix is constructed by `@pendi/client` when it wraps a
 *    response, and nothing on an auth path goes through it — Better Auth writes
 *    its own corpus, the two raw-`fetch` routes read a Nest-authored
 *    `body.message`, and the rest is hardcoded copy in this repo. Recorded so the
 *    "always" is known to rest on that fact rather than on nothing.
 *
 * The one place a string is deliberately SUBSTITUTED rather than passed through
 * is {@link signupReason}, and its disclosure is argued where it stands.
 *
 * ## Why this is a module and not four lines in the store
 *
 * `auth.svelte.ts` is a `.svelte.ts` file built on runes, and this package's
 * `vitest.config.ts` is deliberately plugin-free — importing the store from a
 * test would not compile. So the part worth testing lives here, in a module with
 * no imports at all, exactly as `account-copy.ts` and `projects-copy.ts` do for
 * their surfaces. What a test here CANNOT prove is that the store calls it at
 * every throw site; that is what `check` and review are for.
 */

/**
 * An auth-store rejection.
 *
 * The three optional fields mirror `PendiApiError` field for field (`status`,
 * `code`, `detail`) so a catch block cannot tell — and does not need to tell —
 * whether a failure came back through Better Auth or through the Pendi client.
 *
 * `code` is Better Auth's own `BASE_ERROR_CODES` key (`EMAIL_NOT_VERIFIED`,
 * `SESSION_NOT_FRESH`, …). It is provenance for a caller that wants to branch,
 * never something to render: `login.svelte` reads it to choose between "verify
 * your email" and its deliberately vague "That email and password don't match."
 */
export interface AuthError extends Error {
	/** HTTP status of the failed response, when the call reached a server. */
	status?: number;
	/** Better Auth's machine-readable code, for callers that branch on it. */
	code?: string;
	/** The human half — always identical to `message`. See the module note. */
	detail?: string;
}

/**
 * Build the error an auth-store method rejects with.
 *
 * `message` is the sentence the store has already chosen — this function never
 * picks one, so every decision about what a person reads stays visible at the
 * call site instead of hiding in here.
 *
 * `provenance` is passed the Better Auth error object as-is (it structurally
 * carries `status` and `code`), or a hand-built pair for the two routes that
 * talk to the Pendi API with a raw `fetch`. Absent for a failure that never
 * reached a server, which is the honest answer: `errorMessage` treats "no
 * status" as "not response-borne", and inventing one would be a lie that its
 * rule 4 would then act on.
 */
export function authError(
	message: string,
	provenance?: { status?: number; code?: string }
): AuthError {
	const e = new Error(message) as AuthError;
	// The invariant. Set unconditionally — including when no status came with it
	// — so there is exactly one rule to state and to check, rather than a field
	// whose presence depends on how the call happened to fail.
	e.detail = message;
	if (provenance?.status !== undefined) e.status = provenance.status;
	if (provenance?.code !== undefined) e.code = provenance.code;
	return e;
}

/**
 * What signup says when the address is already registered.
 *
 * Better Auth's own string is "User already exists. Use another email." — which
 * is not merely cold, it is *wrong advice*. The person in front of it is almost
 * always a returning owner: Pendi's onboarding is build-first, so someone who
 * signed up months ago and forgot walks the whole wizard again and signs up with
 * the address they already have. Telling them to pick a different email sends
 * them to a second account they do not want, away from the one holding their
 * data. The API agrees and says so already: `duplicate-signup-notice.plugin.ts`
 * mails that very address "You already have a Pendi account" with a log-in
 * button. This sentence is the screen finally saying what the email says.
 *
 * ## Why this discloses nothing new
 *
 * Naming an existing account IS an enumeration disclosure, so the bar is that it
 * discloses no MORE than today, and it does not — the fact asserted is identical
 * ("this address has an account"), only the wording and the next step change.
 * Concretely, which of the two happens is a deploy-time choice made server-side,
 * and this sentence is disclosure-neutral under both:
 *
 * - **`requireEmailVerification: true`** — Better Auth returns a *synthetic
 *   user* on a fresh id and no error at all, its own anti-enumeration defense
 *   (`sign-up.mjs`: `shouldReturnGenericDuplicateResponse`). No code arrives,
 *   this branch never runs, and the response stays byte-identical to a fresh
 *   signup. The oracle is closed by the server and nothing here reopens it.
 * - **`requireEmailVerification: false`** — Better Auth throws
 *   `USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL` (422), whose message already reaches
 *   the signup form today. The fact is disclosed either way; only the voice
 *   changes.
 *
 * Which of the two a deploy gets is worth being exact about, because the
 * generous reading — "the remap is what signup says now" — is wrong in the
 * environment that matters. `false` is the FACTORY default (`better-auth.ts`:
 * `deps.requireEmailVerification ?? false`) and what a dev box runs;
 * `auth.module.ts` turns it ON whenever `NODE_ENV === 'production'`. So in
 * production this function is never reached for a duplicate address — the
 * server has already answered 200 with a synthetic user — and the sentence
 * below is what non-production deploys show.
 *
 * Both `USER_ALREADY_EXISTS` keys are matched, and WHICH of them actually fires
 * is the trap. Both catalogs (`@better-auth/core`'s base codes and the admin
 * plugin's) define both keys, but in 1.6.15 nothing throws the short one:
 * `sign-up.mjs` and the admin plugin's create-user route both throw
 * `_USE_ANOTHER_EMAIL`.
 * Matching only `USER_ALREADY_EXISTS` — the obvious reading of the name, and the
 * key a `startsWith` would seem to cover — would therefore be dead code on every
 * path that actually fires. It stays in the set anyway because the short key is
 * live vocabulary a future version can start throwing, and a `Set` costs one
 * line to be right about both.
 *
 * @param error Better Auth's `{ error }` result, or null/undefined.
 * @param fallback The store's sentence when the library named no reason.
 */
export function signupReason(
	error: { code?: string; message?: string } | null | undefined,
	fallback: string
): string {
	if (error?.code && ALREADY_REGISTERED_CODES.has(error.code)) return ALREADY_REGISTERED;
	return error?.message ?? fallback;
}

/** The sentence {@link signupReason} substitutes. Exported so a test can name it. */
export const ALREADY_REGISTERED = 'That email already has a Pendi account — log in instead.';

/**
 * Every `BASE_ERROR_CODES` key that means "this address is taken". A set rather
 * than an `||` chain because the list is data: a Better Auth upgrade adding a
 * third spelling should be one line here, not a new branch.
 */
const ALREADY_REGISTERED_CODES = new Set([
	'USER_ALREADY_EXISTS',
	'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL'
]);
