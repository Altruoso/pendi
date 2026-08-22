import type { OnboardingProfile } from '@pendi/types';
import { api } from './api.js';
import { runtime } from './runtime.js';
import { getToken } from './token.js';

export async function loadProfile(): Promise<OnboardingProfile | null> {
	return api.getProfile();
}

export async function saveProfile(profile: OnboardingProfile): Promise<void> {
	await api.saveProfile(profile);
	// The gate cache, from the save itself: an EARLY chat-fill save
	// (`onboardingComplete: false`) has to keep the gate shut, or the user slips
	// into the app with the last steps unfinished.
	onboardStatus = { token: getToken(), complete: profile.onboardingComplete !== false };
}

// A signed-in account that has not finished onboarding is routed to /onboarding
// before it can use the app. COMPLETE means a profile exists and was not left
// explicitly unfinished, so a pre-existing profile — `onboardingComplete`
// undefined — is grandfathered complete.

interface OnboardStatus {
	/** The token this result was computed for; a new session re-checks. */
	token: string | undefined;
	complete: boolean;
}
let onboardStatus: OnboardStatus | null = null;

/** Cached per token. THROWS on a fetch error so the caller can fail open rather
 *  than trapping an offline user on "couldn't load" read as "not onboarded". */
export async function ensureOnboarded(): Promise<boolean> {
	const token = getToken();
	if (onboardStatus && onboardStatus.token === token) return onboardStatus.complete;
	const profile = await loadProfile();
	const complete = profile !== null && profile.onboardingComplete !== false;
	onboardStatus = { token, complete };
	return complete;
}

export function markOnboarded(): void {
	onboardStatus = { token: getToken(), complete: true };
}

/** Called on logout and on an account switch. */
export function resetOnboardingStatus(): void {
	onboardStatus = null;
}

/** `null` where the provider supplied no such field, which left it untouched. */
export interface SyncedProfile {
	name: string | null;
	avatar: string | null;
}

/** The email is never touched. Omit `provider` to sync from the only connected
 *  account, as right after an OAuth sign-up. */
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
