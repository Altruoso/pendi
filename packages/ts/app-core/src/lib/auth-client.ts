import { createAuthClient } from 'better-auth/client';
import { dodopaymentsClient } from '@dodopayments/better-auth/client';
import { runtime } from './runtime.js';
import { getToken, setToken, clearToken } from './token.js';
import { CLAIM_HEADER, setVerificationClaim } from './verification-claim.js';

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
/** The concrete client type, named via the public entry so declaration emit
 *  stays portable (anonymous inference references better-auth internals). */
export type PendiAuthClient = ReturnType<typeof createAuthClient>;

let cached: { url: string; client: PendiAuthClient } | null = null;

function build(apiUrl: string): PendiAuthClient {
	// `apiUrl` is the API base including the `/api` prefix (e.g.
	// https://app.pendi.io/api), so Better Auth lives at `${apiUrl}/auth`.
	return createAuthClient({
		baseURL: `${apiUrl}/auth`,
		// Dodo hosted checkout / customer portal live behind the server's Dodo
		// better-auth plugin; this client plugin exposes `authClient.dodopayments.*`
		// (checkout / customer.portal). Inert when the server has no Dodo keys.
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
				// A signup that couldn't establish a session (email verification
				// required) hands back a short-lived claim instead, so the client can
				// poll for the verification click rather than sending the user away to
				// log in. See verification-claim.ts.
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
