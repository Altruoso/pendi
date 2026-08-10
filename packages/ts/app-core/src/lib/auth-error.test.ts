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
 * Every string here is real, and none of it is transcribed: the corpus is
 * IMPORTED from the installed Better Auth, and the network fixtures are produced
 * by driving an actual Better Auth client with a failing fetch. A fixture that
 * invents kinder text than the library sends would be testing a product that
 * does not exist — and a corpus typed in by hand would be a second source of
 * truth that goes stale on the next dependency bump while still claiming, in a
 * comment, to be complete.
 */
import { describe, expect, it } from 'vitest';
import { BASE_ERROR_CODES as BETTER_AUTH_CODES } from 'better-auth';
import { createAuthClient } from 'better-auth/client';
import { ALREADY_REGISTERED, authError, signupReason } from './auth-error.js';
import { errorMessage } from './error-message.js';

/** The surface's own sentence — what a person reads when nothing else may be said. */
const FALLBACK = "Couldn't do that just now.";

/**
 * Better Auth's whole error vocabulary, `code -> the sentence it puts on the
 * wire`, derived from the installed library rather than transcribed.
 *
 * This is what lets the sweep below claim something about ALL of them rather
 * than about the ones somebody thought to write down — and, more usefully, keeps
 * that claim true after a dependency bump. An earlier revision of this file
 * hand-copied the list and silently missed a key; the sweep still passed and
 * still said "the entire vocabulary", which is the exact failure mode a derived
 * corpus removes. A bump that ADDS a code now widens the sweep automatically,
 * and one that CHANGES a sentence re-runs every rule against the new text.
 *
 * `BASE_ERROR_CODES` is exported from `better-auth`'s root entry (already a
 * direct dependency of this package — `@better-auth/core`, where the file
 * physically lives, is transitive and not resolvable here under pnpm's strict
 * layout). Its values are rich `{ code, message }` objects, and `message` is the
 * string that reaches the client, so that is the half this corpus keeps.
 */
const REASONS: Record<string, string> = Object.fromEntries(
	Object.entries(BETTER_AUTH_CODES as Record<string, { message: string }>).map(([code, v]) => [
		code,
		v.message
	])
);

/**
 * The keys the disclosure argument names by hand, further down. Derivation buys
 * completeness but costs a guarantee the hand-copied list had for free: a rename
 * upstream would turn `REASONS.USER_NOT_FOUND` into `undefined` and quietly
 * neuter the test that reads it. Naming them here fails loudly instead.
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
		// A guard on the derivation itself: if a future Better Auth restructures
		// `BASE_ERROR_CODES`, every sweep below would pass vacuously over an empty
		// object. The floor is deliberately well under today's count (49) so an
		// ordinary addition or removal does not fail the build, while a collapse
		// does.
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
		// THE invariant. Every disclosure claim in this file reduces to it: because
		// `errorMessage` reads `detail` in preference to `message`, the two being
		// the same string is what stops the new field from being a second, laxer
		// door into the same helper.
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
	 * The security argument for TWENTY of the store's twenty-one throw sites, as a
	 * sweep. `login()` is the twenty-first and moved the other way; it has its own
	 * test below, and lumping it in here would have made this claim false.
	 *
	 * For those twenty, BEFORE this change a caught failure was `new Error(reason)`
	 * with no status, so `errorMessage` applied only its shape rules. AFTER, it is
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
		for (const [code, reason] of Object.entries(REASONS)) {
			const before = errorMessage(new Error(reason), FALLBACK);
			for (const status of STATUSES) {
				const after = errorMessage(authError(reason, { status, code }), FALLBACK);
				expect([before, FALLBACK], `${code} @ ${status}`).toContain(after);
			}
			// And with no status at all — the shape rules alone, unchanged.
			expect(errorMessage(authError(reason, { code }), FALLBACK), code).toBe(before);
		}
	});

	/**
	 * `login()` is the exception to the sweep above, and stating it is what keeps
	 * the rest honest.
	 *
	 * It was ALREADY attaching `status` and `code` at the fork point — just not
	 * `detail`. Through the `errorMessage` lens that put it on a different branch
	 * entirely: response-borne, no detail, so the helper returned the caller's
	 * fallback for EVERY status. Adding `detail` moves it onto the same branch as
	 * everything else, which unlocks rules 1–3, so a 4xx reason can now pass where
	 * before nothing could. That is a widening, not a subset — the opposite
	 * direction from every other method.
	 *
	 * It is not a disclosure, and the reasons are worth writing down rather than
	 * asserting:
	 *
	 *  - **No surface routes a login rejection through `errorMessage`.**
	 *    `login.svelte` reads `status` and `code` and writes its own sentence; it
	 *    touches neither `message` nor `detail`. So this widening is currently
	 *    unreachable in the product.
	 *  - **The newly-passable strings carry no enumeration signal anyway.**
	 *    Sign-in answers `INVALID_EMAIL_OR_PASSWORD` at 401 for an unknown address
	 *    and a wrong password alike — that ambiguity is Better Auth's design, not
	 *    something this layer is preserving by hiding text.
	 *  - **They were always reachable through raw `.message`**, which is what the
	 *    catch blocks read before `errorMessage` existed.
	 *
	 * Pinned so that if a surface ever DOES route login through the helper, the
	 * person changing it meets this note first.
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

		// The widening stops at 5xx, like everything else.
		expect(errorMessage(authError(reason, { status: 500 }), FALLBACK)).toBe(FALLBACK);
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
				authError(REASONS.FAILED_TO_UNLINK_LAST_ACCOUNT, {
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
		// Better Auth says "User already exists. Use another email." — which is not
		// just cold but wrong: the person is a returning owner, and a second
		// account is the last thing they want. The API already mails that address
		// "You already have a Pendi account" with a log-in button
		// (duplicate-signup-notice.plugin.ts); this is the screen agreeing with it.
		for (const code of ['USER_ALREADY_EXISTS', 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL']) {
			expect(signupReason({ code, message: REASONS[code] }, 'fallback'), code).toBe(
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
		expect(REASONS.USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL).toMatch(/already exists/i);
		expect(ALREADY_REGISTERED).toMatch(/already has a Pendi account/i);
		// It must not have grown a second fact on the way.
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
