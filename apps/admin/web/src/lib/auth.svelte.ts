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

interface AdminUser {
	id: string;
	email: string;
	name: string;
}

class AdminAuth {
	user = $state<AdminUser | null>(null);
	/** True once the initial session check has settled. */
	loaded = $state(false);

	get isLoggedIn(): boolean {
		return this.user !== null;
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
