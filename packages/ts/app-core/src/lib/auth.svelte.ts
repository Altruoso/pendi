import type { AuthProviders, User } from '@pendi/types';
import { getAuthClient, getToken, clearToken } from './auth-client.js';
import { authError, signupReason } from './auth-error.js';
import { setToken } from './token.js';
import { runtime } from './runtime.js';
import { notifications } from './notifications.svelte.js';
import { subscription } from './subscription.svelte.js';
import { clearOnboardingDraft } from './onboarding-draft.js';
import { clearPendingConsent } from './consent.js';
import { forgetDevicePosition } from './device-position.js';
import {
	clearVerificationClaim,
	rememberVerificationEmail,
	VerificationRetryLater,
	type VerificationClaimResult,
	type VerificationClaimStatus
} from './verification-claim.js';

export interface SignupInput {
	name: string;
	email: string;
	password: string;
}
export interface LoginInput {
	email: string;
	password: string;
	/** Keep me signed in — a long session vs a short one (Better Auth rememberMe). */
	rememberMe?: boolean;
}

/** A social login provider Pendi supports linking. */
export type SocialProvider = 'discord' | 'google' | 'github' | 'apple';

/** localStorage key holding the last-known social-provider availability, so the
 *  login screen can paint the right buttons on first render instead of flashing
 *  them in once the async /oauth/providers fetch resolves. */
const PROVIDERS_CACHE_KEY = 'pendi_social_providers';

/** Last-known provider availability from a previous session (both-off on a cold
 *  start or unreadable storage). Seeds the initial paint only; the live fetch in
 *  ensureSocialProviders() always runs and reconciles any change. */
function cachedProviders(): AuthProviders {
	if (typeof localStorage === 'undefined')
		return {
			discord: false,
			google: false,
			github: false,
			apple: false,
			emailVerificationRequired: false
		};
	try {
		const raw = localStorage.getItem(PROVIDERS_CACHE_KEY);
		if (raw) {
			const data = JSON.parse(raw) as Partial<AuthProviders>;
			return {
				discord: !!data.discord,
				google: !!data.google,
				github: !!data.github,
				apple: !!data.apple,
				emailVerificationRequired: !!data.emailVerificationRequired
			};
		}
	} catch {
		// Corrupt or blocked storage — fall through to the hidden defaults.
	}
	return {
		discord: false,
		google: false,
		github: false,
		apple: false,
		emailVerificationRequired: false
	};
}

/** Display details for a linked social account (fetched from the provider on demand). */
export interface SocialConnection {
	/** Account email (may be null if the provider exposes none). */
	email: string | null;
	/** Display name — the provider's display/global name, falling back to the handle. */
	name: string;
	/** The @handle, without the @ (Discord has one; Google doesn't → ''). */
	username: string;
	/** Avatar URL (provider CDN), or null. */
	avatar: string | null;
}

/**
 * Reactive auth state for the web app (account required), backed by Better Auth.
 *
 * **Every method here rejects with an {@link AuthError}** — an `Error` carrying
 * `status`, `code` and `detail`, the same three fields `PendiApiError` carries,
 * so `errorMessage` can apply its provenance rules (no 5xx text, no status
 * phrase) to an auth failure exactly as it does to an API one. `detail` is
 * always identical to `message`, which is what makes routing these through
 * `errorMessage` unable to reveal anything a raw `.message` did not. See
 * auth-error.ts for the argument; every throw site below goes through
 * `authError` so the contract cannot be half-true.
 *
 * The two exceptions are deliberate: `VerificationRetryLater` (a typed
 * control-flow signal the poll loop catches by class, never shown to anyone),
 * and a dropped connection — `@better-fetch` does not catch a rejecting `fetch`,
 * so a network failure or an abort propagates out of the client UNWRAPPED, as a
 * real `TypeError` / `AbortError`. That is why it is already refused by
 * `errorMessage`'s `RUNTIME_ERROR_NAMES` and must stay unwrapped: re-wrapping it
 * would erase the `.name` that refusal keys on.
 */
