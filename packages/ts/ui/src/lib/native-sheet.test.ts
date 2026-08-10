import { describe, expect, it } from 'vitest';
import {
	nativeSheetRowsToPresent,
	shouldUseNativeSheet,
	type NativeSheetRow
} from './native-sheet.js';

const row = (id: string): NativeSheetRow => ({ id, label: id });
const someRows = [row('header'), row('go')];

describe('shouldUseNativeSheet · which branch a ResponsiveModal renders', () => {
	it('stays on the web branch with no bridge — the whole non-iOS world', () => {
		expect(shouldUseNativeSheet({ canPresent: false, id: 'account', rows: someRows })).toBe(false);
	});

	it('stays on the web branch without an id, which the bridge needs to address it', () => {
		expect(shouldUseNativeSheet({ canPresent: true, id: undefined, rows: someRows })).toBe(false);
	});

	it('stays on the web branch when an id was given but no rows', () => {
		// The bug: the native branch renders nothing into the DOM, so a caller
		// with an id and no rows got a modal that was simply never visible.
		expect(shouldUseNativeSheet({ canPresent: true, id: 'break-editor', rows: undefined })).toBe(
			false
		);
	});

	it('takes the native branch once a bridge, an id and rows are all present', () => {
		expect(shouldUseNativeSheet({ canPresent: true, id: 'account', rows: someRows })).toBe(true);
	});

	it('takes the native branch for rows that are supplied but still empty', () => {
		// Supplied-ness, not content: EventDetails passes `$derived` rows that are
		// `[]` until a block is selected. Branching on emptiness would park that
		// caller on the web branch at mount and then flip it mid-life — after the
		// row/dismiss subscriptions have already been wired for the branch it left.
		expect(shouldUseNativeSheet({ canPresent: true, id: 'event-details', rows: [] })).toBe(true);
	});
});

describe('nativeSheetRowsToPresent · present or dismiss on the native branch', () => {
	it('presents the rows while open', () => {
		expect(nativeSheetRowsToPresent(true, someRows)).toBe(someRows);
	});

	it('dismisses when closed', () => {
		expect(nativeSheetRowsToPresent(false, someRows)).toBeNull();
	});

	it('dismisses rather than presenting an empty sheet', () => {
		// The same invisible modal by a second route — an open native sheet with
		// nothing in it. Dismissing at least leaves no ghost surface behind.
		expect(nativeSheetRowsToPresent(true, [])).toBeNull();
	});

	it('dismisses when rows are absent entirely', () => {
		expect(nativeSheetRowsToPresent(true, undefined)).toBeNull();
	});

	it('stays dismissed when closed with no rows', () => {
		expect(nativeSheetRowsToPresent(false, undefined)).toBeNull();
	});
});
