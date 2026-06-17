import type { User } from '@pendi/types';
import { getAuthClient, getToken, clearToken } from './auth-client.js';
import { setToken } from './token.js';
import { runtime } from './runtime.js';

export interface SignupInput {
	name: string;
	email: string;
	password: string;
}
export interface LoginInput {
	email: string;
	password: string;
}

/** Display details for a linked Discord account (fetched from Discord on demand). */
export interface DiscordConnection {
	/** Discord account email (may be null if the account has none). */
	email: string | null;
	/** Display name — Discord's global/display name, falling back to the handle. */
	name: string;
	/** The @handle (Discord username), without the @. */
	username: string;
	/** Avatar URL (Discord CDN), or null. */
	avatar: string | null;
}

/** Reactive auth state for the web app (account required), backed by Better Auth. */
class AuthStore {
	user = $state<User | null>(null);
	/** True once we've checked for an existing session on load. */
	loaded = $state(false);

	get isLoggedIn(): boolean {
		return this.user !== null;
	}

	private adopt(user: { id: string; email: string; name: string }): void {
		this.user = { id: user.id, email: user.email, name: user.name };
		this.loaded = true;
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
		const { data, error } = await getAuthClient().signUp.email(input);
		if (error || !data) throw new Error(error?.message ?? 'Could not create account');
		if (getToken()) {
			this.adopt(data.user);
			return true;
		}
		return false;
	}

	/** Re-send the verification email (e.g. from the onboarding gate). */
	async resendVerification(email: string): Promise<void> {
		const { error } = await getAuthClient().sendVerificationEmail({ email, callbackURL: '/' });
		if (error) throw new Error(error.message ?? 'Could not resend the verification email');
	}

	async login(input: LoginInput): Promise<void> {
		const { data, error } = await getAuthClient().signIn.email(input);
		if (error || !data) {
			// Preserve the HTTP status + error code so callers can tell rejected
			// credentials (401/403) from an unverified email (403 +
			// EMAIL_NOT_VERIFIED) from a server/connection problem (404, 5xx, network).
			const e = new Error(error?.message ?? 'Invalid email or password') as Error & {
				status?: number;
				code?: string;
			};
			e.status = error?.status;
			e.code = error?.code;
			throw e;
		}
		this.adopt(data.user);
	}

	async logout(): Promise<void> {
		try {
			await getAuthClient().signOut();
		} finally {
			clearToken();
			this.user = null;
		}
	}

	/** Permanently delete the account (and all app data, server-side). Requires
	 *  the current password for confirmation. */
	async deleteAccount(password: string): Promise<void> {
		const { error } = await getAuthClient().deleteUser({ password });
		if (error) throw new Error(error.message ?? 'Could not delete account');
		clearToken();
		this.user = null;
	}

	/** Send a password-reset email (link lands on /reset with a token). */
	async requestPasswordReset(email: string): Promise<void> {
		const { error } = await getAuthClient().requestPasswordReset({
			email,
			redirectTo: `${location.origin}/reset`
		});
		if (error) throw new Error(error.message ?? 'Could not send reset email');
	}

