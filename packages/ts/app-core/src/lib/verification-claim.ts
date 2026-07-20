// The client half of the verification claim (see the API's
// verification-claim.plugin.ts for the mechanism and its security argument).
//
// Onboarding is build-first, so in production a guest finishes all four acts
// and only THEN makes an account — which, with verification required, creates
// no session. Rather than send them away to verify and log in (three context
// switches and a re-auth at the moment of peak commitment), signup hands back a
// short-lived claim and we quietly poll it while the "check your inbox" screen
// is up. The moment they click the link, on this device or any other, the poll
// trades the claim for a real session and the finishing save runs itself.
//
// This module is deliberately leaf-level: storage plus a pure, injectable poll
// loop, so it can be unit-tested and so `auth-client` can import it without a
// cycle. The network call and session adoption live in auth.svelte.ts.

/** Response header a session-less signup uses to hand back a claim. */
export const CLAIM_HEADER = 'set-verification-claim';

const KEY = 'pendi_verification_claim';

/**
 * sessionStorage, not localStorage. The claim belongs to THIS onboarding attempt
 * in THIS tab: it should survive a reload (so a refresh on the inbox screen
 * keeps waiting) but never outlive the tab, and never sit around on a shared
 * device where the next person's flow could inherit it.
 */
export function setVerificationClaim(claim: string): void {
	try {
		sessionStorage.setItem(KEY, claim);
	} catch {
		/* private mode / no storage — polling just won't survive a reload */
	}
}

export function getVerificationClaim(): string | null {
	try {
		return sessionStorage.getItem(KEY);
	} catch {
		return null;
	}
}

export function clearVerificationClaim(): void {
	try {
		sessionStorage.removeItem(KEY);
	} catch {
		/* ignore */
	}
}

/** What the server says about a claim. Mirrors the plugin's response union. */
export type VerificationClaimStatus = 'pending' | 'verified' | 'expired';

export interface VerificationClaimResult {
	status: VerificationClaimStatus;
}

/**
 * How a poll run ended.
 * - `verified` — the address was verified and a session was adopted.
 * - `expired`  — the claim lapsed or was already spent server-side.
 * - `timeout`  — we hit the budget while still pending (the user is slow, or
 *                never coming back to this tab).
 * - `unavailable` — repeated transport failures, or nothing to poll with.
 * Only `verified` continues the flow; every other outcome falls back to the
 * manual "verify, then log in" path, which never stopped working.
 */
export type VerificationPollOutcome = 'verified' | 'expired' | 'timeout' | 'unavailable';

/** First wait, before the user could plausibly have reached their inbox. */
const FIRST_DELAY_MS = 3_000;
/** Gentle geometric backoff, so a slow inbox trip doesn't mean hundreds of calls. */
const BACKOFF_FACTOR = 1.5;
const MAX_DELAY_MS = 20_000;
/**
 * Total budget. Deliberately just under the server's 15-minute claim TTL, so we
 * stop while the claim is still alive rather than discovering it died — the
 * screen can then say something true and calm instead of erroring.
 */
const BUDGET_MS = 14 * 60 * 1000;
/** Consecutive transport failures we tolerate before giving the user the manual path. */
const MAX_CONSECUTIVE_ERRORS = 5;

export interface PollVerificationOptions {
	/**
	 * Ask the server about the claim, and — when the answer is `verified` —
	 * adopt the session it returns before resolving. Adoption belongs to the
	 * caller's auth store, so the loop itself never touches a session token.
	 * Rejects on transport or rate-limit failure.
	 */
	redeem: (claim: string) => Promise<VerificationClaimResult>;
	/** The claim to poll with. Defaults to whatever signup stashed. */
	claim?: string | null;
	/** Stop early (component unmounted, user navigated away). */
	signal?: { aborted: boolean };
	/** Injectable for tests. */
	sleep?: (ms: number) => Promise<void>;
	now?: () => number;
}

const defaultSleep = (ms: number): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Poll a claim until the address is verified, the claim dies, or we run out of
 * budget. Never throws: every failure mode resolves to an outcome, because the
 * caller's job on anything but `verified` is identical (show the manual path).
 */
export async function pollVerificationClaim(
	opts: PollVerificationOptions
): Promise<VerificationPollOutcome> {
	const claim = opts.claim === undefined ? getVerificationClaim() : opts.claim;
	if (!claim) return 'unavailable';

	const sleep = opts.sleep ?? defaultSleep;
	const now = opts.now ?? (() => Date.now());
	const startedAt = now();
	let delay = FIRST_DELAY_MS;
	let consecutiveErrors = 0;

	while (!opts.signal?.aborted) {
		// Wait FIRST: nobody has read their email in the 200ms since they tapped
		// "create account", so an immediate call is pure noise.
		await sleep(delay);
		if (opts.signal?.aborted) break;
		if (now() - startedAt > BUDGET_MS) return 'timeout';

		let result: VerificationClaimResult;
		try {
			result = await opts.redeem(claim);
			consecutiveErrors = 0;
		} catch {
			// Offline, a blip, or the rate limiter. Back off harder and try again;
			// give up only if it keeps failing, so a flaky minute doesn't strand
			// someone whose email is about to arrive.
			consecutiveErrors += 1;
			if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) return 'unavailable';
			delay = Math.min(delay * BACKOFF_FACTOR * 2, MAX_DELAY_MS);
			continue;
		}

		if (result.status === 'verified') return 'verified';
		if (result.status === 'expired') return 'expired';

		delay = Math.min(delay * BACKOFF_FACTOR, MAX_DELAY_MS);
	}
	return 'timeout';
}
