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
 * The stand-in view for standalone (BYOK / on-device) mode, which the paywall
 * never gates: every read short-circuits to this and the hosted fetch is skipped.
 * A signed-out HOSTED user is not entitled — fail closed, so an upsell never
 * flashes as "available".
 */
const LOCAL_ENTITLED: EntitlementDTO = {
	aiEntitled: true,
	tier: 'comp',
	managementPlatform: 'none',
	manageOn: 'none'
};

/** How long a store grant may lag its charge. The confetti stays armed this long
 *  AND won't re-fire within it, so one grant yields exactly one burst even when
 *  the SSE hydrate and a follow-up Restore tap both see it. */
const CELEBRATE_WINDOW_MS = 5 * 60_000;

class SubscriptionStore {
	/** The last authoritative view fetched from the server (hosted mode only). */
	private dto = $state<EntitlementDTO | null>(null);
	/** True once a hydrate has settled, or was skipped for local / signed-out. */
	loaded = $state(false);
	/** Coalesces concurrent hydrates: awaiting always resolves after the current
	 *  fetch settles, so a caller that awaits reads the freshest state. */
	private inflight: Promise<void> | null = null;
	/** Bumped on every reset (logout/account switch). A hydrate that started under
	 *  an older epoch discards its result, so a slow fetch for the previous account
	 *  can never write its entitlement over the new one. */
	private epoch = 0;
	/** While `> Date.now()`, the next false→true `aiEntitled` transition fires the
	 *  AI-unlocked confetti once. Default 0 → it NEVER fires unless a purchase
	 *  armed it ({@link celebrateOnEntitlement}), so an ordinary cold-start hydrate
	 *  of an already-entitled user is silent. */
	private celebrateArmedUntil = 0;
	/** When the last burst fired. The arm path, the immediate path and a following
	 *  "tap Restore again" can all observe the SAME grant, so a shared cooldown
	 *  collapses them to one burst per {@link CELEBRATE_WINDOW_MS}. */
	private lastCelebratedAt = 0;

	/** Standalone (BYOK / on-device): never paywalled, no hosted server to ask. */
	private get local(): boolean {
		const mode = runtime.mode();
		return mode === 'on-device' || mode === 'byok';
	}

	/** The effective view: the local stand-in, else the last fetched DTO — `null`
	 *  until the first hosted hydrate. */
	get current(): EntitlementDTO | null {
		return this.local ? LOCAL_ENTITLED : this.dto;
	}

	/** Whether Pendi AI is available to this user. Hosted signed-out / pre-hydrate
	 *  is false — fail closed. */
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
	/** While trialing: when the free window ends. For a FREE user still inside the
	 *  one window their identity ever gets (a returning delete → re-signup), the
	 *  ORIGINAL window end. */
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
	/** Whether this identity may still START — or resume — its ONE free trial: one
	 *  per identity EVER, with no cumulative budget. Only meaningful while
	 *  unentitled, and defaults TRUE when unknown (local, or pre-hydrate). A
	 *  returning eligible user's window end arrives as `trialEndsAt`: render "runs
	 *  until {date}", never a fresh 7 days. */
	get trialEligible(): boolean {
		return this.local ? true : (this.dto?.trialEligible ?? true);
	}

	get hasBillingWarning(): boolean {
		return !!this.billingWarning;
	}

	/**
	 * Single-biller exclusivity: whether ANY paid method still OWNS this account's
	 * subscription, INCLUDING one granting no access right now. That second shape is
	 * the withheld repeat-identity trial — a `noFreeTrial` source bills but grants
	 * nothing, so the server surfaces no source or status for it and only `manageOn`
	 * gives it away. While this is true, every OTHER method's purchase surface must
	 * refuse up front.
	 */
	get hasActivePaidSource(): boolean {
		if (this.local) return false;
		const dto = this.dto;
		if (!dto) return false;
		if (entitlementHasActivePaidSource(dto, Date.now())) return true;
		return !dto.aiEntitled && dto.manageOn !== 'none';
	}

	/**
	 * Load the entitlement view. A transient fetch failure keeps the last-known one,
	 * so a network blip never suddenly paywalls an entitled user; only an explicit
	 * signed-out clears to not-entitled.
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
				// A reset during the fetch bumped the epoch: drop this stale result so it
				// can't grant the OLD account's entitlement to whoever is signed in now.
				if (startedEpoch === this.epoch) {
					this.dto = dto;
					// The server-agreed moment, not the charge — and on the false→true edge,
					// so a re-hydrate on an already-entitled user never re-fires it.
					if (this.celebrateArmedUntil > Date.now() && !wasEntitled && this.aiEntitled) {
						this.fireCelebration();
					}
				}
			} catch {
				// Keep the last-known DTO on a blip; only an explicit signed-out clears.
			} finally {
				// After a reset a newer hydrate owns `inflight`/`loaded`, and this stale
				// one must not clobber it.
				if (startedEpoch === this.epoch) {
					this.inflight = null;
					this.loaded = true;
				}
			}
		})();
		return this.inflight;
	}

	/** Clear on logout so the next account starts from a fresh, fail-closed read. */
	reset(): void {
		this.epoch += 1;
		this.inflight = null;
		this.dto = null;
		this.loaded = false;
		this.celebrateArmedUntil = 0;
		this.lastCelebratedAt = 0;
	}