class AuthStore {
	user = $state<User | null>(null);
	/** Whether the signed-in user's email is verified. `null` until a session
	 *  carrying the flag loads; only meaningful while `isLoggedIn`. Drives the
	 *  verify-your-email banner. */
	emailVerified = $state<boolean | null>(null);
	/** True once we've checked for an existing session on load. */
	loaded = $state(false);
	/** Which social providers the server has configured — drives button
	 *  visibility so users never see one that would just error. Seeded from the
	 *  last session's cache so returning users see the buttons on first paint. */
	socialProviders = $state<AuthProviders>(cachedProviders());
	private providersLoaded = false;

	get isLoggedIn(): boolean {
		return this.user !== null;
	}

	/** Fetch (once) which social providers the server offers. On any failure the
	 *  defaults stay (both hidden) and we allow a retry on the next call — social
	 *  is an accelerator, never a gate, so email/password is always present. */
	async ensureSocialProviders(): Promise<void> {
		if (this.providersLoaded) return;
		try {
			const res = await runtime.fetchImpl()(`${runtime.apiUrl()}/oauth/providers`);
			if (res.ok) {
				const data = (await res.json()) as Partial<AuthProviders>;
				this.socialProviders = {
					discord: !!data.discord,
					google: !!data.google,
					github: !!data.github,
					apple: !!data.apple,
					emailVerificationRequired: !!data.emailVerificationRequired
				};
				this.providersLoaded = true;
				// Cache for next time so the buttons render without a flash. Best
				// effort — a full or blocked store just means we flash once again.
				if (typeof localStorage !== 'undefined') {
					try {
						localStorage.setItem(PROVIDERS_CACHE_KEY, JSON.stringify(this.socialProviders));
					} catch {
						// ignore
					}
				}
			}
		} catch {
			// Leave defaults (hidden); retried on the next mount.
		}
	}

	private adopt(user: { id: string; email: string; name: string; emailVerified?: boolean }): void {
		this.user = { id: user.id, email: user.email, name: user.name };
		this.emailVerified = user.emailVerified ?? null;
		this.loaded = true;
		// Re-register this device for push (native FCM/APNs) — only when the user
		// already turned push on in settings; login itself never shows the OS
		// permission prompt. Fire-and-forget so it never blocks the auth flow.
		void notifications.registerIfEnabled();
		// Pull the hosted-AI entitlement so the paywall/upsell surfaces know
		// whether this user has AI, THEN flush any store receipts that arrived
		// before login (buffered by the purchase-updated listener). Dynamic
		// import — auth ⇄ store-purchase would otherwise be a module cycle.
		// Fire-and-forget — never blocks the auth flow.
		void subscription
			.hydrate()
			.then(() => import('./store-purchase.js'))
			.then((m) => m.flushStorePurchases())
			.catch(() => {});
	}

	/** Restore the session from a stored bearer token, if any. */
	async restore(): Promise<void> {
		if (this.loaded) return;
		if (getToken()) {
			const { data } = await getAuthClient().getSession();
			if (data?.user) {
				this.user = {
					id: data.user.id,
					email: data.user.email,
					name: data.user.name
				};
				this.emailVerified = data.user.emailVerified ?? null;
				// Same as adopt(): quiet native re-registration only when the user
				// already opted in — never an OS prompt on session restore.
				void notifications.registerIfEnabled();
				// Hydrate the hosted-AI entitlement for the restored session, then
				// flush store receipts buffered before the session was back (same
				// dynamic-import rationale as adopt()).
				void subscription
					.hydrate()
					.then(() => import('./store-purchase.js'))
					.then((m) => m.flushStorePurchases())
					.catch(() => {});
			} else {
				clearToken();
				this.user = null;
				runtime.authInvalid();
			}
		}
		this.loaded = true;
	}

