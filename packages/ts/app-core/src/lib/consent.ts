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

/** Whether a valid pending consent is stashed — checked without consuming it, so
 *  onboarding knows whether it still needs to ask (a social login from the login
 *  page, or a resumed/abandoned signup, never set one). */
export function hasPendingConsent(): boolean {
	try {
		const raw = localStorage.getItem(KEY);
		return !!raw && Consent.safeParse(JSON.parse(raw)).success;
	} catch {
		return false;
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

/** Read the pending consent WITHOUT clearing it — so a save that fails can be
 *  retried (a premature take would strand the user with consent gone and every
 *  retry rejected for a new, consent-less profile). Clear it only once the save
 *  that carried it succeeds, via clearPendingConsent(). */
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

/** Drop the pending consent (its save landed). */
export function clearPendingConsent(): void {
	try {
		localStorage.removeItem(KEY);
	} catch {
		/* ignore */
	}
}
