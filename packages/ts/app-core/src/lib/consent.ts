// Bridges the signup-time consent (age 16+ attestation + Privacy/Terms
// acceptance) to the moment the profile is saved. Email and OAuth signup take
// different paths — and OAuth reloads the whole app on redirect — so we stash
// the consent in localStorage and read it back when the profile is written.

import { Consent, PRIVACY_VERSION, TERMS_VERSION } from '@pendi/types';
import { now, getLocalTimeZone } from '@internationalized/date';

const KEY = 'pendi_pending_consent';

/** A consent record stamped at the instant the user accepts. */
export function consentNow(): Consent {
	return {
		acceptedAt: now(getLocalTimeZone()).toAbsoluteString(),
		privacyVersion: PRIVACY_VERSION,
		termsVersion: TERMS_VERSION
	};
}

/** Persist the just-accepted consent until the profile save picks it up. */
export function setPendingConsent(consent: Consent): void {
	try {
		localStorage.setItem(KEY, JSON.stringify(consent));
	} catch {
		/* private mode / no storage — non-fatal, profile just won't carry it */
	}
}

/** Read and clear the pending consent, if any and still valid. */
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
