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

/** The pending signup this tab is waiting on. */
export interface PendingVerification {
	claim: string;
	/** The address the link went to, so a reload can name it again. */
	email: string;
}

/**
 * sessionStorage, not localStorage. The claim belongs to THIS onboarding attempt
 * in THIS tab: it should survive a reload (so a refresh on the inbox screen
 * keeps waiting) but never outlive the tab, and never sit around on a shared
 * device where the next person's flow could inherit it.
 *
 * The email rides along because it is the one thing the awaiting screen needs
 * that isn't otherwise recoverable after a reload — and getting it wrong means
 * showing somebody a different address than the one the link went to.
 */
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

/** What the server says about a claim. Mirrors the plugin's response union. */
export type VerificationClaimStatus = 'pending' | 'verified' | 'expired';

export interface VerificationClaimResult {
	status: VerificationClaimStatus;
}

/**
 * How a poll run ended.
 * - `verified` — the address was verified and a session was adopted.
 * - `expired`  — the claim lapsed or was already spent server-side.
 * - `timeout`  — the budget ran out. The ONLY terminal outcome that a transport
 *                problem can produce, deliberately (see below).
 * - `no-claim` — there was nothing to poll with: an API too old to issue claims,
 *                a proxy stripping the header, or storage we can't read. The
 *                caller must degrade SILENTLY here — the user was never promised
 *                a wait, so there is nothing to report ending.
 */
export type VerificationPollOutcome = 'verified' | 'expired' | 'timeout' | 'no-claim';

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

/**
 * Thrown by `redeem` when the server asked us to slow down (429) or was briefly
 * broken (5xx). Distinct from a network failure only in that it may carry a
 * `Retry-After`; both are treated as transient.
 */
export class VerificationRetryLater extends Error {
	constructor(readonly retryAfterMs?: number) {
		super('Verification check deferred');
		this.name = 'VerificationRetryLater';
	}
}

export interface PollVerificationOptions {
	/**
	 * Ask the server about the claim, and — when the answer is `verified` —
	 * adopt the session it returns before resolving. Adoption belongs to the
	 * caller's auth store, so the loop itself never touches a session token.
	 * Rejects on transport failure, or with {@link VerificationRetryLater} when
	 * the server asked us to back off.
	 */
	redeem: (claim: string, signal: { aborted: boolean }) => Promise<VerificationClaimResult>;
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
 * Poll a claim until the address is verified, the claim dies, or the budget runs
 * out. Never throws: every failure mode resolves to an outcome.
 *
 * ## Transport failure is never terminal on its own
 *
 * An earlier revision gave up after five consecutive errors, which with backoff
 * was 72 seconds — so closing a laptop lid to go and fetch your phone, or a wifi
 * link that hadn't re-associated, permanently killed a wait with thirteen
 * minutes of budget left. Worse, a 429 was indistinguishable from being offline,
 * and since the per-IP ceiling is shared by everyone behind one NAT, the rate
 * limiter could act as a kill switch on the very feature it was protecting.
 *
 * So retry policy and terminal state are now separate concerns: errors and 429s
 * back off (honouring `Retry-After` when offered) and keep waiting; only the
 * budget ends the run. The cost of being wrong in this direction is a spinner
 * that runs its 14 minutes against a dead server — and the copy already tells
 * the user the manual path is right there.
 */
export async function pollVerificationClaim(
	opts: PollVerificationOptions
): Promise<VerificationPollOutcome> {
	const claim = opts.claim === undefined ? getVerificationClaim() : opts.claim;
	if (!claim) return 'no-claim';
	// A claim we have stopped polling is a live credential nobody is watching.
	// `verified` clears it in the auth store (it is spent server-side by then);
	// the terminal branches here clear it because up to a minute of TTL can
	// remain, and this may well be a shared device.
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
		// Wait FIRST: nobody has read their email in the 200ms since they tapped
		// "create account", so an immediate call is pure noise.
		await sleep(delay);
		if (signal.aborted) break;

		let result: VerificationClaimResult;
		try {
			result = await opts.redeem(claim, signal);
		} catch (e) {
			// Offline, a blip, or the rate limiter. Back off and keep waiting.
			if (signal.aborted) break;
			const retryAfter = e instanceof VerificationRetryLater ? e.retryAfterMs : undefined;
			delay = Math.min(Math.max(retryAfter ?? delay * BACKOFF_FACTOR * 2, delay), MAX_DELAY_MS);
			// The budget is checked AFTER the attempt, so the last thing we ever do
			// is ask — someone who verified at 13:50 and reopens the lid at 14:05
			// still gets a real answer instead of an unconditional timeout.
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
