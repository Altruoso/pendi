import type { AuthProviders, User } from '@pendi/types';
import { getAuthClient, getToken, clearToken } from './auth-client.js';
import { authError, signupReason } from './auth-error.js';
import { setToken } from './token.js';
import { runtime } from './runtime.js';
import { notifications } from './notifications.svelte.js';
import { subscription } from './subscription.svelte.js';
import { clearOnboardingDraft } from './onboarding-draft.js';
import { clearPendingConsent } from './consent.js';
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
	/** A long session rather than a short one. */
	rememberMe?: boolean;
}

export type SocialProvider = 'discord' | 'google' | 'github' | 'apple';

/** Seeds the login screen's first paint, so the buttons don't flash in behind
 *  the `/oauth/providers` fetch. */
const PROVIDERS_CACHE_KEY = 'pendi_social_providers';

/** All-off on a cold start or unreadable storage; `ensureSocialProviders` always
 *  runs and reconciles. */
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
		// Corrupt or blocked storage — the hidden defaults stand.
	}
	return {
		discord: false,
		google: false,
		github: false,
		apple: false,
		emailVerificationRequired: false
	};
}

export interface SocialConnection {
	email: string | null;
	/** The provider's display/global name, falling back to the handle. */
	name: string;
	/** The @handle without its @; '' where the provider exposes none (Google). */
	username: string;
	avatar: string | null;
}

/**
 * Reactive auth state for the web app, backed by Better Auth.
 *
 * **Every method here rejects with an {@link AuthError}** (see auth-error.ts):
 * every throw site below goes through `authError`, so the contract cannot be
 * half-true. Two exceptions are deliberate — `VerificationRetryLater`, a typed
 * control-flow signal the poll loop catches by class and nobody ever sees, and a
 * dropped connection, which `@better-fetch` lets through UNWRAPPED as a real
 * `TypeError` / `AbortError`. Wrapping that one would erase the `.name` that
 * `errorMessage`'s `RUNTIME_ERROR_NAMES` refuses it by.
 */
class AuthStore {
	user = $state<User | null>(null);
	/** `null` until a session carrying the flag loads; only meaningful while
	 *  `isLoggedIn`. */
	emailVerified = $state<boolean | null>(null);
	/** True once we've checked for an existing session on load. */
	loaded = $state(false);
	/** Which social providers the server has configured — a button for any other
	 *  would only ever error. */
	socialProviders = $state<AuthProviders>(cachedProviders());
	private providersLoaded = false;

	get isLoggedIn(): boolean {
		return this.user !== null;
	}

