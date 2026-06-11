import { IS_MOBILE } from './platform';

/**
 * Biometric app unlock (mobile only — the plugin doesn't exist on desktop).
 * Returns true when the user may proceed: desktop, no biometrics enrolled,
 * or a successful Face ID / fingerprint / device-credential prompt.
 */
export async function ensureUnlocked(): Promise<boolean> {
	if (!IS_MOBILE) return true;
	try {
		const { checkStatus, authenticate } = await import('@tauri-apps/plugin-biometric');
		const status = await checkStatus();
		if (!status.isAvailable) return true;
		await authenticate('Unlock Pendi', { allowDeviceCredential: true });
		return true;
	} catch {
		return false; // cancelled or failed — caller shows the locked screen
	}
}
