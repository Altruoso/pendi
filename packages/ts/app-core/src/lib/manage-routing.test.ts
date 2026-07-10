import { describe, expect, it } from 'vitest';
import {
	APP_STORE_SUBSCRIPTIONS_URL,
	PLAY_STORE_SUBSCRIPTIONS_URL,
	manageAffordance,
	storeDisplayName,
	type ManageAffordance,
	type ManageClientKind
} from './manage-routing.js';
import type { ManagementPlatform } from '@pendi/types';

// The EXHAUSTIVE compliance table (Apple 3.1.1 / Play payments parity): every
// client kind × every management platform, pinned row by row so a future edit
// can't quietly hand a store client an external billing affordance.
const TABLE: Array<[ManageClientKind, ManagementPlatform, ManageAffordance]> = [
	// Web client (browser + desktop native): may open the portal for its own
	// (web) sub and may LINK OUT to a store's account page — that rule binds
	// store apps, not the web.
	['web', 'web', { kind: 'portal' }],
	['web', 'ios', { kind: 'store-link', store: 'ios', url: APP_STORE_SUBSCRIPTIONS_URL }],
	['web', 'android', { kind: 'store-link', store: 'android', url: PLAY_STORE_SUBSCRIPTIONS_URL }],
	['web', 'none', { kind: 'email' }],

	// iOS store client: its OWN store gets the native manage sheet; a web sub
	// gets the emailed link ONLY (no portal URL in-app); the other store is
	// text-only guidance.
	['ios', 'web', { kind: 'email' }],
	['ios', 'ios', { kind: 'store-sheet', store: 'ios' }],
	['ios', 'android', { kind: 'store-text', store: 'android' }],
	['ios', 'none', { kind: 'email' }],

	// Android store client — symmetric.
	['android', 'web', { kind: 'email' }],
	['android', 'ios', { kind: 'store-text', store: 'ios' }],
	['android', 'android', { kind: 'store-sheet', store: 'android' }],
	['android', 'none', { kind: 'email' }]
];

describe('manageAffordance', () => {
	it.each(TABLE)('%s client + %s-managed sub', (client, manageOn, expected) => {
		expect(manageAffordance(client, manageOn)).toEqual(expected);
	});

	it('never yields an external billing affordance on a store client', () => {
		// The invariant behind the table: portal and store-link (both external
		// URLs) are web-client-only, for EVERY management platform.
		for (const client of ['ios', 'android'] as const) {
			for (const manageOn of ['web', 'ios', 'android', 'none'] as const) {
				const a = manageAffordance(client, manageOn);
				expect(a.kind).not.toBe('portal');
				expect(a.kind).not.toBe('store-link');
			}
		}
	});
});

describe('storeDisplayName', () => {
	it('names both stores', () => {
		expect(storeDisplayName('ios')).toBe('the App Store');
		expect(storeDisplayName('android')).toBe('Google Play');
	});
});
