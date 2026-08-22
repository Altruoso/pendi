/**
 * What an auth failure is allowed to say, and what it must not start saying.
 *
 * Auth is the one family where a better error message is a worse product:
 * "no such account" and "wrong password" are the same refusal on purpose, so
 * telling them apart is an account-enumeration disclosure. Hence a SWEEP with a
 * subset claim rather than a handful of examples, over a corpus IMPORTED from
 * the installed Better Auth — a hand-typed one goes stale on the next
 * dependency bump while still claiming to be complete.
 */
import { describe, expect, it } from 'vitest';
import { BASE_ERROR_CODES as BETTER_AUTH_CODES } from 'better-auth';
import { createAuthClient } from 'better-auth/client';
import { ALREADY_REGISTERED, authError, signupReason } from './auth-error.js';
import { errorMessage } from './error-message.js';

/** The surface's own sentence — what a person reads when nothing else may be said. */
const FALLBACK = "Couldn't do that just now.";

/**
 * `code -> the sentence Better Auth puts on the wire`, derived from the
 * installed library so a bump that adds a code widens the sweep automatically.
 * Imported from `better-auth`'s root entry because `@better-auth/core`, where
 * `BASE_ERROR_CODES` physically lives, is transitive and not resolvable here
 * under pnpm's strict layout.
 */
const REASONS: Record<string, string> = Object.fromEntries(
	Object.entries(BETTER_AUTH_CODES as Record<string, { message: string }>).map(([code, v]) => [
		code,
		v.message
	])
);

/**
 * Named by hand so an upstream RENAME fails loudly here, rather than turning
 * `REASONS.USER_NOT_FOUND` into `undefined` and quietly neutering the test
 * that reads it.
 */
const NAMED_IN_THE_ARGUMENT = [
	'USER_NOT_FOUND',
	'CREDENTIAL_ACCOUNT_NOT_FOUND',
	'FAILED_TO_UNLINK_LAST_ACCOUNT',
	'INVALID_EMAIL_OR_PASSWORD',
	'USER_ALREADY_EXISTS',
	'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL'
] as const;

describe('the corpus this file reasons about', () => {
	it('is the library’s own, and is not empty or reshaped', () => {
		// If a future Better Auth restructures `BASE_ERROR_CODES`, every sweep below
		// passes vacuously over an empty object. The floor sits well under today's
		// count so an ordinary addition or removal does not fail the build.
		expect(Object.keys(REASONS).length).toBeGreaterThan(40);
		for (const [code, reason] of Object.entries(REASONS)) {
			expect(typeof reason, code).toBe('string');
			expect(reason.length, code).toBeGreaterThan(0);
		}
	});

	it('still contains every key the argument below names', () => {
		for (const code of NAMED_IN_THE_ARGUMENT) {
			expect(REASONS[code], code).toBeTypeOf('string');
		}
	});
});

/** The statuses Better Auth and the proxies in front of it really answer with. */
const STATUSES = [400, 401, 403, 404, 409, 422, 429, 500, 502, 503];

