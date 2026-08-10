/**
 * What an auth failure is allowed to say, and what it must not start saying.
 *
 * `auth.svelte.ts` used to reject with a bare `new Error(error.message ?? …)`,
 * dropping the HTTP status and the machine code Better Auth hands back. This
 * file covers the module that replaced that (`auth-error.ts`) and, more
 * importantly, the property that makes attaching those fields SAFE rather than
 * merely tidier: routing an auth failure through `errorMessage` must not put a
 * single string in front of a person that a raw `.message` would not have.
 *
 * Auth is the one family where a better error message can be a worse product.
 * "No such account" and "wrong password" are the same refusal on purpose; a
 * change here that helpfully told them apart would be an account-enumeration
 * disclosure, not an improvement. So the central test below is a SWEEP with a
 * subset claim, not a handful of examples — it enumerates Better Auth's whole
 * `BASE_ERROR_CODES` corpus against every status these routes really answer
 * with, and asserts that each one either says exactly what it said before or
 * says nothing at all.
 *
 * Every string quoted here is real: the reasons are copied verbatim out of
 * `@better-auth/core/dist/error/codes.mjs`, and the network fixtures are
 * produced by driving an actual Better Auth client with a failing fetch. A
 * fixture that invents kinder text than the library sends would be testing a
 * product that does not exist.
 */
import { describe, expect, it } from 'vitest';
import { createAuthClient } from 'better-auth/client';
import { ALREADY_REGISTERED, authError, signupReason } from './auth-error.js';
import { errorMessage } from './error-message.js';

/** The surface's own sentence — what a person reads when nothing else may be said. */
const FALLBACK = "Couldn't do that just now.";

/**
 * Better Auth's `BASE_ERROR_CODES`, verbatim. This is the entire vocabulary an
 * auth failure can arrive with, which is what lets the sweep below make a claim
 * about ALL of them rather than about the few someone thought to write down.
 */
const BASE_ERROR_CODES: Record<string, string> = {
	USER_NOT_FOUND: 'User not found',
	FAILED_TO_CREATE_USER: 'Failed to create user',
	FAILED_TO_CREATE_SESSION: 'Failed to create session',
	FAILED_TO_UPDATE_USER: 'Failed to update user',
	FAILED_TO_GET_SESSION: 'Failed to get session',
	INVALID_PASSWORD: 'Invalid password',
	INVALID_EMAIL: 'Invalid email',
	INVALID_EMAIL_OR_PASSWORD: 'Invalid email or password',
	INVALID_USER: 'Invalid user',
	SOCIAL_ACCOUNT_ALREADY_LINKED: 'Social account already linked',
	PROVIDER_NOT_FOUND: 'Provider not found',
	INVALID_TOKEN: 'Invalid token',
	TOKEN_EXPIRED: 'Token expired',
	ID_TOKEN_NOT_SUPPORTED: 'id_token not supported',
	FAILED_TO_GET_USER_INFO: 'Failed to get user info',
	USER_EMAIL_NOT_FOUND: 'User email not found',
	EMAIL_NOT_VERIFIED: 'Email not verified',
	PASSWORD_TOO_SHORT: 'Password too short',
	PASSWORD_TOO_LONG: 'Password too long',
	USER_ALREADY_EXISTS: 'User already exists.',
	USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'User already exists. Use another email.',
	EMAIL_CAN_NOT_BE_UPDATED: 'Email can not be updated',
	CHANGE_EMAIL_DISABLED: 'Change email is disabled',
	CREDENTIAL_ACCOUNT_NOT_FOUND: 'Credential account not found',
	SESSION_EXPIRED: 'Session expired. Re-authenticate to perform this action.',
	FAILED_TO_UNLINK_LAST_ACCOUNT: "You can't unlink your last account",
	ACCOUNT_NOT_FOUND: 'Account not found',
	USER_ALREADY_HAS_PASSWORD: 'User already has a password. Provide that to delete the account.',
	CROSS_SITE_NAVIGATION_LOGIN_BLOCKED:
		'Cross-site navigation login blocked. This request appears to be a CSRF attack.',
	VERIFICATION_EMAIL_NOT_ENABLED: "Verification email isn't enabled",
	EMAIL_ALREADY_VERIFIED: 'Email is already verified',
	EMAIL_MISMATCH: 'Email mismatch',
	SESSION_NOT_FRESH: 'Session is not fresh',
	LINKED_ACCOUNT_ALREADY_EXISTS: 'Linked account already exists',
	INVALID_ORIGIN: 'Invalid origin',
	INVALID_CALLBACK_URL: 'Invalid callbackURL',
	INVALID_REDIRECT_URL: 'Invalid redirectURL',
	INVALID_ERROR_CALLBACK_URL: 'Invalid errorCallbackURL',
	INVALID_NEW_USER_CALLBACK_URL: 'Invalid newUserCallbackURL',
	MISSING_OR_NULL_ORIGIN: 'Missing or null Origin',
	CALLBACK_URL_REQUIRED: 'callbackURL is required',
	FAILED_TO_CREATE_VERIFICATION: 'Unable to create verification',
	FIELD_NOT_ALLOWED: 'Field not allowed to be set',
	ASYNC_VALIDATION_NOT_SUPPORTED: 'Async validation is not supported',
	VALIDATION_ERROR: 'Validation Error',
	MISSING_FIELD: 'Field is required',
	BODY_MUST_BE_AN_OBJECT: 'Body must be an object',
	PASSWORD_ALREADY_SET: 'User already has a password set'
};

