import type { OnboardingProfile } from '@pendi/types';
import { api } from './api.js';
import { runtime } from './runtime.js';
import { getToken } from './token.js';

/** Load the user's server-stored profile (web is online-only). */
export async function loadProfile(): Promise<OnboardingProfile | null> {
	return api.getProfile();
}

/** Upsert the profile server-side. */
export async function saveProfile(profile: OnboardingProfile): Promise<void> {
	await api.saveProfile(profile);
	// A saved profile means onboarding is done — record it so the layout gate
	// lets the user straight into the app instead of bouncing back here.
	markOnboarded();
}

// ── Onboarding gate ──────────────────────────────────────────────────────────
// A signed-in account that has no saved profile hasn't finished onboarding (and
// so never accepted Privacy/Terms). The layout gate uses this to route such
// accounts to /onboarding before they can use the app. "Complete" = a profile
// exists; consent is enforced server-side on NEW profiles, and pre-existing
// profiles are grandfathered.

interface OnboardStatus {
	/** The token this result was computed for; a new session re-checks. */
	token: string | undefined;
	complete: boolean;
}
let onboardStatus: OnboardStatus | null = null;

/** Whether the current account has completed onboarding (cached per token).
 *  Throws on a fetch error so the caller can fail open (never trap an offline
 *  user) rather than treating "couldn't load" as "not onboarded". */
export async function ensureOnboarded(): Promise<boolean> {
	const token = getToken();
	if (onboardStatus && onboardStatus.token === token) return onboardStatus.complete;
	const profile = await loadProfile();
	const complete = profile !== null;
	onboardStatus = { token, complete };
	return complete;
}

/** Mark onboarding complete (after a successful profile save). */
export function markOnboarded(): void {
	onboardStatus = { token: getToken(), complete: true };
}

/** Clear the cached status (on logout / account switch). */
export function resetOnboardingStatus(): void {
	onboardStatus = null;
}

/** What a profile sync pulled from the provider (null = the provider didn't
 *  supply that field, so it was left untouched). */
export interface SyncedProfile {
	name: string | null;
	avatar: string | null;
}

/**
 * Pull the display name + avatar from a connected OAuth account into the Pendi
 * profile (email is never touched). `provider` is optional — omit it to sync
 * from the only connected account, e.g. right after an OAuth sign-up.
 */
export async function syncProfileFromProvider(provider?: string): Promise<SyncedProfile> {
	const res = await runtime.fetchImpl()(`${runtime.apiUrl().replace(/\/+$/, '')}/profile/sync`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Authorization: `Bearer ${getToken() ?? ''}`
		},
		body: JSON.stringify(provider ? { provider } : {})
	});
	if (!res.ok) {
		let message = 'Could not sync your profile.';
		try {
			const body = (await res.json()) as { message?: string };
			if (body.message) message = body.message;
		} catch {
			// non-JSON error body — keep the default message
		}
		throw new Error(message);
	}
	return (await res.json()) as SyncedProfile;
}
