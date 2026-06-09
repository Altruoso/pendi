import { PUBLIC_API_URL } from '$env/static/public';
import { PendiClient, type ConnectivityMode } from '@pendi/client';

/**
 * The default API origin for the native app, baked in at build time from
 * `PUBLIC_API_URL`. Unlike the web client, the native app may point at a
 * different endpoint at runtime — e.g. a self-hosted instance the user enters,
 * or BYOK / on-device modes (see docs/ARCHITECTURE.md). Persist the user's
 * choice (Tauri store) and pass it to `createApi` to override this default.
 */
export const DEFAULT_API_URL = PUBLIC_API_URL;

/** Build a client for the active endpoint (defaults to the build-time URL). */
export function createApi(
	baseUrl: string = DEFAULT_API_URL,
	mode: ConnectivityMode = 'hosted'
): PendiClient {
	return new PendiClient({ baseUrl, mode });
}

/** Client for the default (build-time) endpoint. */
export const api = createApi();
