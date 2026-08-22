import { createAuthClient } from 'better-auth/client';
import { dodopaymentsClient } from '@dodopayments/better-auth/client';
import { runtime } from './runtime.js';
import { getToken, setToken, clearToken } from './token.js';
import { CLAIM_HEADER, setVerificationClaim } from './verification-claim.js';

/**
 * Better Auth client, talking to the active API in bearer mode: it captures the
 * `set-auth-token` header into the runtime token store and attaches that token
 * on each request, and the same token authenticates the app's other calls
 * through the api facade. Cached per base URL, so a shell that re-points the API
 * at runtime gets a fresh client.
 */
/** Named via the public entry so declaration emit stays portable — anonymous
 *  inference references better-auth internals. */
export type PendiAuthClient = ReturnType<typeof createAuthClient>;

let cached: { url: string; client: PendiAuthClient } | null = null;

function build(apiUrl: string): PendiAuthClient {
	// `apiUrl` includes the `/api` prefix, so Better Auth lives at
	// `${apiUrl}/auth`.
	return createAuthClient({
		baseURL: `${apiUrl}/auth`,
		// Exposes `authClient.dodopayments.*` (checkout, customer.portal) against the
		// server's matching plugin. Inert when the server has no keys for it.
		plugins: [dodopaymentsClient()],
		fetchOptions: {
			customFetchImpl: (...args: Parameters<typeof fetch>) => runtime.fetchImpl()(...args),
			auth: {
				type: 'Bearer',
				token: () => getToken() ?? ''
			},
			onSuccess: (ctx) => {
				const token = ctx.response.headers.get('set-auth-token');
				if (token) setToken(token);
				// A signup that could not establish a session (verification required)
				// hands back a short-lived claim instead, so the client can poll for the
				// verification click — see verification-claim.ts.
				const claim = ctx.response.headers.get(CLAIM_HEADER);
				if (claim) setVerificationClaim(claim);
			}
		}
	});
}

export function getAuthClient(): PendiAuthClient {
	const url = runtime.apiUrl().replace(/\/+$/, '');
	if (cached?.url !== url) cached = { url, client: build(url) };
	return cached!.client;
}

export { getToken, clearToken };
