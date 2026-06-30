import { isTauri } from '@tauri-apps/api/core';
import type { ShareBridge } from '@pendi/app-core';
import { IS_MOBILE } from './platform';

/**
 * The mobile implementation of app-core's ShareBridge: a thin passthrough to
 * tauri-plugin-sharekit's shareText (iOS Share Pane / Android Sharesheet).
 * Resolves undefined on desktop/browser so the compile-time IS_MOBILE check
 * dead-code-eliminates the plugin import from desktop builds (same pattern as
 * the health / stt bridges). Its presence is also app-core's mobile-native
 * signal for the "Invite to Pendi" action.
 */
export async function nativeShareBridge(): Promise<ShareBridge | undefined> {
	if (!IS_MOBILE || !isTauri()) return undefined;
	const s = await import('@choochmeque/tauri-plugin-sharekit-api');
	return {
		shareText: (text) => s.shareText(text)
	};
}
