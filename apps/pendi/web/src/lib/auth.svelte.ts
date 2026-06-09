import type { User, Credentials, SignupRequest } from '@pendi/types';
import { api } from './api';
import { getToken, setToken, clearToken } from './token';

/** Reactive auth state for the web app (account required). */
class AuthStore {
	user = $state<User | null>(null);
	/** True once we've checked for an existing session on load. */
	loaded = $state(false);

	get isLoggedIn(): boolean {
		return this.user !== null;
	}

	/** Restore the session from a stored token, if any. */
	async restore(): Promise<void> {
		if (this.loaded) return;
		if (getToken()) {
			try {
				this.user = await api.me();
			} catch {
				clearToken();
				this.user = null;
			}
		}
		this.loaded = true;
	}

	async signup(req: SignupRequest): Promise<void> {
		const res = await api.signup(req);
		setToken(res.token);
		this.user = res.user;
		this.loaded = true;
	}

	async login(credentials: Credentials): Promise<void> {
		const res = await api.login(credentials);
		setToken(res.token);
		this.user = res.user;
		this.loaded = true;
	}

	logout(): void {
		clearToken();
		this.user = null;
	}
}

export const auth = new AuthStore();
