/**
 * The shape every rejection from the auth store carries, and the one place that
 * builds it.
 *
 * **`detail` is always set to exactly the string that is in `message`.** That is
 * the invariant the rest rests on: {@link errorMessage} reads a caught value's
 * `.status` and `.detail` by DUCK TYPE rather than by class, so filling them in
 * puts an auth failure through the same shape rules as every other call —
 * including the one about text that arrived with a 5xx, which has nothing to test
 * against without a status. `auth-error.test.ts` pins that, and the two places it
 * is not the whole story.
 *
 * A module rather than four lines in the store, because `auth.svelte.ts` is a
 * `.svelte.ts` file built on runes and this package's `vitest.config.ts` is
 * deliberately plugin-free, so a test could not import it. What a test here
 * CANNOT prove is that the store calls this at every throw site.
 */

/**
 * An auth-store rejection, mirroring `PendiApiError` field for field so a catch
 * block cannot tell — and does not need to tell — whether a failure came back
 * through Better Auth or through the Pendi client.
 */
export interface AuthError extends Error {
	/** HTTP status of the failed response, when the call reached a server. */
	status?: number;
	/** Better Auth's `BASE_ERROR_CODES` key — provenance for a caller that wants
	 *  to branch, never something to render. */
	code?: string;
	/** The human half — always identical to `message`. See the module note. */
	detail?: string;
}

/**
 * Build the error an auth-store method rejects with. `message` is the sentence
 * the store has already chosen; this never picks one.
 *
 * `provenance` is the Better Auth error object as-is, or a hand-built pair for
 * the two routes that talk to the Pendi API with a raw `fetch`. ABSENT for a
 * failure that never reached a server: `errorMessage` reads "no status" as "not
 * response-borne", so inventing one is a lie its 5xx rule would then act on.
 */
export function authError(
	message: string,
	provenance?: { status?: number; code?: string }
): AuthError {
	const e = new Error(message) as AuthError;
	// Set unconditionally, status or not, so the invariant is one rule rather
	// than a field whose presence depends on how the call happened to fail.
	e.detail = message;
	if (provenance?.status !== undefined) e.status = provenance.status;
	if (provenance?.code !== undefined) e.code = provenance.code;
	return e;
}

/**
 * What signup says when the address is already registered.
 *
 * Better Auth's own string — "User already exists. Use another email." — is
 * *wrong advice*: Pendi's onboarding is build-first, so the person reading it is
 * almost always a returning owner, and a second account is the one place they do
 * not want to be sent. Naming an existing account IS an enumeration disclosure,
 * so the bar is that this discloses no MORE than the library's own string did,
 * and `auth-error.test.ts` pins that it does not. It is unreachable in
 * production, where `requireEmailVerification` is on and the server answers a
 * duplicate with a synthetic user and no error at all.
 *
 * Both `USER_ALREADY_EXISTS` keys are matched and WHICH of them fires is the
 * trap: in 1.6.15 nothing throws the short one — `sign-up.mjs` and the admin
 * plugin's create-user route both throw `_USE_ANOTHER_EMAIL` — so matching only
 * the obvious reading of the name is dead code on every live path. The short key
 * stays in the set because it is vocabulary a future version can start throwing.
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

const ALREADY_REGISTERED_CODES = new Set([
	'USER_ALREADY_EXISTS',
	'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL'
]);
