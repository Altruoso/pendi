// The client half of the verification claim; the API's verification-claim.plugin.ts
// holds the mechanism and its security argument. Onboarding is build-first, so an
// account is made LAST and, with verification required, creates no session — the
// short-lived claim signup hands back is what lets a click on any device finish the
// save here. The network call and session adoption live in auth.svelte.ts.

/** Response header a session-less signup hands a claim back on. */
export const CLAIM_HEADER = 'set-verification-claim';

const KEY = 'pendi_verification_claim';

export interface PendingVerification {
	claim: string;
	/** The address the link went to, so a reload can name it again. */
	email: string;
}

/** sessionStorage, not localStorage: the claim must survive a reload of the inbox
 *  screen, never outlive the tab, and never sit on a shared device for the next
 *  person's flow to inherit. */
export function setVerificationClaim(claim: string): void {
	// The auth client sets this from a response header, before the caller knows
	// which address it was for; `rememberVerificationEmail` fills that in.
	writePending({ claim, email: getPendingVerification()?.email ?? '' });
}

/** Record which address the pending claim's link was sent to. */
export function rememberVerificationEmail(email: string): void {
	const pending = getPendingVerification();
	if (pending) writePending({ ...pending, email });
}

function writePending(pending: PendingVerification): void {
	try {
		sessionStorage.setItem(KEY, JSON.stringify(pending));
	} catch {
		/* private mode / no storage — polling just won't survive a reload */
	}
}

export function getPendingVerification(): PendingVerification | null {
	try {
		const raw = sessionStorage.getItem(KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as Partial<PendingVerification>;
		if (!parsed || typeof parsed.claim !== 'string' || !parsed.claim) return null;
		return { claim: parsed.claim, email: typeof parsed.email === 'string' ? parsed.email : '' };
	} catch {
		return null;
	}
}

export function getVerificationClaim(): string | null {
	return getPendingVerification()?.claim ?? null;
}

export function clearVerificationClaim(): void {
	try {
		sessionStorage.removeItem(KEY);
	} catch {
		/* ignore */
	}
}

/** Mirrors the plugin's response union. */
export type VerificationClaimStatus = 'pending' | 'verified' | 'expired';

export interface VerificationClaimResult {
	status: VerificationClaimStatus;
}

/**
 * How a poll run ended.
 * - `verified` — verified, and a session was adopted.
 * - `expired`  — the claim lapsed or was already spent server-side.
 * - `timeout`  — the budget ran out. Deliberately the only terminal outcome a
 *                transport problem can produce.
 * - `no-claim` — nothing to poll with (an API too old to issue claims, a proxy
 *                stripping the header, unreadable storage). The caller must degrade
 *                SILENTLY: the user was never promised a wait.
 */
export type VerificationPollOutcome = 'verified' | 'expired' | 'timeout' | 'no-claim';

const FIRST_DELAY_MS = 3_000;
const BACKOFF_FACTOR = 1.5;
const MAX_DELAY_MS = 20_000;
/** Just under the server's 15-minute claim TTL, so the run stops while the claim
 *  is still alive rather than discovering it died. */
const BUDGET_MS = 14 * 60 * 1000;

/** Thrown by `redeem` when the server asked us to slow down (429) or was briefly
 *  broken (5xx). Distinct from a network failure only in that it may carry a
 *  `Retry-After`; both are transient. */
export class VerificationRetryLater extends Error {
	constructor(readonly retryAfterMs?: number) {
		super('Verification check deferred');
		this.name = 'VerificationRetryLater';
	}
}

export interface PollVerificationOptions {
	/** Adopt the session BEFORE resolving `verified` — adoption belongs to the
	 *  caller's auth store, so this loop never touches a token. Rejects on transport
	 *  failure, or with {@link VerificationRetryLater} to back off. */
	redeem: (claim: string, signal: { aborted: boolean }) => Promise<VerificationClaimResult>;
	/** Defaults to whatever signup stashed. */
	claim?: string | null;
	signal?: { aborted: boolean };
	sleep?: (ms: number) => Promise<void>;
	now?: () => number;
}

const defaultSleep = (ms: number): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Poll a claim until the address is verified, the claim dies, or the budget runs
 * out. Never throws: every failure mode resolves to an outcome.
 *
 * Retry policy and terminal state are separate concerns. Errors and 429s back off
 * (honouring `Retry-After` when offered) and keep waiting; ONLY the budget ends a
 * run. Giving up after N consecutive failures instead kills a wait with twelve
 * minutes left because a laptop lid closed — and a 429 is indistinguishable from
 * being offline, so the per-IP ceiling, shared by everyone behind one NAT, would
 * act as a kill switch on the feature it protects.
 */
export async function pollVerificationClaim(
	opts: PollVerificationOptions
): Promise<VerificationPollOutcome> {
	const claim = opts.claim === undefined ? getVerificationClaim() : opts.claim;
	if (!claim) return 'no-claim';
	// A claim nobody is polling is a live credential nobody is watching, and up to
	// a minute of TTL can remain on it. (`verified` is cleared in the auth store,
	// where it is spent server-side by then.)
	const settle = (outcome: VerificationPollOutcome): VerificationPollOutcome => {
		if (outcome !== 'verified') clearVerificationClaim();
		return outcome;
	};

	const sleep = opts.sleep ?? defaultSleep;
	const now = opts.now ?? (() => Date.now());
	const signal = opts.signal ?? { aborted: false };
	const startedAt = now();
	let delay = FIRST_DELAY_MS;

	while (!signal.aborted) {
		// Wait FIRST: nobody read their email in the 200 ms since they tapped
		// "create account".
		await sleep(delay);
		if (signal.aborted) break;

		let result: VerificationClaimResult;
		try {
			result = await opts.redeem(claim, signal);
		} catch (e) {
			if (signal.aborted) break;
			const retryAfter = e instanceof VerificationRetryLater ? e.retryAfterMs : undefined;
			delay = Math.min(Math.max(retryAfter ?? delay * BACKOFF_FACTOR * 2, delay), MAX_DELAY_MS);
			// Checked AFTER the attempt, so the last thing this ever does is ask:
			// somebody who verified at 13:50 and reopens the lid at 14:05 gets a
			// real answer rather than an unconditional timeout.
			if (now() - startedAt > BUDGET_MS) return settle('timeout');
			continue;
		}
		if (signal.aborted) break;

		if (result.status === 'verified') return settle('verified');
		if (result.status === 'expired') return settle('expired');

		if (now() - startedAt > BUDGET_MS) return settle('timeout');
		delay = Math.min(delay * BACKOFF_FACTOR, MAX_DELAY_MS);
	}
	// Aborted: the caller is tearing down (unmount, navigation), NOT giving up,
	// so the claim stays put for whoever resumes the wait.
	return 'timeout';
}
