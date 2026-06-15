import { isTauri } from '@tauri-apps/api/core';
import type { HealthBridge } from '@pendi/app-core';
import { IS_MOBILE } from './platform';

/**
 * The mobile implementation of app-core's HealthBridge: a thin passthrough
 * to tauri-plugin-health. Resolves undefined on desktop/browser so the
 * compile-time IS_MOBILE check dead-code-eliminates the plugin import from
 * desktop builds (same pattern as the barcode-scanner usage).
 */
export async function nativeHealthBridge(): Promise<HealthBridge | undefined> {
	if (!IS_MOBILE || !isTauri()) return undefined;
	const h = await import('@sosweetham/tauri-plugin-health-api');
	return {
		isAvailable: () => h.isAvailable(),
		requestPermissions: (options) =>
			h.requestPermissions(options as Parameters<typeof h.requestPermissions>[0]),
		checkPermissions: () => h.checkPermissions(),
		queryAggregated: (options) =>
			h.queryAggregated(options as Parameters<typeof h.queryAggregated>[0]),
		querySleep: (options) => h.querySleep(options),
		queryWorkouts: (options) => h.queryWorkouts(options),
		openSettings: () => h.openSettings()
	};
}