	/**
	 * Celebrate the moment Pendi AI turns on: now if the server already agrees,
	 * otherwise ARMED so the next entitlement gain celebrates once. A store grant
	 * can trail the charge, so this waits on the server's confirmation and never
	 * fires off a raw receipt.
	 *
	 * Do NOT call it for the withheld-repeat-trial state — AI stays off for the
	 * store's whole free period, so there is nothing imminent to celebrate.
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
	 *  one grant seen several times yields exactly one burst. */
	private fireCelebration(): void {
		const now = Date.now();
		this.celebrateArmedUntil = 0;
		if (now - this.lastCelebratedAt < CELEBRATE_WINDOW_MS) return;
		this.lastCelebratedAt = now;
		celebrate();
	}
}

export const subscription = new SubscriptionStore();

// The event is payload-less on purpose: this re-reads the authoritative
// `GET /subscription` rather than trust anything in it.
onLive('subscription.changed', () => void subscription.hydrate());

// A dropped SSE stream can silently miss a `subscription.changed` — a checkout
// finishing in another tab, a store purchase confirming from another device, an
// admin grant. The reconnect and focus/visibility re-hydrates below are what make
// openBillingUrl's "returning to the app flips entitlement" promise true.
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

// The better-auth dodopayments client plugin only infers SERVER endpoints
// (`$InferServerPlugin`), so `dodopayments.*` is absent from the auth client's
// static type. Narrowed here, in one place, with a typed cast.

interface DodoAuthActions {
	// The hosted-checkout SESSION endpoint (`/dodopayments/checkout-session`), which
	// derives the customer from the logged-in session. NOT `checkout`
	// (`/dodopayments/checkout`), the dynamic flow that requires `billing` +
	// `customer` in the body and 400s with just a slug.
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
 * Send the user to a Dodo billing URL. The native shell opens it in the SYSTEM
 * browser: an in-WebView payment page traps the user with no browser chrome — no
 * address bar to verify against, no back — and card entry belongs in a real
 * browser. Nothing deep-links back; the re-hydrates wired above are what flip the
 * entitlement when they return.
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
 * Open Dodo hosted checkout for the plan `slug`. Throws on a provider error so the
 * caller can surface it.
 */
export async function startCheckout(
	slug = 'pendi',
	origin: 'onboarding' | 'resub' = 'resub'
): Promise<void> {
	// ONE BILLING METHOD at a time. A second checkout opened while any paid method
	// still owns the sub mints the duplicate the server then has to cancel — and
	// "owns" includes a method granting no access yet, such as a withheld
	// repeat-identity trial. A store-managed sub is managed on its own platform, so
	// only a web-managed one has anywhere to go from here.
	if (subscription.aiEntitled || subscription.hasActivePaidSource) {
		if (subscription.manageOn === 'web') await openBillingPortal();
		return;
	}
	// Where checkout began, so the return page reacts correctly: a re-subscription
	// celebrates in the Pendi tab, onboarding stays in its own flow. sessionStorage
	// survives the full-page hop out to Dodo and back (same tab, same origin).
	try {
		if (typeof sessionStorage !== 'undefined')
			sessionStorage.setItem('pendi_checkout_origin', origin);
	} catch {
		// Private mode / storage blocked: the return page falls back to the safe
		// onboarding-style path, so this is non-fatal.
	}
	// `referenceId` is what maps the confirming webhook back to THIS user
	// (`metadata.referenceId`, see dodo.provider `resolveUserId`), and it works for
	// accounts created before Dodo existed, which have no customer id to match on.
	const res = await dodo().checkoutSession({ slug, referenceId: auth.user?.id });
	if (res?.error) {
		// The server 409s when an active paid source exists that this client's view had
		// missed — a repeat signup still inside a `noFreeTrial` trial, say. Re-read the
		// truth; the refreshed DTO flips the purchase surfaces into their block state.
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
	// No URL and no error means the plugin already redirected, or isn't wired.
}

/** Open the Dodo customer portal. The single self-serve cancel path, surfaced from
 *  Settings so cancelling is always one tap away. */
export async function openBillingPortal(): Promise<void> {
	const res = await dodo().customer.portal();
	if (res?.error) throw new Error(res.error.message ?? 'Could not open the billing portal.');
	const url = res?.data?.url;
	if (url) await openBillingUrl(url);
}

/** Format a price given in MINOR units (1000 → "$10"). Drops the cents when the
 *  amount is whole, so a flat $10/mo reads clean. */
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

/** The recurring price as a per-day figure (month / 30.4, year / 365). It goes
 *  BESIDE the exact recurring amount, never in place of it, and never on the
 *  free-trial period. */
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

export function billingIntervalLabel(price: BillingPrice): 'month' | 'year' {
	return price.interval === 'year' ? 'year' : 'month';
}

export function billingIntervalShort(price: BillingPrice): 'mo' | 'yr' {
	return price.interval === 'year' ? 'yr' : 'mo';
}
