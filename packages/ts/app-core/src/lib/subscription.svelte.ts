import {
	entitlementHasActivePaidSource,
	type BillingPrice,
	type EntitlementDTO,
	type ManagementPlatform,
	type SubStatus,
	type SubTier,
	type UsageSummary
} from '@pendi/types';
import { api } from './api.js';
import { runtime } from './runtime.js';
import { onLive, onLiveReconnect } from './live.js';
import { auth } from './auth.svelte.js';
import { getAuthClient } from './auth-client.js';
import { celebrate } from './confetti.js';

/**
 * Reactive entitlement state for the hosted-AI paywall. ONE source of truth the
 * whole app reads to decide whether Pendi AI is available to this user.
 *
 * The paywall gates ONLY Pendi-hosted AI. BYOK / on-device (local) mode is
 * exempt by construction — `runtime.mode() === 'on-device'` short-circuits every
 * read to fully-entitled, so a local profile is never sent to a paywall (and the
 * fetch is skipped entirely). A signed-out hosted user is NOT entitled (fail
 * closed) so an upsell never flashes as "available".
 *
 * Hydrated on `auth.restore()` / login (see auth.svelte.ts) and refetched on the
 * coarse `subscription.changed` SSE — the client never trusts the event payload,
 * it always re-reads `GET /subscription`.
 */
const LOCAL_ENTITLED: EntitlementDTO = {
	aiEntitled: true,
	tier: 'comp',
	managementPlatform: 'none',
	manageOn: 'none'
};

/** How long a store grant may lag its charge — the confetti stays armed this
 *  long AND won't re-fire within it, so one grant yields exactly one burst even
 *  when the SSE hydrate and a follow-up Restore tap both see it. */
const CELEBRATE_WINDOW_MS = 5 * 60_000;

class SubscriptionStore {
	/** The last authoritative view fetched from the server (hosted mode only). */
	private dto = $state<EntitlementDTO | null>(null);
	/** True once a hydrate has settled (or was skipped for local / signed-out). */
	loaded = $state(false);
	/** Coalesces concurrent hydrates — awaiting always resolves after the current
	 *  fetch settles, so a caller that awaits reads the freshest state. */
	private inflight: Promise<void> | null = null;
	/** Bumped on every reset (logout/account switch); an in-flight hydrate that
	 *  started under an older epoch discards its result, so a slow fetch for the
	 *  previous account can never write its entitlement over the new one. */
	private epoch = 0;
	/** While `> Date.now()`, the next false→true `aiEntitled` transition fires
	 *  the AI-unlocked confetti exactly once. Armed by the store purchase/restore
	 *  surfaces (see {@link celebrateOnEntitlement}) because a store grant can lag
	 *  the charge — the server-side `subscription.changed` SSE re-hydrates and the
	 *  celebration lands then. Default 0 → NEVER fires unless a purchase armed it,
	 *  so an ordinary cold-start hydrate of an already-entitled user is silent. */
	private celebrateArmedUntil = 0;
	/** When the last confetti burst fired. The arm path, the immediate path, and
	 *  a following "tap Restore again" can all observe the SAME grant, so a shared
	 *  cooldown collapses them to one burst per {@link CELEBRATE_WINDOW_MS}. */
	private lastCelebratedAt = 0;

	/** Standalone (BYOK / on-device) — never paywalled, no hosted server to ask.
	 *  The paywall gates ONLY Pendi-hosted AI. */
	private get local(): boolean {
		const mode = runtime.mode();
		return mode === 'on-device' || mode === 'byok';
	}

	/** The effective entitlement view: a fully-entitled stand-in in local mode,
	 *  else the last fetched DTO (null until the first hosted hydrate). */
	get current(): EntitlementDTO | null {
		return this.local ? LOCAL_ENTITLED : this.dto;
	}

	/** Whether Pendi AI is available to this user. Local → always true; hosted
	 *  signed-out / pre-hydrate → false (fail closed). */
	get aiEntitled(): boolean {
		return this.local ? true : (this.dto?.aiEntitled ?? false);
	}

