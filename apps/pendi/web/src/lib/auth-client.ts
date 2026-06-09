import { createAuthClient } from 'better-auth/client';
import { API_URL } from './api';
import { getToken, setToken, clearToken } from './token';

/**
 * Better Auth client, talking to the API's `/api/auth/*` endpoints. We run in
 * bearer mode (no cross-site cookies): on every successful response we capture
 * the `set-auth-token` header into our shared token store, and we attach the
 * stored token as `Authorization: Bearer` on each request — so the same token
 * also authenticates the app's profile/plan calls via PendiClient.
 */
export const authClient = createAuthClient({
	baseURL: `${API_URL}/api/auth`,
	fetchOptions: {
		auth: {
			type: 'Bearer',
			token: () => getToken() ?? ''
		},
		onSuccess: (ctx) => {
			const token = ctx.response.headers.get('set-auth-token');
			if (token) setToken(token);
		}
	}
});

export { getToken, clearToken };
