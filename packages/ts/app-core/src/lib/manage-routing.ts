import type { ManagementPlatform } from '@pendi/types';

/**
 * The single-biller compliance matrix: given WHERE this UI runs and WHERE the
 * existing subscription is managed, exactly ONE manage affordance is allowed (Apple
 * 3.1.1 / Google Play payments parity). `manage-routing.test.ts` holds the
 * exhaustive table, so every purchase and management surface routes identically.
 *
 * A STORE client may never surface an external billing URL — no Dodo portal, no
 * store web link — leaving the emailed management link and the platform's own
 * manage sheet as its only in-app affordances. A WEB client MAY link out to a
 * store's subscriptions page: that rule binds store apps, not the web.
 */

/** Where THIS UI runs: a store build (the IAP bridge's platform) or anything else,
 *  which is 'web' — browser and desktop native alike. */
export type ManageClientKind = 'web' | 'ios' | 'android';

/** The store-account subscription pages a WEB client may link to. */
export const APP_STORE_SUBSCRIPTIONS_URL = 'https://apps.apple.com/account/subscriptions';
export const PLAY_STORE_SUBSCRIPTIONS_URL = 'https://play.google.com/store/account/subscriptions';

export type ManageAffordance =
	/** Open the Dodo billing portal (web client managing a web sub). */
	| { kind: 'portal' }
	/** Offer ONLY the emailed management link — the universal escape hatch. */
	| { kind: 'email' }
	/** Open THIS store's own manage/cancel sheet via the IAP bridge. */
	| { kind: 'store-sheet'; store: 'ios' | 'android' }
	/** Link out to the store's account subscriptions page (web client only). */
	| { kind: 'store-link'; store: 'ios' | 'android'; url: string }
	/** Guidance text only — the OTHER store's sub, on a store client. */
	| { kind: 'store-text'; store: 'ios' | 'android' };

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

export function storeDisplayName(store: 'ios' | 'android'): string {
	return store === 'ios' ? 'the App Store' : 'Google Play';
}
