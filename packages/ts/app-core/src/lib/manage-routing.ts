import type { ManagementPlatform } from '@pendi/types';

/**
 * The single-biller compliance matrix: given WHERE this UI runs and WHERE the
 * existing subscription is managed, exactly ONE manage affordance is allowed
 * (Apple 3.1.1 / Google Play payments parity). Pure and exhaustively table-
 * tested so every purchase/management surface routes identically:
 *
 *  client \ manageOn │ web              ios               android           none
 *  ──────────────────┼──────────────────────────────────────────────────────────────
 *  web (browser +    │ portal           store-link        store-link        email
 *  desktop native)   │                  (allowed off-store)
 *  ios               │ email ONLY       store-sheet       store-text        email
 *  android           │ email ONLY       store-text        store-sheet       email
 *
 * A STORE client may never surface an external billing URL (no Dodo portal,
 * no store web link) — the emailed management link and the platform's own
 * manage sheet are the only in-app affordances. A WEB client may link out to
 * a store's subscriptions page (that rule binds store apps, not the web).
 */

/** Where THIS UI runs: a store build ('ios' / 'android' — the IAP bridge's
 *  platform) or anything else ('web' — browser and desktop native alike). */
export type ManageClientKind = 'web' | 'ios' | 'android';

/** The store-account subscription pages a WEB client may link to. */
export const APP_STORE_SUBSCRIPTIONS_URL = 'https://apps.apple.com/account/subscriptions';
export const PLAY_STORE_SUBSCRIPTIONS_URL = 'https://play.google.com/store/account/subscriptions';

export type ManageAffordance =
	/** Open the Dodo billing portal (web client managing a web sub). */
	| { kind: 'portal' }
	/** Offer ONLY the emailed management link (store client + web sub, or an
	 *  unknown/none platform — the universal escape hatch). */
	| { kind: 'email' }
	/** Open THIS store's own manage/cancel sheet via the IAP bridge. */
	| { kind: 'store-sheet'; store: 'ios' | 'android' }
	/** Link out to the store's account subscriptions page (web client only). */
	| { kind: 'store-link'; store: 'ios' | 'android'; url: string }
	/** Guidance text only — the OTHER store's sub, on a store client. */
	| { kind: 'store-text'; store: 'ios' | 'android' };

/** Resolve the one compliant manage affordance for this client + sub home. */
export function manageAffordance(
	client: ManageClientKind,
	manageOn: ManagementPlatform
): ManageAffordance {
	if (manageOn === 'ios' || manageOn === 'android') {
		if (client === manageOn) return { kind: 'store-sheet', store: manageOn };
		if (client === 'web')
			return {
				kind: 'store-link',
				store: manageOn,
				url: manageOn === 'ios' ? APP_STORE_SUBSCRIPTIONS_URL : PLAY_STORE_SUBSCRIPTIONS_URL
			};
		return { kind: 'store-text', store: manageOn };
	}
	if (manageOn === 'web') return client === 'web' ? { kind: 'portal' } : { kind: 'email' };
	// 'none' — nowhere self-manageable; the emailed link always works.
	return { kind: 'email' };
}

/** Human name for a store platform, for UI copy. */
export function storeDisplayName(store: 'ios' | 'android'): string {
	return store === 'ios' ? 'the App Store' : 'Google Play';
}