describe('authError', () => {
	it('keeps detail identical to message, always', () => {
		// THE invariant every disclosure claim here reduces to: `errorMessage`
		// reads `detail` in preference to `message`, so the two being one string is
		// what stops `detail` being a second, laxer door into the same helper.
		for (const reason of Object.values(REASONS)) {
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
		// `login.svelte` branches on `status === 401 || 403` to write "That email
		// and password don't match.", so a status conjured for a failure that never
		// reached a server puts that in front of someone whose wifi dropped. Absent
		// must stay absent.
		const bare = authError('Could not create account');
		expect(bare.status).toBeUndefined();
		expect(bare.code).toBeUndefined();

		const carried = authError('Email not verified', { status: 403, code: 'EMAIL_NOT_VERIFIED' });
		expect(carried.status).toBe(403);
		expect(carried.code).toBe('EMAIL_NOT_VERIFIED');

		expect(authError('x', { status: 500 }).code).toBeUndefined();
		expect(authError('x', { code: 'Y' }).status).toBeUndefined();
	});

	it('is still an ordinary Error, for the catches that test for one', () => {
		// The catch blocks reading this store are `e instanceof Error ? e.message :
		// …`, so whatever else the shape gains it may not stop being an Error.
		const e = authError('Could not reset password', { status: 400 });
		expect(e).toBeInstanceOf(Error);
		expect(e.message).toBe('Could not reset password');
		// The name is left alone deliberately: `errorMessage` refuses errors by
		// `.name` (RUNTIME_ERROR_NAMES), a set that exists to spot the JS runtime's
		// errors, not ours.
		expect(e.name).toBe('Error');
	});
});

describe('what routing an auth failure through errorMessage can reveal', () => {
	/**
	 * The security argument for twenty of the store's twenty-one throw sites, as a
	 * sweep: for every reason and every status the answer must be either what the
	 * shape rules alone would say or the surface's own fallback — never a third
	 * thing. That is the precise form of "discloses no more than before", and it
	 * is asserted over the whole corpus because the failure mode is a string
	 * nobody thought to write a case for. `login()` is the twenty-first and moved
	 * the other way; it has its own test below.
	 */
	it('says what it said before, or says nothing — never something new', () => {
		for (const [code, reason] of Object.entries(REASONS)) {
			const before = errorMessage(new Error(reason), FALLBACK);
			for (const status of STATUSES) {
				const after = errorMessage(authError(reason, { status, code }), FALLBACK);
				expect([before, FALLBACK], `${code} @ ${status}`).toContain(after);
			}
			expect(errorMessage(authError(reason, { code }), FALLBACK), code).toBe(before);
		}
	});

	/**
	 * `login()` is the exception to the sweep above, and stating it is what keeps
	 * the rest honest: it carries `status` and `code` but no `detail`, which puts
	 * it on `errorMessage`'s response-borne branch, so adding `detail` is a
	 * WIDENING rather than a subset. Not a disclosure — `login.svelte` writes its
	 * own sentence from `status` and reads neither field, and the newly-passable
	 * text carries no enumeration signal anyway (`INVALID_EMAIL_OR_PASSWORD` at
	 * 401 answers an unknown address and a wrong password alike). Pinned so that
	 * whoever DOES route login through the helper meets this first.
	 */
	it('widens login, which was on the no-detail branch before', () => {
		const reason = REASONS.INVALID_EMAIL_OR_PASSWORD;
		// The fork-point shape: status + code set, detail never set.
		const before = new Error(reason) as Error & { status?: number; code?: string };
		before.status = 401;
		before.code = 'INVALID_EMAIL_OR_PASSWORD';
		expect(errorMessage(before, FALLBACK)).toBe(FALLBACK);

		const after = authError(reason, { status: 401, code: 'INVALID_EMAIL_OR_PASSWORD' });
		expect(errorMessage(after, FALLBACK)).toBe(reason);

		expect(errorMessage(authError(reason, { status: 500 }), FALLBACK)).toBe(FALLBACK);
	});

	it('stops showing a reason that arrived with a 5xx', () => {
		// A gateway or a self-hosted API answering `{"message":"…"}` on a 502:
		// without a status, `errorMessage` cannot reach its 5xx rule and renders
		// the text verbatim.
		const upstream = 'Upstream connect error or disconnect/reset before headers';
		expect(errorMessage(new Error(upstream), FALLBACK)).toBe(upstream);
		expect(errorMessage(authError(upstream, { status: 502 }), FALLBACK)).toBe(FALLBACK);
	});

	it('still shows the one refusal a person has to see', () => {
		// The other direction is the real risk: clamping down until the settings
		// page stops explaining itself. Without this reason, a person meets a
		// Disconnect that silently does nothing and presses it again.
		expect(
			errorMessage(
				authError(REASONS.FAILED_TO_UNLINK_LAST_ACCOUNT, {
					status: 400,
					code: 'FAILED_TO_UNLINK_LAST_ACCOUNT'
				}),
				FALLBACK
			)
		).toBe("You can't unlink your last account");
	});

	it('does not newly expose the codes that would name an account', () => {
		// The enumeration pair: a surface showing one and not the other tells a
		// stranger which addresses are registered. The honest claim is NOT that
		// this module hides them — their text passes the shape rules at a 4xx
		// exactly as a bare `Error` does. The protection lives one level up
		// (`login.svelte` writes its ambiguous sentence from `status` alone;
		// forgot-password swallows every rejection), and what is pinned here is
		// that this layer is no way around it.
		for (const key of ['USER_NOT_FOUND', 'CREDENTIAL_ACCOUNT_NOT_FOUND'] as const) {
			const reason = REASONS[key];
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
		// The person is a returning owner, and a second account is the last thing
		// they want. The API already mails that address "You already have a Pendi
		// account" with a log-in button (duplicate-signup-notice.plugin.ts); this
		// is the screen agreeing with it.
		for (const code of ['USER_ALREADY_EXISTS', 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL']) {
			expect(signupReason({ code, message: REASONS[code] }, 'fallback'), code).toBe(
				ALREADY_REGISTERED
			);
		}
	});

	it('discloses exactly what the library already disclosed, and no more', () => {
		// The bar for touching this sentence at all: same fact, different words. If
		// the server takes the anti-enumeration path instead
		// (`requireEmailVerification: true` → a synthetic user and no error), no
		// code arrives and this never runs.
		expect(REASONS.USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL).toMatch(/already exists/i);
		expect(ALREADY_REGISTERED).toMatch(/already has a Pendi account/i);
		expect(ALREADY_REGISTERED).not.toMatch(/password|verified|provider|Google|Discord|created/i);
	});

	it('leaves every other reason exactly as the library wrote it', () => {
		for (const [code, reason] of Object.entries(REASONS)) {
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
 * The premise the design rests on, pinned against the real library.
 * `@better-fetch` awaits `fetch` with no try/catch (`catchAllError` is off by
 * default and Pendi does not turn it on), so a dropped connection never reaches
 * the store's `{ error }` wrapper: it arrives at a catch as a genuine
 * `TypeError`/`AbortError` and `errorMessage` refuses it by `.name`. If a future
 * Better Auth turned `catchAllError` on, that name would become a plain object
 * and "Failed to fetch" WOULD reach a screen — so this goes red on that upgrade
 * rather than describing a happy accident.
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
		// `authError` passes this object straight through as provenance, so the
		// field names are a contract with the library rather than a guess.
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
		const wrapped = authError(error!.message ?? 'Invalid email or password', error!);
		expect(wrapped.status).toBe(403);
		expect(wrapped.code).toBe('EMAIL_NOT_VERIFIED');
	});
});
