import { PendiClient } from '@pendi/client';
import { runtime } from './runtime.js';

/**
 * The api port: the full PendiClient surface, structurally. Remote backends
 * are the client itself; the native shell's local-profile adapter implements
 * the same shape over the embedded database (+ serverOnly for the rest).
 */
export type PendiApi = PendiClient;

/** Thrown by local/embedded adapters for genuinely server-bound features. */
export class ServerRequiredError extends Error {
	constructor(feature: string) {
		super(`${feature} needs a server connection`);
		this.name = 'ServerRequiredError';
	}
}

/** Helper for adapters: a method body for anything that can't run locally. */
export function serverOnly(feature: string): never {
	throw new ServerRequiredError(feature);
}

/** The default (and web-only) implementation: the remote Pendi API. */
export function createRemoteApi(): PendiApi {
	return new PendiClient({
		baseUrl: () => runtime.apiUrl(),
		mode: runtime.mode(),
		token: () => runtime.token.get(),
		fetch: (...args: Parameters<typeof fetch>) => runtime.fetchImpl()(...args),
		// A suspended account is signed out app-wide; the login screen then shows
		// the "account suspended" message Better Auth returns on re-sign-in.
		onSuspended: () => runtime.authInvalid()
	});
}

let impl: PendiApi | null = null;

/** Drop the cached implementation — call after switching mode/server. */
export function resetApi(): void {
	impl = null;
}

/**
 * THE api singleton every page and component talks to. A proxy so the
 * backing implementation is built lazily from the runtime and can be swapped
 * (remote ↔ local) without touching any call-site.
 */
export const api: PendiApi = new Proxy({} as PendiApi, {
	get(_t, prop) {
		const current = (impl ??= runtime.createApi() ?? createRemoteApi());
		const value = current[prop as keyof PendiApi];
		return typeof value === 'function' ? value.bind(current) : value;
	}
});