	get tier(): SubTier {
		return this.current?.tier ?? 'free';
	}
	get status(): SubStatus | undefined {
		return this.current?.status;
	}
	get usage(): UsageSummary | undefined {
		return this.current?.usage;
	}
	get managementPlatform(): ManagementPlatform {
		return this.current?.managementPlatform ?? 'none';
	}
	get manageOn(): ManagementPlatform {
		return this.current?.manageOn ?? 'none';
	}
	get billingWarning(): string | undefined {
		return this.current?.billingWarning;
	}
	/** While trialing: when the free window ends (provider-agnostic). For a FREE
	 *  user still inside their one identity window (a returning delete →
	 *  re-signup), the ORIGINAL window end. */
	get trialEndsAt(): string | undefined {
		return this.current?.trialEndsAt;
	}
	get expiresAt(): string | undefined {
		return this.current?.expiresAt;
	}
	get cancelAtPeriodEnd(): boolean {
		return this.current?.cancelAtPeriodEnd ?? false;
	}
	get duplicateBilling(): boolean {
		return this.current?.duplicateBilling ?? false;
	}
	/** Whether this identity may still START — or resume — its ONE free trial:
	 *  never trialed, or still inside the single 7-day window its first
	 *  activation opened (one trial per identity, EVER; no cumulative budget).
	 *  Drives the upsell CTA copy so a spent identity is never promised a trial.
	 *  Only meaningful while unentitled; defaults true when unknown (local, or
	 *  pre-hydrate). A returning eligible user's window end arrives as
	 *  `trialEndsAt` — render "runs until {date}", never a fresh 7 days. */
	get trialEligible(): boolean {
		return this.local ? true : (this.dto?.trialEligible ?? true);
	}

	/** True while the user has AI, but a card/dunning issue needs attention. */
	get hasBillingWarning(): boolean {
		return !!this.billingWarning;
	}

	/**
	 * Single-biller exclusivity: whether ANY paid billing method (web Dodo or a
	 * store) still OWNS this account's subscription — even one granting no
	 * access right now. Two shapes count: the DTO's live paid source (see
	 * `entitlementHasActivePaidSource`), and the withheld repeat-identity trial —
	 * a `noFreeTrial` source bills but grants nothing, so the server surfaces NO
	 * source/status for it, yet still routes management to it (`manageOn` stays
	 * non-'none' while unentitled). While true, every OTHER method's purchase
	 * surface must refuse up front; only after the old method fully ends may a
	 * new one start.
	 */
	get hasActivePaidSource(): boolean {
		if (this.local) return false;
		const dto = this.dto;
		if (!dto) return false;
		if (entitlementHasActivePaidSource(dto, Date.now())) return true;
		return !dto.aiEntitled && dto.manageOn !== 'none';
	}

	/**
	 * Load the entitlement view. Local mode skips the fetch (entitled by
	 * construction); a signed-out hosted user clears to not-entitled (fail
	 * closed). A transient fetch failure keeps the last-known view so a network
	 * blip never suddenly paywalls an entitled user.
	 */
	async hydrate(): Promise<void> {
		if (this.local) {
			this.loaded = true;
			return;
		}
		if (!auth.isLoggedIn) {
			this.dto = null;
			this.loaded = true;
			return;
		}
		if (this.inflight) return this.inflight;
		const startedEpoch = this.epoch;
		const wasEntitled = this.aiEntitled;
		this.inflight = (async () => {
			try {
				const dto = await api.getEntitlement();
				// A reset (logout/account switch) during the fetch bumped the epoch —
				// drop this now-stale result so it can't grant the OLD account's
				// entitlement to whoever is signed in now.
				if (startedEpoch === this.epoch) {
					this.dto = dto;
					// AI just turned on and a purchase armed a celebration → rain
					// confetti once (the server-agreed moment, not the charge). Guarded
					// on the false→true edge so re-hydrates on an already-entitled user
					// never re-fire it.
					if (this.celebrateArmedUntil > Date.now() && !wasEntitled && this.aiEntitled) {
						this.fireCelebration();
					}
				}
			} catch {
				// Keep the last-known DTO on a blip; only an explicit signed-out clears.
			} finally {
				// Only clear these if no reset landed mid-flight; after a reset a newer
				// hydrate owns `inflight`/`loaded` and this stale one must not clobber it.
				if (startedEpoch === this.epoch) {
					this.inflight = null;
					this.loaded = true;
				}
			}
		})();
		return this.inflight;
	}

	/** Clear on logout so the next account starts from a fresh (fail-closed) read.
	 *  Bumps the epoch so any in-flight hydrate for the old account is discarded. */
	reset(): void {
		this.epoch += 1;
		this.inflight = null;
		this.dto = null;
		this.loaded = false;
		this.celebrateArmedUntil = 0;
		this.lastCelebratedAt = 0;
	}

	/**
	 * Celebrate the moment Pendi AI turns on. Fires the confetti NOW when the
	 * server already agrees the user is entitled; otherwise ARMS it so the next
	 * entitlement gain (via the `subscription.changed` SSE re-hydrate) celebrates
	 * exactly once, within a 5-minute window. Called by the store purchase/restore
	 * surfaces — a store grant can trail the charge, so we celebrate when the
	 * server confirms, never on the raw receipt. Do NOT call it for the
	 * withheld-repeat-trial state (AI stays off for the store's whole free period,
	 * so there is nothing imminent to celebrate).
	 */
	celebrateOnEntitlement(): void {
		if (this.aiEntitled) {
			this.fireCelebration();
			return;
		}
		this.celebrateArmedUntil = Date.now() + CELEBRATE_WINDOW_MS;
	}

