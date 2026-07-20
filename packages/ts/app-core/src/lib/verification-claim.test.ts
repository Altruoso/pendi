import { describe, expect, it, vi } from 'vitest';
import {
	pollVerificationClaim,
	type VerificationClaimResult,
	type VerificationPollOutcome
} from './verification-claim.js';

/**
 * The poll loop's contract. Time is injected, so these run instantly and assert
 * the thing that actually matters: that a client which never gets its answer
 * gives up cleanly and cheaply instead of hammering the API forever.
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
	answers: () => Promise<VerificationClaimResult>,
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

	describe('giving up', () => {
		it('times out instead of polling forever', async () => {
			const redeem = vi.fn(async () => ({ status: 'pending' }) as VerificationClaimResult);
			const { outcome, clock } = run(redeem);
			await expect(outcome).resolves.toBe('timeout');
			// Bounded in both time and requests: the whole point of the backoff is
			// that a user who never comes back costs the API almost nothing.
			expect(clock.elapsed()).toBeLessThanOrEqual(15 * 60 * 1000);
			expect(redeem.mock.calls.length).toBeLessThan(60);
		});

		it('backs off rather than polling at a fixed fast interval', async () => {
			const redeem = vi.fn(async () => ({ status: 'pending' }) as VerificationClaimResult);
			const { outcome, clock } = run(redeem);
			await outcome;
			// A naive 3s fixed poll over the same window would be ~280 calls.
			const naive = clock.elapsed() / 3000;
			expect(redeem.mock.calls.length).toBeLessThan(naive / 2);
		});

		it('gives up after repeated transport failures', async () => {
			const redeem = vi.fn(async () => {
				throw new Error('network down');
			});
			const { outcome } = run(redeem);
			await expect(outcome).resolves.toBe('unavailable');
			// It retries a few times (a blip must not strand someone) but does not
			// keep retrying a server that is plainly not answering.
			expect(redeem.mock.calls.length).toBeLessThanOrEqual(5);
		});

		it('recovers from a transient failure instead of giving up', async () => {
			let calls = 0;
			const { outcome } = run(async () => {
				calls += 1;
				if (calls <= 2) throw new Error('blip');
				return { status: 'verified' };
			});
			await expect(outcome).resolves.toBe('verified');
		});

		it('reports unavailable when there is no claim to poll with', async () => {
			await expect(
				pollVerificationClaim({
					claim: null,
					redeem: async () => ({ status: 'verified' })
				})
			).resolves.toBe('unavailable');
		});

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

		it('never throws, whatever the server does', async () => {
			for (const answer of [
				async () => {
					throw new Error('boom');
				},
				async () => ({ status: 'expired' }) as VerificationClaimResult,
				async () => ({ status: 'pending' }) as VerificationClaimResult
			]) {
				const { outcome } = run(answer);
				await expect(outcome).resolves.toEqual(expect.any(String));
			}
		});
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
});