/** The statuses Better Auth and the proxies in front of it really answer with. */
const STATUSES = [400, 401, 403, 404, 409, 422, 429, 500, 502, 503];

describe('authError', () => {
	it('keeps detail identical to message, always', () => {
		// THE invariant. Every disclosure claim in this file reduces to it: because
		// `errorMessage` reads `detail` in preference to `message`, the two being
		// the same string is what stops the new field from being a second, laxer
		// door into the same helper.
		for (const reason of Object.values(BASE_ERROR_CODES)) {
			for (const status of STATUSES) {
				const e = authError(reason, { status, code: 'X' });
				expect(e.detail, reason).toBe(e.message);
				expect(e.detail, reason).toBe(reason);
			}
		}
		const bare = authError('No provenance at all');
		expect(bare.detail).toBe(bare.message);
	});

	it('invents no status and no code', () => {
		// Load-bearing for `login.svelte`, which branches on `status === 401 || 403`
		// to write "That email and password don't match." A status conjured for a
		// failure that never reached a server would put that sentence in front of
		// someone whose wifi dropped — and, worse, would make the absence of it
		// meaningful. Absent must stay absent.
		const bare = authError('Could not create account');
		expect(bare.status).toBeUndefined();
		expect(bare.code).toBeUndefined();

		const carried = authError('Email not verified', { status: 403, code: 'EMAIL_NOT_VERIFIED' });
		expect(carried.status).toBe(403);
		expect(carried.code).toBe('EMAIL_NOT_VERIFIED');

		// A partial source stays partial rather than being filled in.
		expect(authError('x', { status: 500 }).code).toBeUndefined();
		expect(authError('x', { code: 'Y' }).status).toBeUndefined();
	});

	it('is still an ordinary Error, for the catches that test for one', () => {
		// Most of the twenty-odd catch blocks reading this store are
		// `e instanceof Error ? e.message : …`. Whatever else the shape gains, it
		// may not stop being an Error or stop carrying its message.
		const e = authError('Could not reset password', { status: 400 });
		expect(e).toBeInstanceOf(Error);
		expect(e.message).toBe('Could not reset password');
		// The name is left alone deliberately: `errorMessage` refuses errors by
		// `.name` (RUNTIME_ERROR_NAMES), and a custom one here would be a new token
		// in a set that exists to spot the JS runtime's errors, not ours.
		expect(e.name).toBe('Error');
	});
});

