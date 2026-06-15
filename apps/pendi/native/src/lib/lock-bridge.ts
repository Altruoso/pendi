import type { LockBridge } from '@pendi/app-core';
import { IS_MOBILE } from './platform';

/**
 * Native biometric bridge for app-core's app lock (@tauri-apps/plugin-biometric).
 * Mobile-only — desktop has no biometric plugin, so we return undefined and the
 * shared lock store reports it unavailable. The plugin import is dynamic so it's
 * dead-code-eliminated from desktop builds.
 */
export function nativeLockBridge(): LockBridge | undefined {
	if (!IS_MOBILE) return undefined;
	return {
		async isAvailable() {
			try {
				const { checkStatus } = await import('@tauri-apps/plugin-biometric');
				return (await checkStatus()).isAvailable;
			} catch {
				return false;
			}
		},
		async authenticate(reason) {
			try {
				const { checkStatus, authenticate } = await import('@tauri-apps/plugin-biometric');
				// No biometrics enrolled → nothing to prompt; pass through.
				if (!(await checkStatus()).isAvailable) return true;
				await authenticate(reason, { allowDeviceCredential: true });
				return true;
			} catch {
				return false;
			}
		}
	};
}
