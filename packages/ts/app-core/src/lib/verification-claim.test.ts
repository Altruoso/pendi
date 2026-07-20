import { describe, expect, it, vi } from 'vitest';
import {
	pollVerificationClaim,
	VerificationRetryLater,
	type VerificationClaimResult,
	type VerificationPollOutcome
} from './verification-claim.js';

/**
 * The poll loop's contract. Time is injected, so these run instantly and assert
 * the things that actually matter: that a client which never gets its answer
 * gives up cleanly and cheaply, and — the harder half — that a client which is
 * merely having a bad minute does NOT.
 */

/** A clock that advances by exactly the amount each `sleep` asks for. */
function fakeClock() {
	let t = 0;
	return {
		now: () => t,
		sleep: async (ms: number) => {
			t += ms;
		},
		elapsed: () => t
	};
}

function run(
	answers: (claim: string, signal: { aborted: boolean }) => Promise<VerificationClaimResult>,
	extra: { signal?: { aborted: boolean } } = {}
): { outcome: Promise<VerificationPollOutcome>; clock: ReturnType<typeof fakeClock> } {
	const clock = fakeClock();
	const outcome = pollVerificationClaim({
		claim: 'a-test-claim',
		redeem: answers,
		sleep: clock.sleep,
		now: clock.now,
		...extra
	});
	return { outcome, clock };
}

const pending = async (): Promise<VerificationClaimResult> => ({ status: 'pending' });

