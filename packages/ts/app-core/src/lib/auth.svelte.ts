import type { User } from '@pendi/types';
import { getAuthClient, getToken, clearToken } from './auth-client.js';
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
}

export const auth = new AuthStore();
