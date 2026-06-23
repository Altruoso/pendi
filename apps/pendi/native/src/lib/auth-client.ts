import { createAuthClient } from 'better-auth/client';
import { deviceAuthorizationClient } from 'better-auth/client/plugins';
import { conn } from './conn.svelte';

/**
 * A Better Auth client for an arbitrary Pendi API origin — the native app can
 * re-target it when the user switches to a custom server. Bearer mode, same
 * as the web app: the session token rides Authorization and is captured from
 * the set-auth-token response header into the connection store.
 */
export function makeAuthClient(apiUrl: string, fetchImpl: typeof fetch) {
	return createAuthClient({
		// `apiUrl` already includes the `/api` prefix (PUBLIC_API_URL is baked as
		// `<origin>/api`, and tauri.sh appends `/api` to the dev tunnel), so Better
		// Auth lives at `${apiUrl}/auth` — NOT `${apiUrl}/api/auth` (that double-
		// prefixes to `/api/api/auth` and 404s). Matches @pendi/app-core's client.
		baseURL: `${apiUrl.replace(/\/+$/, '')}/auth`,
		plugins: [deviceAuthorizationClient()],
		fetchOptions: {
			customFetchImpl: fetchImpl,
			auth: { type: 'Bearer', token: () => conn.token ?? '' },
			onSuccess: (ctx) => {
				const t = ctx.response.headers.get('set-auth-token');
				if (t) conn.setToken(t);
			}
		}
	});
}

export type NativeAuthClient = ReturnType<typeof makeAuthClient>;
