// Bridges the signup-time consent (age 16+ attestation, Privacy/Terms
// acceptance) to the moment the profile is saved. OAuth signup reloads the whole
// app on redirect, so the consent is stashed in localStorage and read back when
// the profile is written.

import { Consent, PRIVACY_VERSION, TERMS_VERSION } from '@pendi/types';
import { now, getLocalTimeZone } from '@internationalized/date';

const KEY = 'pendi_pending_consent';

export function consentNow(): Consent {
	return {
		acceptedAt: now(getLocalTimeZone()).toAbsoluteString(),
		privacyVersion: PRIVACY_VERSION,
		termsVersion: TERMS_VERSION
	};
}

export function setPendingConsent(consent: Consent): void {
	try {
		localStorage.setItem(KEY, JSON.stringify(consent));
	} catch {
		/* private mode / no storage — non-fatal, profile just won't carry it */
	}
}

/** Checked without consuming it, so onboarding knows whether it still needs to
 *  ask: a social login from the login page, or a resumed signup, never set one. */
export function hasPendingConsent(): boolean {
	try {
		const raw = localStorage.getItem(KEY);
		return !!raw && Consent.safeParse(JSON.parse(raw)).success;
	} catch {
		return false;
	}
}

export function takePendingConsent(): Consent | undefined {
	try {
		const raw = localStorage.getItem(KEY);
		if (!raw) return undefined;
		localStorage.removeItem(KEY);
		const parsed = Consent.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data : undefined;
	} catch {
		return undefined;
	}
}

/** WITHOUT clearing it, so a save that fails can be retried: a premature take
 *  strands the user with consent gone and every retry rejected. Clear it with
 *  {@link clearPendingConsent} once the save that carried it succeeds. */
export function peekPendingConsent(): Consent | undefined {
	try {
		const raw = localStorage.getItem(KEY);
		if (!raw) return undefined;
		const parsed = Consent.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data : undefined;
	} catch {
		return undefined;
	}
}

export function clearPendingConsent(): void {
	try {
		localStorage.removeItem(KEY);
	} catch {
		/* ignore */
	}
}
