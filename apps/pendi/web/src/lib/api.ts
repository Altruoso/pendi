import { PUBLIC_API_URL } from '$env/static/public';
import { PendiClient } from '@pendi/client';
import { getToken } from './token';

/**
 * The API origin this web build targets. It is baked in at build time from
 * `PUBLIC_API_URL` (monorepo root `.env`) — the web client only ever talks to
 * this one origin. To point at a different API, rebuild with a different
 * `PUBLIC_API_URL`.
 */
export const API_URL = PUBLIC_API_URL;

/**
 * Shared API client for the web app. Reads the current bearer token on each
 * request, so it follows login/logout without being recreated.
 */
export const api = new PendiClient({
	baseUrl: API_URL,
	mode: 'hosted',
	token: getToken
});