	/** Rain the confetti, at most once per {@link CELEBRATE_WINDOW_MS}. Both the
	 *  immediate path and the armed hydrate-transition path route through here, so
	 *  a single grant seen by several code paths (SSE hydrate, then a Restore tap)
	 *  yields exactly one burst. Also disarms — the grant has been celebrated. */
	private fireCelebration(): void {
		const now = Date.now();
		this.celebrateArmedUntil = 0;
		if (now - this.lastCelebratedAt < CELEBRATE_WINDOW_MS) return;
		this.lastCelebratedAt = now;
		celebrate();
	}
}

export const subscription = new SubscriptionStore();

// Refetch on any entitlement change (trial started, charged, cancelled, comp
// granted/revoked, …). The event is payload-less on purpose — we re-read the
// authoritative `GET /subscription` rather than trust anything in the event.
onLive('subscription.changed', () => void subscription.hydrate());

// A dropped SSE stream can silently miss a `subscription.changed` (a checkout
// finishing in another tab, a store purchase confirming from another device,
// an admin grant). Two safety nets keep the view fresh — they are what make
// openBillingUrl's "returning to the app flips entitlement" promise true:
//  1. re-hydrate when the live stream RECONNECTS after a drop;
//  2. re-hydrate when the app regains focus/visibility, throttled to one per
//     5s and guarded to a visible, signed-in, server-backed session.
onLiveReconnect(() => void subscription.hydrate());

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
	let lastFocusHydrate = 0;
	const rehydrate = (): void => {
		if (document.visibilityState !== 'visible') return;
		if (!auth.isLoggedIn) return;
		const mode = runtime.mode();
		if (mode === 'on-device' || mode === 'byok') return;
		const now = Date.now();
		if (now - lastFocusHydrate < 5_000) return;
		lastFocusHydrate = now;
		void subscription.hydrate();
	};
	document.addEventListener('visibilitychange', rehydrate);
	window.addEventListener('focus', rehydrate);
}

// ── Dodo hosted checkout / portal (better-auth dodopaymentsClient plugin) ──────
// The published client plugin only infers server endpoints (`$InferServerPlugin`),
// so the `dodopayments.*` actions aren't in the auth client's static type. We
// narrow them here in ONE place with a typed cast, and expose clean helpers.

interface DodoAuthActions {
	// The hosted-checkout SESSION endpoint (`/dodopayments/checkout-session`):
	// derives the customer from the logged-in session and lets Dodo's page collect
	// billing. NOT `checkout` (`/dodopayments/checkout`), which is the dynamic flow
	// that requires `billing` + `customer` in the body (400s with just a slug).
	checkoutSession: (opts: { slug?: string; productId?: string; referenceId?: string }) => Promise<{
		data?: { url?: string; redirect?: boolean } | null;
		error?: { message?: string; status?: number; code?: string } | null;
	}>;
	customer: {
		portal: () => Promise<{
			data?: { url?: string; redirect?: boolean } | null;
			error?: { message?: string } | null;
		}>;
	};
}

function dodo(): DodoAuthActions {
	return (getAuthClient() as unknown as { dodopayments: DodoAuthActions }).dodopayments;
}

/**
 * Send the user to a Dodo billing URL (checkout or portal). The native shell
 * opens it in the SYSTEM browser: an in-WebView payment page traps the user with
 * no browser chrome (no address bar to verify, no back), and store anti-steering
 * aside, card entry belongs in a real browser. Web just redirects the tab. After
 * paying/cancelling the user returns to the app and the `subscription.changed`
 * SSE, the reconnect re-hydrate, and the throttled focus/visibility re-hydrate
 * (all wired above) flip their entitlement — no deep-link needed.
 */
async function openBillingUrl(url: string): Promise<void> {
	if (typeof window === 'undefined') return;
	const openExternal = runtime.openExternal();
	if (openExternal) {
		await openExternal(url);
		return;
	}
	window.location.href = url;
}

/**
 * Open Dodo hosted checkout for the plan `slug` (default `pendi`). The endpoint
 * answers with the hosted-checkout URL; we navigate the tab to it. Throws on a
 * provider error so the caller can surface it. (Web only — a native shell should
 * open this in the system browser via a one-time-token handoff instead.)
 */