describe('pollVerificationClaim', () => {
	it('resolves verified once the server says so', async () => {
		let calls = 0;
		const { outcome } = run(async () => {
			calls += 1;
			return { status: calls < 3 ? 'pending' : 'verified' };
		});
		await expect(outcome).resolves.toBe('verified');
		expect(calls).toBe(3);
	});

	it('stops immediately when the claim is spent or lapsed', async () => {
		const redeem = vi.fn(async () => ({ status: 'expired' }) as VerificationClaimResult);
		const { outcome } = run(redeem);
		await expect(outcome).resolves.toBe('expired');
		expect(redeem).toHaveBeenCalledTimes(1);
	});

	it('waits before the first check', async () => {
		// Nobody has read their email in the moment since they tapped the button,
		// so an immediate first call would be pure noise.
		let elapsedAtFirstCall = -1;
		const clock = fakeClock();
		await pollVerificationClaim({
			claim: 'c',
			sleep: clock.sleep,
			now: clock.now,
			redeem: async () => {
				if (elapsedAtFirstCall < 0) elapsedAtFirstCall = clock.now();
				return { status: 'verified' };
			}
		});
		expect(elapsedAtFirstCall).toBeGreaterThan(0);
	});

	describe('a bad network is never terminal on its own', () => {
		// The regression this block exists for: giving up after five consecutive
		// errors killed a wait in 72 seconds, with thirteen minutes of budget
		// left. Closing a laptop lid to go and fetch your phone was enough.
		it('keeps waiting through a long outage and still succeeds', async () => {
			let calls = 0;
			const { outcome } = run(async () => {
				calls += 1;
				if (calls <= 20) throw new Error('network down');
				return { status: 'verified' };
			});
			await expect(outcome).resolves.toBe('verified');
		});

		it('treats a rate limit as back off, not as give up', async () => {
			// The per-IP ceiling is shared by everyone behind one NAT, so a 429
			// must never become a kill switch on the feature it protects.
			let calls = 0;
			const { outcome } = run(async () => {
				calls += 1;
				if (calls <= 10) throw new VerificationRetryLater();
				return { status: 'verified' };
			});
			await expect(outcome).resolves.toBe('verified');
		});

		it('honours a Retry-After hint', async () => {
			const gaps: number[] = [];
			const clock = fakeClock();
			let last = 0;
			let calls = 0;
			await pollVerificationClaim({
				claim: 'c',
				now: clock.now,
				sleep: clock.sleep,
				redeem: async () => {
					gaps.push(clock.now() - last);
					last = clock.now();
					calls += 1;
					if (calls === 1) throw new VerificationRetryLater(15_000);
					return { status: 'verified' };
				}
			});
			// The wait after the 429 respects the server's number.
			expect(gaps[1]).toBeGreaterThanOrEqual(15_000);
		});

		it('still ends at the budget when the server never recovers', async () => {
			const redeem = vi.fn(async () => {
				throw new Error('down forever');
			});
			const { outcome, clock } = run(redeem);
			await expect(outcome).resolves.toBe('timeout');
			expect(clock.elapsed()).toBeLessThanOrEqual(15 * 60 * 1000);
			// Backed off rather than hammering a dead server.
			expect(redeem.mock.calls.length).toBeLessThan(60);
		});
	});

	describe('giving up', () => {
		it('times out instead of polling forever', async () => {
			const redeem = vi.fn(pending);
			const { outcome, clock } = run(redeem);
			await expect(outcome).resolves.toBe('timeout');
			// Bounded in both time and requests: a user who never comes back costs
			// the API almost nothing.
			expect(clock.elapsed()).toBeLessThanOrEqual(15 * 60 * 1000);
			expect(redeem.mock.calls.length).toBeLessThan(60);
		});

		it('backs off rather than polling at a fixed fast interval', async () => {
			const redeem = vi.fn(pending);
			const { outcome, clock } = run(redeem);
			await outcome;
			// A naive 3s fixed poll over the same window would be ~280 calls.
			const naive = clock.elapsed() / 3000;
			expect(redeem.mock.calls.length).toBeLessThan(naive / 2);
		});

		it('asks one last time on the way out', async () => {
			// Someone verifies at 13:50 and reopens the lid at 14:05. Checking the
			// budget BEFORE the request would time them out without ever asking,
			// against a claim that was live and verified the whole time.
			let calls = 0;
			let lastCallWasPastBudget = false;
			const clock = fakeClock();
			const outcome = await pollVerificationClaim({
				claim: 'c',
				now: clock.now,
				sleep: clock.sleep,
				redeem: async () => {
					calls += 1;
					lastCallWasPastBudget = clock.now() > 14 * 60 * 1000;
					return { status: 'pending' };
				}
			});
			expect(outcome).toBe('timeout');
			expect(calls).toBeGreaterThan(1);
			// The run ended on an ATTEMPT past the budget, not on a pre-check that
			// skipped it.
			expect(lastCallWasPastBudget).toBe(true);
		});

		it('reports no-claim, distinctly, when there is nothing to poll with', async () => {
			// Distinct because the caller must degrade SILENTLY here: the user was
			// never promised a wait, so "we stopped waiting" would be a lie.
			await expect(
				pollVerificationClaim({
					claim: null,
					redeem: async () => ({ status: 'verified' })
				})
			).resolves.toBe('no-claim');
		});

		it('never throws, whatever the server does', async () => {
			for (const answer of [
				async () => {
					throw new Error('boom');
				},
				async () => ({ status: 'expired' }) as VerificationClaimResult,
				pending
			]) {
				const { outcome } = run(answer);
				await expect(outcome).resolves.toEqual(expect.any(String));
			}
		});
	});

	describe('aborting', () => {
		it('stops when the caller aborts', async () => {
			const signal = { aborted: false };
			let calls = 0;
			const { outcome } = run(
				async () => {
					calls += 1;
					if (calls === 2) signal.aborted = true;
					return { status: 'pending' };
				},
				{ signal }
			);
			await expect(outcome).resolves.toBe('timeout');
			expect(calls).toBe(2);
		});

		it('hands the signal to redeem so an in-flight adopt can bail', async () => {
			// redeemVerificationClaim mutates global auth state (bearer, user,
			// entitlement). If the user gave up and signed into another account
			// while a request was in flight, adopting would silently clobber it —
			// so redeem needs to see the same signal the loop does.
			const signal = { aborted: false };
			const seen: boolean[] = [];
			const { outcome } = run(
				async (_claim, sig) => {
					seen.push(sig === signal);
					signal.aborted = true;
					return { status: 'pending' };
				},
				{ signal }
			);
			await outcome;
			expect(seen).toEqual([true]);
		});

		it('makes no request at all when aborted before it starts', async () => {
			const signal = { aborted: true };
			const redeem = vi.fn(pending);
			const { outcome } = run(redeem, { signal });
			await expect(outcome).resolves.toBe('timeout');
			expect(redeem).not.toHaveBeenCalled();
		});
	});
});
