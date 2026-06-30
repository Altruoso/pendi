import { isTauri } from '@tauri-apps/api/core';
import type { ShareBridge } from '@pendi/app-core';
import { IS_MOBILE } from './platform';

/**
 * The mobile implementation of app-core's ShareBridge: a thin passthrough to our
 * tauri-plugin-sharehub (iOS Share Pane / Android Sharesheet for OUT; the App Group /
 * filesDir share-target queue for IN). Resolves undefined on desktop/browser so the
 * compile-time IS_MOBILE check dead-code-eliminates the plugin import from desktop
 * builds (same pattern as the health / stt bridges). Its presence is also app-core's
 * mobile-native signal for the "Invite to Pendi" action and the /share flow.
 */
export async function nativeShareBridge(): Promise<ShareBridge | undefined> {
	if (!IS_MOBILE || !isTauri()) return undefined;
	const s = await import('@sosweetham/tauri-plugin-sharehub-api');
	return {
		shareText: (text) => s.shareText(text),
		shareFile: (url, opts) => s.shareFile(url, opts),
		getPendingShares: () => s.getPendingShares(),
		readSharedItem: (id) => s.readSharedItem(id),
		clearPendingShares: () => s.clearPendingShares(),
		onShare: (cb) => s.onShare(cb)
	};
}