	/** Complete a reset using the token from the email link. */
	async resetPassword(newPassword: string, token: string): Promise<void> {
		const { error } = await getAuthClient().resetPassword({ newPassword, token });
		if (error) throw new Error(error.message ?? 'Could not reset password');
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
	 * Start "Continue with Discord". On web we navigate the tab to Discord and
	 * come back through the bridge → /auth/callback. On native we can't navigate
	 * the webview to an external site, so we ask Better Auth for the URL
	 * (`disableRedirect`) and open it in the system browser; the deep link
	 * (`pendi://auth/callback`) brings the token home.
	 */
	async signInWithDiscord(): Promise<void> {
		const open = runtime.openExternal();
		if (open) {
			const scheme = 'pendi://auth/callback';
			const { data, error } = await getAuthClient().signIn.social({
				provider: 'discord',
				callbackURL: this.bridgeCallback(scheme),
				newUserCallbackURL: this.bridgeCallback(`${scheme}?new=1`),
				errorCallbackURL: this.bridgeCallback(scheme),
				disableRedirect: true
			});
			if (error) throw new Error(this.discordError(error));
			if (!data?.url) throw new Error('Could not start Discord sign-in.');
			await open(data.url);
			return;
		}
		const origin = location.origin;
		// On success the client navigates the tab to Discord; an error means it
		// won't, so surface it rather than silently doing nothing.
		const { error } = await getAuthClient().signIn.social({
			provider: 'discord',
			callbackURL: this.bridgeCallback(`${origin}/auth/callback`),
			newUserCallbackURL: this.bridgeCallback(`${origin}/auth/callback?new=1`),
			// A failed flow (e.g. the email already exists) routes through the
			// bridge too, so it lands back on /auth/callback with #error=… instead
			// of Better Auth's default error page.
			errorCallbackURL: this.bridgeCallback(`${origin}/auth/callback`)
		});
		if (error) throw new Error(this.discordError(error));
	}

	/** Friendly copy for the common Discord failures. */
	private discordError(error: { code?: string; message?: string }): string {
		return error.code === 'PROVIDER_NOT_FOUND'
			? 'Discord sign-in isn’t available right now.'
			: (error.message ?? 'Could not start Discord sign-in.');
	}

	/** Link Discord to the signed-in account (web redirects; native opens the
	 *  system browser). The session/token already exists, so the return trip just
	 *  refreshes the settings view. */
	async linkDiscord(): Promise<void> {
		const open = runtime.openExternal();
		if (open) {
			const { data, error } = await getAuthClient().linkSocial({
				provider: 'discord',
				callbackURL: this.bridgeCallback('pendi://auth/callback?link=1'),
				disableRedirect: true
			});
			if (error) throw new Error(this.discordError(error));
			if (!data?.url) throw new Error('Could not start Discord linking.');
			await open(data.url);
			return;
		}
		const { error } = await getAuthClient().linkSocial({
			provider: 'discord',
			callbackURL: `${location.origin}/settings/account?linked=discord`
		});
		if (error) throw new Error(this.discordError(error));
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

	/** List the auth providers linked to the current account (e.g. `credential`
	 *  for email/password, `discord` for a linked Discord login). */
	async listLinkedAccounts(): Promise<{ providerId: string; accountId: string }[]> {
		const { data, error } = await getAuthClient().listAccounts();
		if (error) throw new Error(error.message ?? 'Could not load linked accounts');
		return (data ?? []).map((a) => ({ providerId: a.providerId, accountId: a.accountId }));
	}

	/**
	 * Profile details for a linked Discord account, fetched from Discord via
	 * Better Auth's account-info endpoint (it uses the stored OAuth token,
	 * refreshing if needed). Returns null if it can't be retrieved — e.g. the
	 * token was revoked, expired without a refresh token, or the network failed —
	 * so the caller can still show a basic "Connected" card.
	 */
	async discordAccountInfo(accountId: string): Promise<DiscordConnection | null> {
		try {
			const { data, error } = await getAuthClient().accountInfo({
				query: { accountId, providerId: 'discord' }
			});
			if (error || !data) return null;
			// `data` is `{ user: {...}, data: <raw Discord profile> }`; the raw
			// profile carries the @handle the normalized `user` doesn't.
			const u = (data.user ?? {}) as {
				name?: string;
				email?: string | null;
				image?: string | null;
			};
			const raw = (data.data ?? {}) as { username?: string; global_name?: string | null };
			return {
				email: u.email ?? null,
				name: u.name || raw.global_name || raw.username || 'Discord account',
				username: raw.username ?? '',
				avatar: u.image ?? null
			};
		} catch {
			return null;
		}
	}

	/** Unlink the Discord login from the current account. */
	async unlinkDiscord(accountId?: string): Promise<void> {
		const { error } = await getAuthClient().unlinkAccount({
			providerId: 'discord',
			accountId
		});
		if (error) throw new Error(error.message ?? 'Could not disconnect Discord');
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
			try {
				const body = (await res.json()) as { message?: string; code?: string };
				if (body.code === 'SESSION_NOT_FRESH' || body.code === 'SESSION_EXPIRED')
					message = 'For security, please sign in again, then set your password.';
				else if (body.message) message = body.message;
			} catch {
				// non-JSON error body — keep the default message
			}
			throw new Error(message);
		}
	}
}

export const auth = new AuthStore();
