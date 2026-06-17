import { createAuthClient } from 'better-auth/client';
import { PENDI_API_URL } from './config';
import { getToken, setToken, clearToken } from './token';

/**
 * Better Auth client pointed at the normal Pendi backend, in bearer mode: it
 * captures `set-auth-token` on success and replays it as `Authorization:
 * Bearer`. The same token then authenticates the admin API (which validates it
 * against the shared session store and the email allowlist).
 */
const client = createAuthClient({
	baseURL: `${PENDI_API_URL}/auth`,
	fetchOptions: {
		auth: { type: 'Bearer', token: () => getToken() ?? '' },
		onSuccess: (ctx) => {
			const token = ctx.response.headers.get('set-auth-token');
			if (token) setToken(token);
		}
	}
});

/**
 * The OAuth → bearer bridge endpoint on the Pendi API (relative, so Better Auth
 * treats it as a trusted same-origin callback and resolves it against the API
 * origin). `target` is where the bridge bounces the browser afterwards, with the
 * captured token in the URL fragment.
 */
function bridgeCallback(target: string): string {
	return `/api/oauth/bridge?redirect=${encodeURIComponent(target)}`;
}

interface AdminUser {
	id: string;
	email: string;
	name: string;
}

class AdminAuth {
	user = $state<AdminUser | null>(null);
	/** True once the initial session check has settled. */
	loaded = $state(false);
	/** Whether the backend has Google OAuth configured — gates the login button
	 *  so it never shows when a click would just error. */
	googleAvailable = $state(false);
	private providersChecked = false;

	get isLoggedIn(): boolean {
		return this.user !== null;
	}

	/** Ask the Pendi backend (once) which social providers are configured. On any
	 *  failure the button stays hidden and a later call may retry. */
	async ensureProviders(): Promise<void> {
		if (this.providersChecked) return;
		try {
			const res = await fetch(`${PENDI_API_URL}/oauth/providers`);
			if (res.ok) {
				const data = (await res.json()) as { google?: boolean };
				this.googleAvailable = !!data.google;
				this.providersChecked = true;
			}
		} catch {
			// Leave hidden; retried on the next mount.
		}
	}

	async restore(): Promise<void> {
		if (this.loaded) return;
		if (getToken()) {
			try {
				const { data } = await client.getSession();
				if (data?.user) {
					this.user = { id: data.user.id, email: data.user.email, name: data.user.name };
				} else {
					clearToken();
					this.user = null;
				}
			} catch {
				clearToken();
				this.user = null;
			}
		}
		this.loaded = true;
	}

	async login(email: string, password: string): Promise<void> {
		const { data, error } = await client.signIn.email({ email, password });
		if (error || !data) {
			const e = new Error(error?.message ?? 'Invalid email or password') as Error & {
				status?: number;
				code?: string;
			};
			e.status = error?.status;
			e.code = error?.code;
			throw e;
		}
		this.user = { id: data.user.id, email: data.user.email, name: data.user.name };
	}

	/**
	 * Start "Continue with Google". Admins authenticate against the SAME Pendi
	 * backend (where Google is configured), so this reuses the main app's OAuth →
	 * bearer bridge: Better Auth finishes the flow with a session cookie on the
	 * API origin, the bridge reads it and bounces the browser back to the admin's
	 * /auth/callback with the token in the URL fragment. The allowlist (AdminGuard)
	 * still decides who actually gets in. The browser navigates on success, so
	 * there's nothing to await; an error means it won't, so we surface it.
	 */
	async signInWithGoogle(): Promise<void> {
		const target = bridgeCallback(`${location.origin}/auth/callback`);
		const { error } = await client.signIn.social({
			provider: 'google',
			callbackURL: target,
			newUserCallbackURL: target,
			// A failed flow bounces through the bridge too, landing on /auth/callback
			// with #error=… instead of Better Auth's default error page.
			errorCallbackURL: target
		});
		if (error)
			throw new Error(
				error.code === 'PROVIDER_NOT_FOUND'
					? 'Google sign-in isn’t available right now.'
					: (error.message ?? 'Could not start Google sign-in.')
			);
	}

	/** Adopt a session from the bearer token captured after the OAuth redirect.
	 *  Returns false (and clears) if the token doesn't resolve to a session. */
	async completeOAuth(token: string): Promise<boolean> {
		setToken(token);
		const { data } = await client.getSession();
		if (data?.user) {
			this.user = { id: data.user.id, email: data.user.email, name: data.user.name };
			this.loaded = true;
			return true;
		}
		clearToken();
		this.user = null;
		this.loaded = true;
		return false;
	}

	async logout(): Promise<void> {
		try {
			await client.signOut();
		} finally {
			clearToken();
			this.user = null;
		}
	}
}

export const auth = new AdminAuth();