	/** Fetched once, and a failure is survivable — social is an accelerator, never
	 *  the only door in. */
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
				if (typeof localStorage !== 'undefined') {
					try {
						localStorage.setItem(PROVIDERS_CACHE_KEY, JSON.stringify(this.socialProviders));
					} catch {
						// A full or blocked store costs one more flash, nothing else.
					}
				}
			}
		} catch {
			// The hidden defaults stand, and the next call retries.
		}
	}

	private adopt(user: { id: string; email: string; name: string; emailVerified?: boolean }): void {
		this.user = { id: user.id, email: user.email, name: user.name };
		this.emailVerified = user.emailVerified ?? null;
		this.loaded = true;
		// Signing in never raises the OS permission prompt: this re-registers a
		// device the user already opted in on, and nothing else.
		void notifications.registerIfEnabled();
		// The entitlement first, THEN the receipts buffered before login. Dynamic
		// import — a static one makes auth ⇄ store-purchase a module cycle.
		void subscription
			.hydrate()
			.then(() => import('./store-purchase.js'))
			.then((m) => m.flushStorePurchases())
			.catch(() => {});
	}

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
				// As in adopt(): no OS prompt, and the dynamic import is what keeps
				// auth ⇄ store-purchase from being a module cycle.
				void notifications.registerIfEnabled();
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
	 * Create an account. `false` means verification is required first: no session
	 * and no token exist yet, so the user is NOT marked logged in.
	 */
	async signup(input: SignupInput): Promise<boolean> {
		// The client only SETS a claim when signup issues one, so a previous
		// attempt's leftover would be polled against this signup.
		clearVerificationClaim();
		const { data, error } = await getAuthClient().signUp.email(input);
		if (error || !data)
			throw authError(signupReason(error, 'Could not create account'), error ?? undefined);
		if (getToken()) {
			this.adopt(data.user);
			return true;
		}
		// Pairs the claim the client just stashed with an address, so a reload of
		// the awaiting screen still names the right inbox.
		rememberVerificationEmail(input.email);
		return false;
	}

	/**
	 * Ask the API whether the pending signup's address has been verified yet, and
	 * adopt the session it mints once it has. The claim (verification-claim.ts)
	 * carries no password and is worthless until someone clicks the emailed link.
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
		// 429 (the shared per-IP ceiling) and 5xx say "ask again shortly", not
		// "stop": the poll must never read a rate limit as a reason to give up.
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
		// Verified but unusable — a dead claim, rather than a loop on a response
		// there is nothing to do with.
		if (!sessionToken || !data.user) return { status: 'expired' };
		// BEFORE any global state. This request can still be in flight after the
		// user gave up and signed into a different account, and adopting here
		// would overwrite THAT account's bearer, entitlement and push
		// registration with no UI anywhere reflecting the swap.
		if (signal?.aborted) return { status: 'pending' };
		// Spent server-side now, whatever happens next.
		clearVerificationClaim();
		setToken(sessionToken);
		this.adopt(data.user);
		return { status: 'verified' };
	}

	async resendVerification(email: string): Promise<void> {
		const { error } = await getAuthClient().sendVerificationEmail({ email, callbackURL: '/' });
		if (error) throw authError(error.message ?? 'Could not resend the verification email', error);
	}

	async login(input: LoginInput): Promise<void> {
		const { data, error } = await getAuthClient().signIn.email(input);
		// `login.svelte` reads the status and code and NEITHER `message` nor
		// `detail`, on purpose: this is the one surface where the reason for a
		// refusal is itself the disclosure, so it writes its own vague sentence
		// instead of repeating the server's.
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
			// Everything below belongs to THIS user and must not reach whoever
			// signs in next on this device: the entitlement (so the next account
			// starts fail-closed), a resumable onboarding draft, a claim the next
			// tab would poll, an un-consumed consent stamp that would attach to
			// somebody else's profile save, and the buffered store receipts that
			// would flush under the next login and transfer the sub. Logout
			// navigates by SPA goto, so no reload clears any of it for us.
			subscription.reset();
			clearOnboardingDraft();
			clearVerificationClaim();
			clearPendingConsent();
			// Dynamic import (module cycle, as in adopt()).
			void import('./store-purchase.js').then((m) => m.resetStorePurchases()).catch(() => {});
		}
	}

	/** Permanently delete the account, and everything of the user's with it. */
	async deleteAccount(password: string): Promise<void> {
		const { error } = await getAuthClient().deleteUser({ password });
		if (error) throw authError(error.message ?? 'Could not delete account', error);
		clearToken();
		this.user = null;
		// The same cross-account hazard as logout.
		void import('./store-purchase.js').then((m) => m.resetStorePurchases()).catch(() => {});
		clearOnboardingDraft();
		clearPendingConsent();
		clearVerificationClaim();
	}

	/**
	 * Permanently delete an account that has NO password (a social signup), on a
	 * typed confirmation phrase instead. Better Auth's password path cannot serve
	 * one, so this goes to the API's `/account/delete`, behind the
	 * sensitive-session middleware that refuses a stale session.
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
		// The same cross-account hazard as logout.
		void import('./store-purchase.js').then((m) => m.resetStorePurchases()).catch(() => {});
		clearOnboardingDraft();
		clearPendingConsent();
		clearVerificationClaim();
	}

	async requestPasswordReset(email: string): Promise<void> {
		const { error } = await getAuthClient().requestPasswordReset({
			email,
			redirectTo: `${location.origin}/reset`
		});
		if (error) throw authError(error.message ?? 'Could not send reset email', error);
	}

	/** `token` is the one carried by the emailed link. */
	async resetPassword(newPassword: string, token: string): Promise<void> {
		const { error } = await getAuthClient().resetPassword({ newPassword, token });
		if (error) throw authError(error.message ?? 'Could not reset password', error);
	}

	/**
	 * The OAuth → bearer bridge endpoint. RELATIVE, so Better Auth takes it as a
	 * trusted same-origin callback; `target` is where the bridge bounces the
	 * browser afterwards, with the captured token in the URL fragment.
	 */
	private bridgeCallback(target: string): string {
		return `/api/oauth/bridge?redirect=${encodeURIComponent(target)}`;
	}

	/**
	 * Start "Continue with <provider>". A webview cannot be navigated to an
	 * external site, so native asks Better Auth for the URL (`disableRedirect`),
	 * opens it in the system browser, and lets the deep link bring the token
	 * home; web just navigates the tab and returns through the bridge.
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
		// On success the client navigates the tab away; an error means it won't,
		// so surface it rather than appearing to do nothing.
		const { error } = await getAuthClient().signIn.social({
			provider,
			callbackURL: this.bridgeCallback(`${origin}/auth/callback`),
			newUserCallbackURL: this.bridgeCallback(`${origin}/auth/callback?new=1`),
			// Through the bridge as well, so a failed flow lands back on
			// /auth/callback with #error=… rather than Better Auth's error page.
			errorCallbackURL: this.bridgeCallback(`${origin}/auth/callback`)
		});
		if (error) throw authError(this.socialError(friendly, error), error);
	}

	signInWithDiscord(): Promise<void> {
		return this.signInSocial('discord', 'Discord');
	}

	signInWithGoogle(): Promise<void> {
		return this.signInSocial('google', 'Google');
	}

	signInWithGitHub(): Promise<void> {
		return this.signInSocial('github', 'GitHub');
	}

	signInWithApple(): Promise<void> {
		return this.signInSocial('apple', 'Apple');
	}

	private socialError(friendly: string, error: { code?: string; message?: string }): string {
		return error.code === 'PROVIDER_NOT_FOUND'
			? `${friendly} sign-in isn’t available right now.`
			: (error.message ?? `Could not start ${friendly} sign-in.`);
	}

	/** Linking to the already-signed-in account: the session exists, so the return
	 *  trip only refreshes the settings view. */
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

	linkDiscord(): Promise<void> {
		return this.linkSocial('discord', 'Discord');
	}

	linkGoogle(): Promise<void> {
		return this.linkSocial('google', 'Google');
	}

	linkGitHub(): Promise<void> {
		return this.linkSocial('github', 'GitHub');
	}

	linkApple(): Promise<void> {
		return this.linkSocial('apple', 'Apple');
	}

	/** Adopt a session from a bearer captured after an OAuth redirect; `false`,
	 *  and the token cleared, if it resolves to no session. */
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

	/** Adopt a session via a single-use token — the native → web handoff. `false`
	 *  if the token is invalid, expired, or already spent. */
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

	/** `providerId` is `credential` for email/password, else the provider's own
	 *  id (`discord`, …). */
	async listLinkedAccounts(): Promise<{ providerId: string; accountId: string }[]> {
		const { data, error } = await getAuthClient().listAccounts();
		if (error) throw authError(error.message ?? 'Could not load linked accounts', error);
		return (data ?? []).map((a) => ({ providerId: a.providerId, accountId: a.accountId }));
	}

	/**
	 * Profile details fetched from the provider itself. `null` whenever they
	 * can't be — a revoked token, one expired with no refresh token, a dead
	 * network — so the caller can still show a plain "Connected" card.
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
			// `data.data` is the RAW provider profile, and carries the @handle that
			// the normalized `data.user` beside it does not.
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

	discordAccountInfo(accountId: string): Promise<SocialConnection | null> {
		return this.socialAccountInfo('discord', accountId);
	}

	googleAccountInfo(accountId: string): Promise<SocialConnection | null> {
		return this.socialAccountInfo('google', accountId);
	}

	githubAccountInfo(accountId: string): Promise<SocialConnection | null> {
		return this.socialAccountInfo('github', accountId);
	}

	/** Apple exposes no profile endpoint, so this usually resolves null. */
	appleAccountInfo(accountId: string): Promise<SocialConnection | null> {
		return this.socialAccountInfo('apple', accountId);
	}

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

	unlinkDiscord(accountId?: string): Promise<void> {
		return this.unlinkSocial('discord', 'Discord', accountId);
	}

	unlinkGoogle(accountId?: string): Promise<void> {
		return this.unlinkSocial('google', 'Google', accountId);
	}

	unlinkGitHub(accountId?: string): Promise<void> {
		return this.unlinkSocial('github', 'GitHub', accountId);
	}

	unlinkApple(accountId?: string): Promise<void> {
		return this.unlinkSocial('apple', 'Apple', accountId);
	}

	/**
	 * Give a password to an account that has none, so email + password becomes a
	 * second way in. The API wraps Better Auth's server-only `setPassword`, so
	 * there is no email round-trip on either platform.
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
 * "In" for a single-user surface. An on-device profile has no account and so
 * `isLoggedIn` is false for it forever, though everything it needs runs locally:
 * any page whose capability works on-device gates on THIS, or it sends local
 * mode to a "Log in" guest state. A genuinely server-backed or multi-person
 * feature asks `serverBacked()` instead.
 */
export function isLoggedInOrLocal(): boolean {
	return auth.isLoggedIn || runtime.mode() === 'on-device';
}
