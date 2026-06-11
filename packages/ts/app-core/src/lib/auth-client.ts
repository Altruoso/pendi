import { createAuthClient } from 'better-auth/client';
import { runtime } from './runtime.js';
import { getToken, setToken, clearToken } from './token.js';

/**
 * Better Auth client, talking to the active API's `/api/auth/*` endpoints in
 * bearer mode: on every successful response we capture the `set-auth-token`
 * header into the runtime token store, and attach the stored token as
 * `Authorization: Bearer` on each request — the same token then authenticates
 * the app's profile/plan calls via the api facade.
 *
 * Built lazily and cached per base URL, so shells that re-point the API at
 * runtime (native custom servers) get a fresh client automatically.
 */
let cached: { url: string; client: ReturnType<typeof build> } | null = null;

function build(apiUrl: string) {
	return createAuthClient({
		baseURL: `${apiUrl}/api/auth`,
		fetchOptions: {
			customFetchImpl: (...args: Parameters<typeof fetch>) => runtime.fetchImpl()(...args),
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
}

export function getAuthClient(): ReturnType<typeof build> {
	const url = runtime.apiUrl().replace(/\/+$/, '');
	if (cached?.url !== url) cached = { url, client: build(url) };
	return cached!.client;
}

export { getToken, clearToken };