	/**
	 * Create an account. Returns true if a session was established (the caller
	 * can proceed), false if email verification is required first — in that case
	 * no session/token exists yet, so we DON'T mark the user logged in.
	 */
	async signup(input: SignupInput): Promise<boolean> {
		// A previous attempt's claim must never outlive it: the auth client only
		// SETS a claim when signup issues one, so a stale value left in storage
		// would otherwise be polled against the wrong signup.
		clearVerificationClaim();
		const { data, error } = await getAuthClient().signUp.email(input);
		// `signupReason` swaps Better Auth's "User already exists. Use another
		// email." for Pendi's — same fact, opposite advice. See auth-error.ts.
		if (error || !data)
			throw authError(signupReason(error, 'Could not create account'), error ?? undefined);
		if (getToken()) {
			this.adopt(data.user);
			return true;
		}
		// No session: the auth client has just stashed a claim from the response
		// header. Pair it with the address so a reload of the awaiting screen can
		// name the right inbox.
		rememberVerificationEmail(input.email);
		return false;
	}

	/**
	 * Ask the API whether the pending signup's address has been verified yet, and
	 * adopt the session it mints once it has. The claim was handed back by the
	 * signup response (see verification-claim.ts); it carries no password and is
	 * worthless until someone actually clicks the emailed link.
	 *
	 * Throws on transport failure so the poll loop can back off; a live server
	 * answering "not yet" is a resolved `pending`, not an error.
	 */
	async redeemVerificationClaim(
		claim: string,
		signal?: { aborted: boolean }
	): Promise<VerificationClaimResult> {
		// apiUrl already includes the `/api` prefix; Better Auth lives at `/auth`.
		const base = runtime.apiUrl().replace(/\/+$/, '');
		const res = await runtime.fetchImpl()(`${base}/auth/verification-claim/redeem`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ claim })
		});
		// 429 (the shared per-IP ceiling) and 5xx are "ask again shortly", NOT
		// failures — distinguishing them from a dead network matters because the
		// poll must never treat a rate limit as a reason to stop waiting.
		if (res.status === 429 || res.status >= 500) {
			const header = Number(res.headers.get('retry-after'));
			throw new VerificationRetryLater(
				Number.isFinite(header) && header > 0 ? header * 1000 : undefined
			);
		}
		if (!res.ok)
			throw authError(`Verification check failed (${res.status})`, { status: res.status });
		const data = (await res.json()) as {
			status?: VerificationClaimStatus;
			session?: { token?: string };
			user?: { id: string; email: string; name: string; emailVerified?: boolean };
		};
		if (data.status !== 'verified') {
			return { status: data.status === 'expired' ? 'expired' : 'pending' };
		}
		const sessionToken = data.session?.token;
		// Verified but unusable (shouldn't happen) — treat as a dead claim rather
		// than looping on a response we can't act on.
		if (!sessionToken || !data.user) return { status: 'expired' };
		// Bail BEFORE touching global state. The request may have been in flight
		// while the user gave up and signed into a different account: adopting
		// here would silently overwrite THAT account's bearer, entitlement, and
		// push registration with this one, and no UI would reflect the swap.
		if (signal?.aborted) return { status: 'pending' };
		// The claim is spent server-side now, whatever happens next.
		clearVerificationClaim();
		setToken(sessionToken);
		this.adopt(data.user);
		return { status: 'verified' };
	}

	/** Re-send the verification email (e.g. from the onboarding gate). */
	async resendVerification(email: string): Promise<void> {
		const { error } = await getAuthClient().sendVerificationEmail({ email, callbackURL: '/' });
		if (error) throw authError(error.message ?? 'Could not resend the verification email', error);
	}

	async login(input: LoginInput): Promise<void> {
		const { data, error } = await getAuthClient().signIn.email(input);
		// The status + code are what let `login.svelte` tell rejected credentials
		// (401/403) from an unverified email (403 + EMAIL_NOT_VERIFIED) from a
		// server/connection problem (404, 5xx, network) — and write its own
		// deliberately vague sentence for the first, rather than repeating
		// whatever the server said. That page reads NEITHER `message` nor
		// `detail`, on purpose: this is the one surface where the reason IS the
		// disclosure.
		if (error || !data)
			throw authError(error?.message ?? 'Invalid email or password', error ?? undefined);
		this.adopt(data.user);
	}

	async logout(): Promise<void> {
		// Drop this device's push token first — needs the bearer still set.
		await notifications.unregister().catch(() => {});
		try {
			await getAuthClient().signOut();
		} finally {
			clearToken();
			this.user = null;
			this.emailVerified = null;
			// Drop the entitlement so the next account starts fail-closed.
			subscription.reset();
			// Drop any onboarding draft too — a leftover `readyToSave` draft would
			// resume (or even auto-finish) THIS user's built answers into the next
			// account's flow on this device, so it must never leak across.
			clearOnboardingDraft();
			// Same reasoning for a pending verification claim: it belongs to the
			// signup that was abandoned here, and must never be polled by whoever
			// uses this tab next.
			clearVerificationClaim();
			// And any un-consumed consent stamp: it is THIS user's agreement, and
			// left behind it would silently attach to the next account's profile
			// save without that person ever ticking the boxes.
			clearPendingConsent();
			// Drop any buffered store receipts too — the buffer is module-level and
			// logout navigates via SPA goto (no reload), so a receipt buffered under
			// THIS user would otherwise flush under the NEXT login and transfer the
			// sub cross-account. Dynamic import (module-cycle rationale as adopt()).
			void import('./store-purchase.js').then((m) => m.resetStorePurchases()).catch(() => {});
			// And where the last person's device was: it is held in memory only, but
			// logout navigates via SPA goto with no reload, so without this the next
			// account on this device inherits a fix it never asked for.
			forgetDevicePosition();
		}
	}

	/** Permanently delete the account (and all app data, server-side). Requires
	 *  the current password for confirmation. */
	async deleteAccount(password: string): Promise<void> {
		const { error } = await getAuthClient().deleteUser({ password });
		if (error) throw authError(error.message ?? 'Could not delete account', error);
		clearToken();
		this.user = null;
		// Same cross-account hazard as logout: never leave this account's store
		// receipts buffered for the next session to flush.
		void import('./store-purchase.js').then((m) => m.resetStorePurchases()).catch(() => {});
		// And never leave an onboarding draft to resume into the next account's flow.
		clearOnboardingDraft();
		clearPendingConsent();
		clearVerificationClaim();
	}

	/**
	 * Permanently delete an account that has NO password (signed up with Discord/
	 * Google) using a typed confirmation phrase instead. Hits the API's
	 * `/account/delete` (Better Auth's password path doesn't apply with no
	 * password); runs through the sensitive-session middleware, so a stale session
	 * is rejected ("sign in again").
	 */
	async deleteAccountWithConfirmation(confirmation: string): Promise<void> {
		const res = await runtime.fetchImpl()(`${runtime.apiUrl()}/account/delete`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				Authorization: `Bearer ${getToken() ?? ''}`
			},
			body: JSON.stringify({ confirmation })
		});
		if (!res.ok) {
			let message = 'Could not delete account.';
			let code: string | undefined;
			try {
				const body = (await res.json()) as { message?: string; code?: string };
				code = body.code;
				if (body.code === 'SESSION_NOT_FRESH' || body.code === 'SESSION_EXPIRED')
					message = 'For security, please sign in again, then delete your account.';
				else if (body.message) message = body.message;
			} catch {
				// non-JSON error body — keep the default message
			}
			throw authError(message, { status: res.status, code });
		}
		clearToken();
		this.user = null;
		// Same cross-account hazard as logout: never leave this account's store
		// receipts buffered for the next session to flush.
		void import('./store-purchase.js').then((m) => m.resetStorePurchases()).catch(() => {});
		// And never leave an onboarding draft to resume into the next account's flow.
		clearOnboardingDraft();
		clearPendingConsent();
		clearVerificationClaim();
	}

	/** Send a password-reset email (link lands on /reset with a token). */
	async requestPasswordReset(email: string): Promise<void> {
		const { error } = await getAuthClient().requestPasswordReset({
			email,
			redirectTo: `${location.origin}/reset`
		});
		if (error) throw authError(error.message ?? 'Could not send reset email', error);
	}

	/** Complete a reset using the token from the email link. */
	async resetPassword(newPassword: string, token: string): Promise<void> {
		const { error } = await getAuthClient().resetPassword({ newPassword, token });
		if (error) throw authError(error.message ?? 'Could not reset password', error);
	}

	/**
	 * The OAuth → bearer bridge endpoint (relative so Better Auth treats it as a
	 * trusted same-origin callback). `target` is where the bridge bounces the
	 * browser afterwards, with the captured token in the URL fragment.
	 */
	private bridgeCallback(target: string): string {
		return `/api/oauth/bridge?redirect=${encodeURIComponent(target)}`;
	}

	/**
	 * Start "Continue with <provider>". On web we navigate the tab to the
	 * provider and come back through the bridge → /auth/callback. On native we
	 * can't navigate the webview to an external site, so we ask Better Auth for
	 * the URL (`disableRedirect`) and open it in the system browser; the deep
	 * link (`pendi://auth/callback`) brings the token home.
	 */
	private async signInSocial(provider: SocialProvider, friendly: string): Promise<void> {
		const open = runtime.openExternal();
		if (open) {
			const scheme = 'pendi://auth/callback';
			const { data, error } = await getAuthClient().signIn.social({
				provider,
				callbackURL: this.bridgeCallback(scheme),
				newUserCallbackURL: this.bridgeCallback(`${scheme}?new=1`),
				errorCallbackURL: this.bridgeCallback(scheme),
				disableRedirect: true
			});
			if (error) throw authError(this.socialError(friendly, error), error);
			if (!data?.url) throw authError(`Could not start ${friendly} sign-in.`);
			await open(data.url);
			return;
		}
		const origin = location.origin;
		// On success the client navigates the tab to the provider; an error means
		// it won't, so surface it rather than silently doing nothing.
		const { error } = await getAuthClient().signIn.social({
			provider,
			callbackURL: this.bridgeCallback(`${origin}/auth/callback`),
			newUserCallbackURL: this.bridgeCallback(`${origin}/auth/callback?new=1`),
			// A failed flow (e.g. the email already exists) routes through the
			// bridge too, so it lands back on /auth/callback with #error=… instead
			// of Better Auth's default error page.
			errorCallbackURL: this.bridgeCallback(`${origin}/auth/callback`)
		});
		if (error) throw authError(this.socialError(friendly, error), error);
	}

	/** Start "Continue with Discord". */
	signInWithDiscord(): Promise<void> {
		return this.signInSocial('discord', 'Discord');
	}

	/** Start "Continue with Google". */
	signInWithGoogle(): Promise<void> {
		return this.signInSocial('google', 'Google');
	}

	/** Start "Continue with GitHub". */
	signInWithGitHub(): Promise<void> {
		return this.signInSocial('github', 'GitHub');
	}

	/** Start "Continue with Apple". */
	signInWithApple(): Promise<void> {
		return this.signInSocial('apple', 'Apple');
	}

	/** Friendly copy for the common social sign-in failures. */
	private socialError(friendly: string, error: { code?: string; message?: string }): string {
		return error.code === 'PROVIDER_NOT_FOUND'
			? `${friendly} sign-in isn’t available right now.`
			: (error.message ?? `Could not start ${friendly} sign-in.`);
	}

	/** Link a social provider to the signed-in account (web redirects; native
	 *  opens the system browser). The session/token already exists, so the return
	 *  trip just refreshes the settings view. The `provider` query param rides the
	 *  return URL so the callback knows which account just linked. */
	private async linkSocial(provider: SocialProvider, friendly: string): Promise<void> {
		const open = runtime.openExternal();
		if (open) {
			const { data, error } = await getAuthClient().linkSocial({
				provider,
				callbackURL: this.bridgeCallback(`pendi://auth/callback?link=1&provider=${provider}`),
				disableRedirect: true
			});
			if (error) throw authError(this.socialError(friendly, error), error);
			if (!data?.url) throw authError(`Could not start ${friendly} linking.`);
			await open(data.url);
			return;
		}
		const { error } = await getAuthClient().linkSocial({
			provider,
			callbackURL: `${location.origin}/settings/account?linked=${provider}`
		});
		if (error) throw authError(this.socialError(friendly, error), error);
	}

	/** Link Discord to the signed-in account. */
	linkDiscord(): Promise<void> {
		return this.linkSocial('discord', 'Discord');
	}

	/** Link Google to the signed-in account. */
	linkGoogle(): Promise<void> {
		return this.linkSocial('google', 'Google');
	}

	/** Link GitHub to the signed-in account. */
	linkGitHub(): Promise<void> {
		return this.linkSocial('github', 'GitHub');
	}

	/** Link Apple to the signed-in account. */
	linkApple(): Promise<void> {
		return this.linkSocial('apple', 'Apple');
	}

	/** Adopt a session from a bearer token captured after an OAuth redirect.
	 *  Returns false (and clears) if the token doesn't resolve to a session. */
	async completeOAuth(token: string): Promise<boolean> {
		setToken(token);
		const { data } = await getAuthClient().getSession();
		if (data?.user) {
			this.adopt(data.user);
			return true;
		}
		clearToken();
		this.user = null;
		this.loaded = true;
		return false;
	}

	/**
	 * Adopt a session via a single-use one-time token (the native → web handoff,
	 * e.g. the iOS "grow a tree" flow). Verifies the OTT against the API, which
	 * returns the underlying session; we adopt its bearer exactly like an OAuth
	 * redirect. Returns false if the token is invalid, expired, or already used.
	 */
	async completeOneTimeToken(ott: string): Promise<boolean> {
		try {
			// apiUrl already includes the `/api` prefix; Better Auth lives at `/auth`.
			const base = runtime.apiUrl().replace(/\/+$/, '');
			const res = await runtime.fetchImpl()(`${base}/auth/one-time-token/verify`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ token: ott })
			});
			if (!res.ok) return false;
			const data = (await res.json()) as { session?: { token?: string } };
			const sessionToken = data.session?.token;
			if (!sessionToken) return false;
			return await this.completeOAuth(sessionToken);
		} catch {
			return false;
		}
	}

	/** List the auth providers linked to the current account (e.g. `credential`
	 *  for email/password, `discord` for a linked Discord login). */
	async listLinkedAccounts(): Promise<{ providerId: string; accountId: string }[]> {
		const { data, error } = await getAuthClient().listAccounts();
		if (error) throw authError(error.message ?? 'Could not load linked accounts', error);
		return (data ?? []).map((a) => ({ providerId: a.providerId, accountId: a.accountId }));
	}

	/**
	 * Profile details for a linked social account, fetched from the provider via
	 * Better Auth's account-info endpoint (it uses the stored OAuth token,
	 * refreshing if needed). Returns null if it can't be retrieved — e.g. the
	 * token was revoked, expired without a refresh token, or the network failed —
	 * so the caller can still show a basic "Connected" card.
	 */
	async socialAccountInfo(
		provider: SocialProvider,
		accountId: string
	): Promise<SocialConnection | null> {
		try {
			const { data, error } = await getAuthClient().accountInfo({
				query: { accountId, providerId: provider }
			});
			if (error || !data) return null;
			// `data` is `{ user: {...}, data: <raw provider profile> }`; the raw
			// profile carries the @handle (Discord) the normalized `user` doesn't.
			const u = (data.user ?? {}) as {
				name?: string;
				email?: string | null;
				image?: string | null;
			};
			const raw = (data.data ?? {}) as { username?: string; global_name?: string | null };
			return {
				email: u.email ?? null,
				name: u.name || raw.global_name || raw.username || 'Connected account',
				username: raw.username ?? '',
				avatar: u.image ?? null
			};
		} catch {
			return null;
		}
	}

	/** Profile details for a linked Discord account. */
	discordAccountInfo(accountId: string): Promise<SocialConnection | null> {
		return this.socialAccountInfo('discord', accountId);
	}

	/** Profile details for a linked Google account. */
	googleAccountInfo(accountId: string): Promise<SocialConnection | null> {
		return this.socialAccountInfo('google', accountId);
	}

	/** Profile details for a linked GitHub account. */
	githubAccountInfo(accountId: string): Promise<SocialConnection | null> {
		return this.socialAccountInfo('github', accountId);
	}

	/** Profile details for a linked Apple account (Apple exposes no profile
	 *  endpoint, so this usually resolves null and the card shows "Connected"). */
	appleAccountInfo(accountId: string): Promise<SocialConnection | null> {
		return this.socialAccountInfo('apple', accountId);
	}

	/** Unlink a social login from the current account. */
	private async unlinkSocial(
		provider: SocialProvider,
		friendly: string,
		accountId?: string
	): Promise<void> {
		const { error } = await getAuthClient().unlinkAccount({
			providerId: provider,
			accountId
		});
		if (error) throw authError(error.message ?? `Could not disconnect ${friendly}`, error);
	}

	/** Unlink the Discord login from the current account. */
	unlinkDiscord(accountId?: string): Promise<void> {
		return this.unlinkSocial('discord', 'Discord', accountId);
	}

	/** Unlink the Google login from the current account. */
	unlinkGoogle(accountId?: string): Promise<void> {
		return this.unlinkSocial('google', 'Google', accountId);
	}

	/** Unlink the GitHub login from the current account. */
	unlinkGitHub(accountId?: string): Promise<void> {
		return this.unlinkSocial('github', 'GitHub', accountId);
	}

	/** Unlink the Apple login from the current account. */
	unlinkApple(accountId?: string): Promise<void> {
		return this.unlinkSocial('apple', 'Apple', accountId);
	}

	/**
	 * Set a password for an account that doesn't have one yet (e.g. signed up
	 * with Discord), so the user can also sign in with email + password. Hits the
	 * API's `/account/set-password`, which wraps Better Auth's server-only
	 * `setPassword` — works on web and native, no email round-trip.
	 */
	async setPassword(newPassword: string): Promise<void> {
		const res = await runtime.fetchImpl()(`${runtime.apiUrl()}/account/set-password`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				Authorization: `Bearer ${getToken() ?? ''}`
			},
			body: JSON.stringify({ newPassword })
		});
		if (!res.ok) {
			let message = 'Could not set a password.';
			let code: string | undefined;
			try {
				const body = (await res.json()) as { message?: string; code?: string };
				code = body.code;
				if (body.code === 'SESSION_NOT_FRESH' || body.code === 'SESSION_EXPIRED')
					message = 'For security, please sign in again, then set your password.';
				else if (body.message) message = body.message;
			} catch {
				// non-JSON error body — keep the default message
			}
			throw authError(message, { status: res.status, code });
		}
	}
}

export const auth = new AuthStore();

/**
 * "In" for a single-user surface. A remote/self-hosted account has a session
 * (`auth.isLoggedIn`); a native on-device profile never has one (there is no
 * account, so `auth.isLoggedIn` is always false) yet its backing runs fully
 * locally. Pages whose capability works on-device gate on THIS instead of raw
 * `isLoggedIn`, so local mode is never sent to a "Log in" guest state — the same
 * exemption today.svelte makes inline, kept in one place. The inverse case (a
 * genuinely server-backed / multi-person feature) keeps checking the mode
 * explicitly via `serverBacked()`.
 */
export function isLoggedInOrLocal(): boolean {
	return auth.isLoggedIn || runtime.mode() === 'on-device';
}