describe('what routing an auth failure through errorMessage can reveal', () => {
	/**
	 * The whole security argument, as a sweep.
	 *
	 * BEFORE this change a caught auth failure was `new Error(reason)` with no
	 * status, so `errorMessage` applied only its shape rules. AFTER, it is
	 * `authError(reason, { status })`, so it applies those SAME rules to the SAME
	 * string plus rule 4 (nothing that arrived with a 5xx).
	 *
	 * So for every reason and every status, the new answer must be either the old
	 * answer or the surface's own fallback — never a third thing. That is the
	 * precise form of "discloses no more than before", and it is asserted over the
	 * entire corpus rather than over examples, because the failure mode being
	 * guarded against is a string nobody thought to write a case for.
	 */
	it('says what it said before, or says nothing — never something new', () => {
		for (const [code, reason] of Object.entries(BASE_ERROR_CODES)) {
			const before = errorMessage(new Error(reason), FALLBACK);
			for (const status of STATUSES) {
				const after = errorMessage(authError(reason, { status, code }), FALLBACK);
				expect([before, FALLBACK], `${code} @ ${status}`).toContain(after);
			}
			// And with no status at all — the shape rules alone, unchanged.
			expect(errorMessage(authError(reason, { code }), FALLBACK), code).toBe(before);
		}
	});

	it('stops showing a reason that arrived with a 5xx', () => {
		// The concrete hole this change closes, and the only direction it moves.
		// A gateway or a self-hosted API answering `{"message":"..."}` on a 502 had
		// its text rendered verbatim, because with no status `errorMessage` could
		// not reach its rule 4.
		const upstream = 'Upstream connect error or disconnect/reset before headers';
		expect(errorMessage(new Error(upstream), FALLBACK)).toBe(upstream);
		expect(errorMessage(authError(upstream, { status: 502 }), FALLBACK)).toBe(FALLBACK);
	});

	it('still shows the one refusal a person has to see', () => {
		// The other direction is the real risk of a change like this: clamping down
		// so hard that the settings page stops explaining itself. Better Auth's
		// FAILED_TO_UNLINK_LAST_ACCOUNT is the reason someone cannot act on unseen
		// — without it they just press Disconnect again.
		expect(
			errorMessage(
				authError(BASE_ERROR_CODES.FAILED_TO_UNLINK_LAST_ACCOUNT, {
					status: 400,
					code: 'FAILED_TO_UNLINK_LAST_ACCOUNT'
				}),
				FALLBACK
			)
		).toBe("You can't unlink your last account");
	});

	it('does not newly expose the codes that would name an account', () => {
		// USER_NOT_FOUND and CREDENTIAL_ACCOUNT_NOT_FOUND are the enumeration pair:
		// a surface that showed one and not the other would tell a stranger which
		// addresses are registered.
		//
		// The honest claim is NOT that this module hides them — their text passes
		// `errorMessage`'s shape rules at a 4xx exactly as it did before, and
		// pretending otherwise would be a test asserting a protection that isn't
		// there. The claim is that the protection lives where it always did, one
		// level up, and that this change neither weakens it nor becomes a way
		// around it: `login.svelte` writes its ambiguous sentence from `status`
		// alone and reads neither `message` nor `detail`, and forgot-password
		// swallows every rejection. What is pinned here is that they are no more
		// visible than before — the same subset relation as the sweep, stated for
		// the two that matter most — and that a 5xx now hides them outright.
		for (const key of ['USER_NOT_FOUND', 'CREDENTIAL_ACCOUNT_NOT_FOUND'] as const) {
			const reason = BASE_ERROR_CODES[key];
			const before = errorMessage(new Error(reason), FALLBACK);
			expect(errorMessage(authError(reason, { status: 404, code: key }), FALLBACK), key).toBe(
				before
			);
			expect(errorMessage(authError(reason, { status: 500, code: key }), FALLBACK), key).toBe(
				FALLBACK
			);
		}
	});
});

