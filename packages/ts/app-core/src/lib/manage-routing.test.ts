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
// client kind × every management platform, pinned row by row.
const TABLE: Array<[ManageClientKind, ManagementPlatform, ManageAffordance]> = [
	// A web client may LINK OUT to a store's account page: that rule binds store
	// apps, not the web.
	['web', 'web', { kind: 'portal' }],
	['web', 'ios', { kind: 'store-link', store: 'ios', url: APP_STORE_SUBSCRIPTIONS_URL }],
	['web', 'android', { kind: 'store-link', store: 'android', url: PLAY_STORE_SUBSCRIPTIONS_URL }],
	['web', 'none', { kind: 'email' }],

	// A store client's OWN store gets the native sheet; a web sub gets the emailed
	// link ONLY, never a portal URL in-app; the other store is text-only guidance.
	['ios', 'web', { kind: 'email' }],
	['ios', 'ios', { kind: 'store-sheet', store: 'ios' }],
	['ios', 'android', { kind: 'store-text', store: 'android' }],
	['ios', 'none', { kind: 'email' }],

	// Symmetric.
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
		// `portal` and `store-link` are both external URLs, and so web-client-only
		// for EVERY management platform.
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