export async function startCheckout(
	slug = 'pendi',
	origin: 'onboarding' | 'resub' = 'resub'
): Promise<void> {
	// One subscription per user — and ONE BILLING METHOD at a time: if the
	// caller is already entitled, or ANY paid method still owns the sub (even
	// one granting no access yet — a withheld repeat-identity trial, a paused
	// store sub), never open a second checkout (that would mint the duplicate
	// the server then has to cancel). A web/Dodo-managed subscriber goes to the
	// portal to self-manage; a store-managed sub is handled on its own platform
	// (the purchase surfaces render the compliant affordance), so just no-op.
	if (subscription.aiEntitled || subscription.hasActivePaidSource) {
		if (subscription.manageOn === 'web') await openBillingPortal();
		return;
	}
	// Remember WHERE checkout began so the return page reacts correctly: a
	// re-subscription lands on (and celebrates in) the Pendi tab; onboarding
	// celebrates on the return screen and stays in its own flow. sessionStorage
	// survives the full-page hop out to Dodo and back (same tab, same origin).
	try {
		if (typeof sessionStorage !== 'undefined')
			sessionStorage.setItem('pendi_checkout_origin', origin);
	} catch {
		// Private mode / storage blocked: the return page falls back to the safe
		// (onboarding-style) path, so this is non-fatal.
	}
	// Pass our userId as referenceId so the confirming webhook maps back to THIS
	// user via `metadata.referenceId` (see dodo.provider resolveUserId) — works even
	// for accounts created before Dodo existed (no dodoCustomerId yet), instead of
	// relying on customer-id matching alone.
	const res = await dodo().checkoutSession({ slug, referenceId: auth.user?.id });
	if (res?.error) {
		// The server 409s when an active paid source already exists — e.g. a repeat
		// signup still inside a `noFreeTrial` trial (active sub, but no AI access
		// yet) this client's view had missed. Re-read the truth, then only a
		// WEB-managed sub may open the Dodo portal from here — a store-managed sub
		// is managed on its own platform, and the refreshed DTO flips the purchase
		// surfaces into their block state with the compliant affordance.
		if (res.error.status === 409 || res.error.code === 'ALREADY_SUBSCRIBED') {
			await subscription.hydrate();
			if (subscription.manageOn === 'web') await openBillingPortal();
			return;
		}
		throw new Error(res.error.message ?? 'Could not start checkout.');
	}
	const url = res?.data?.url;
	if (url) {
		await openBillingUrl(url);
		return;
	}
	// No URL and no error means the plugin already redirected (or isn't wired);
	// nothing more to do here.
}

/** Open the Dodo customer portal (self-manage: update card, cancel). The single
 *  self-serve cancel path — surfaced from Settings so cancelling is always one
 *  tap away (fair to the customer). Native opens it in the system browser. */
export async function openBillingPortal(): Promise<void> {
	const res = await dodo().customer.portal();
	if (res?.error) throw new Error(res.error.message ?? 'Could not open the billing portal.');
	const url = res?.data?.url;
	if (url) await openBillingUrl(url);
}

// ── Price formatting (shared by the upsell + onboarding disclosure) ────────────

/** Format a price (minor units, e.g. 1000 → "$10") for display. Drops cents when
 *  the amount is whole so a flat $10/mo reads clean. */
export function formatBillingPrice(price: BillingPrice): string {
	const major = price.amount / 100;
	try {
		return new Intl.NumberFormat(undefined, {
			style: 'currency',
			currency: price.currency || 'USD',
			minimumFractionDigits: Number.isInteger(major) ? 0 : 2,
			maximumFractionDigits: 2
		}).format(major);
	} catch {
		// Unknown currency code → a plain amount + code.
		return `${major} ${price.currency || 'USD'}`;
	}
}

/** The recurring price decomposed to a per-day figure (month / 30.4, year /
 *  365) — the honest low anchor beside the exact recurring amount, never a
 *  replacement for it and never applied to the free-trial period. Sub-$1
 *  amounts keep their cents via the same Intl formatting. */
export function formatPerDayPrice(price: BillingPrice): string {
	const days = price.interval === 'year' ? 365 : 30.4;
	const perDay = price.amount / 100 / days;
	try {
		return new Intl.NumberFormat(undefined, {
			style: 'currency',
			currency: price.currency || 'USD',
			minimumFractionDigits: perDay >= 1 && Number.isInteger(perDay) ? 0 : 2,
			maximumFractionDigits: 2
		}).format(perDay);
	} catch {
		return `${perDay.toFixed(2)} ${price.currency || 'USD'}`;
	}
}

/** "month" | "year" for the billing interval (used after the price: "$10/mo"). */
export function billingIntervalLabel(price: BillingPrice): 'month' | 'year' {
	return price.interval === 'year' ? 'year' : 'month';
}

/** Short interval suffix: "mo" | "yr". */
export function billingIntervalShort(price: BillingPrice): 'mo' | 'yr' {
	return price.interval === 'year' ? 'yr' : 'mo';
}