describe('signupReason', () => {
	it('answers a taken address in Pendi’s voice, with the right next step', () => {
		// Better Auth says "User already exists. Use another email." — which is not
		// just cold but wrong: the person is a returning owner, and a second
		// account is the last thing they want. The API already mails that address
		// "You already have a Pendi account" with a log-in button
		// (duplicate-signup-notice.plugin.ts); this is the screen agreeing with it.
		for (const code of ['USER_ALREADY_EXISTS', 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL']) {
			expect(signupReason({ code, message: BASE_ERROR_CODES[code] }, 'fallback'), code).toBe(
				ALREADY_REGISTERED
			);
		}
	});

	it('discloses exactly what the library already disclosed, and no more', () => {
		// The bar for touching this sentence at all: same fact, different words.
		// Both say an account exists for that address; neither says anything about
		// passwords, providers, or when it was made. If the server chose the
		// anti-enumeration path instead (requireEmailVerification: true → a
		// synthetic user and no error), no code arrives and this never runs.
		expect(BASE_ERROR_CODES.USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL).toMatch(/already exists/i);
		expect(ALREADY_REGISTERED).toMatch(/already has a Pendi account/i);
		// It must not have grown a second fact on the way.
		expect(ALREADY_REGISTERED).not.toMatch(/password|verified|provider|Google|Discord|created/i);
	});

	it('leaves every other reason exactly as the library wrote it', () => {
		for (const [code, reason] of Object.entries(BASE_ERROR_CODES)) {
			if (code.startsWith('USER_ALREADY_EXISTS')) continue;
			expect(signupReason({ code, message: reason }, 'fallback'), code).toBe(reason);
		}
	});

	it('falls back when the library named no reason', () => {
		expect(signupReason(undefined, 'Could not create account')).toBe('Could not create account');
		expect(signupReason(null, 'Could not create account')).toBe('Could not create account');
		expect(signupReason({ code: 'SOMETHING_NEW' }, 'Could not create account')).toBe(
			'Could not create account'
		);
	});
});

/**
 * The premise the whole design rests on, pinned against the real library.
 *
 * `auth.svelte.ts` wraps Better Auth's `{ error }` RESULT. That only happens
 * when the client returns one — and on a dropped connection it does not:
 * `@better-fetch` awaits `fetch` with no try/catch (its `catchAllError` option
 * is off by default and Pendi does not turn it on), so the rejection propagates
 * out of `signIn.email` untouched.
 *
 * That is why a network failure is NOT the leak it looks like: it never reaches
 * the wrapper, arrives at a catch as a genuine `TypeError` / `AbortError`, and
 * is refused by `errorMessage`'s RUNTIME_ERROR_NAMES on its `.name`. If a future
 * Better Auth turned `catchAllError` on, that name would be replaced by a plain
 * object and "Failed to fetch" WOULD reach a screen — so this test is here to go
 * red on that upgrade rather than to describe today's happy accident.
 */
describe('a failure that never reached the server', () => {
	const client = (reject: unknown) =>
		createAuthClient({
			baseURL: 'http://127.0.0.1:1/auth',
			fetchOptions: { customFetchImpl: () => Promise.reject(reject) }
		});

	it('leaves a dropped connection unwrapped, so its name survives', async () => {
		const e = await client(new TypeError('Failed to fetch'))
			.signIn.email({ email: 'a@b.test', password: 'correct horse battery' })
			.then(() => null)
			.catch((err: unknown) => err);
		expect(e).toBeInstanceOf(TypeError);
		expect((e as Error).name).toBe('TypeError');
		// Which is the whole point: the surface's own sentence wins.
		expect(errorMessage(e, "You're offline right now.")).toBe("You're offline right now.");
	});

	it('leaves an abort unwrapped too', async () => {
		const aborted = Object.assign(new Error('The operation was aborted.'), {
			name: 'AbortError'
		});
		const e = await client(aborted)
			.signIn.email({ email: 'a@b.test', password: 'correct horse battery' })
			.then(() => null)
			.catch((err: unknown) => err);
		expect((e as Error).name).toBe('AbortError');
		expect(errorMessage(e, 'Cancelled.')).toBe('Cancelled.');
	});

	it('does return a result — with status and code — when a server answered', async () => {
		// The other half: what the store's wrapper is actually handed. Pinned
		// because `authError` passes this object straight through as provenance,
		// so the field names are a contract with the library, not a guess.
		const answered = createAuthClient({
			baseURL: 'http://127.0.0.1:1/auth',
			fetchOptions: {
				customFetchImpl: () =>
					Promise.resolve(
						new Response(
							JSON.stringify({ message: 'Email not verified', code: 'EMAIL_NOT_VERIFIED' }),
							{
								status: 403,
								statusText: 'Forbidden',
								headers: { 'content-type': 'application/json' }
							}
						)
					)
			}
		});
		const { error } = await answered.signIn.email({
			email: 'a@b.test',
			password: 'correct horse battery'
		});
		expect(error).toMatchObject({
			status: 403,
			code: 'EMAIL_NOT_VERIFIED',
			message: 'Email not verified'
		});
		// And the store's wrap carries both onward for `login.svelte` to branch on.
		const wrapped = authError(error!.message ?? 'Invalid email or password', error!);
		expect(wrapped.status).toBe(403);
		expect(wrapped.code).toBe('EMAIL_NOT_VERIFIED');
	});
});
