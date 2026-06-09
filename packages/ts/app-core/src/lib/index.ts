// Shared cross-client logic for Pendi / Cadence.
// Re-export entry points here as the package grows (stores, planning helpers, etc.).

import { PendiClient, type PendiClientOptions } from "@pendi/client";
import type { ConnectivityMode } from "@pendi/types";

export { PendiClient, type PendiClientOptions, type ConnectivityMode };

/** Default base URL for the company-hosted API. */
export const DEFAULT_API_URL = "https://api.pendi.app";

/**
 * Construct a client for the active connectivity mode. Host apps (web/native)
 * call this with the user's chosen mode and endpoint.
 */
export function createClient(
	mode: ConnectivityMode,
	baseUrl: string = DEFAULT_API_URL,
	token?: string,
): PendiClient {
	return new PendiClient({ mode, baseUrl, token });
}
