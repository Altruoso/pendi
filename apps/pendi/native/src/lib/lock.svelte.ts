import { IS_MOBILE } from './platform';

const LS_KEY = 'pendi-app-lock';

function readFlag(): boolean {
	try {
		return localStorage.getItem(LS_KEY) === '1';
	} catch {
		return false;
	}
}

function writeFlag(on: boolean): void {
	try {
		if (on) localStorage.setItem(LS_KEY, '1');
		else localStorage.removeItem(LS_KEY);
	} catch {
		/* no storage (private mode) — nothing to persist */
	}
}

/**
 * Run the native biometric prompt. Resolves true on success — or when there's
 * nothing to prompt (desktop, or no biometrics enrolled), so the gate never
 * traps a device that can't answer it. Resolves false only on an explicit
 * cancel / failure.
 */
async function runBiometric(reason: string): Promise<boolean> {
	if (!IS_MOBILE) return true;
	try {
		const { checkStatus, authenticate } = await import('@tauri-apps/plugin-biometric');
		if (!(await checkStatus()).isAvailable) return true;
		await authenticate(reason, { allowDeviceCredential: true });
		return true;
	} catch {
		return false;
	}
}

/**
 * Biometric app lock — OPT-IN, off by default. The user turns it on in
 * Settings → Advanced; only then does the native shell gate launch behind a
 * Face ID / fingerprint / device-credential prompt. Left off (the default),
 * the app never prompts — which is also what keeps simulators, where no
 * biometrics are enrolled, from stalling on an unanswerable prompt.
 *
 * Mobile-only: the biometric plugin doesn't exist on desktop, where the gate
 * is always a pass-through.
 */
class AppLock {
	/** Opted in? Mirrors the persisted flag; drives the settings toggle. */
	enabled = $state(false);
	/** Biometrics actually usable on this device — the toggle is inert without. */
	available = $state(false);
	loaded = $state(false);

	/** Load the persisted opt-in and probe availability (for the settings UI).
	 *  Only queries status — it never shows a prompt, so it's safe at launch. */
	async init(): Promise<void> {
		this.enabled = readFlag();
		if (IS_MOBILE) {
			try {
				const { checkStatus } = await import('@tauri-apps/plugin-biometric');
				this.available = (await checkStatus()).isAvailable;
			} catch {
				this.available = false;
			}
		}
		this.loaded = true;
	}

	/** The launch gate. Pass-through unless the user opted in (and on mobile).
	 *  Reads the flag directly, so it's correct even before `init` resolves. */
	async ensureUnlocked(): Promise<boolean> {
		if (!IS_MOBILE || !readFlag()) return true;
		return runBiometric('Unlock Pendi');
	}

	/**
	 * Toggle the opt-in. Turning it ON first runs one auth so the user proves
	 * the gate works before they could ever be locked behind it — if that's
	 * cancelled or fails, the setting stays off. Returns the value actually saved.
	 */
	async setEnabled(on: boolean): Promise<boolean> {
		if (on && !(await runBiometric('Turn on app lock'))) return false;
		this.enabled = on;
		writeFlag(on);
		return on;
	}
}

export const appLock = new AppLock();
