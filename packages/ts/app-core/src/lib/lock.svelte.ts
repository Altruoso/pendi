import { runtime } from './runtime.js';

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

/** Prompt via the native bridge. No bridge (web/desktop) → pass-through, so the
 *  gate never traps a device that can't answer it. */
async function runBiometric(reason: string): Promise<boolean> {
	const lock = runtime.lock?.();
	if (!lock) return true;
	return lock.authenticate(reason).catch(() => false);
}

/**
 * Biometric app lock — OPT-IN, off by default. The user turns it on in
 * Settings → Advanced; only then does the shell gate launch behind a Face ID /
 * fingerprint / device-credential prompt. Left off (the default), it never
 * prompts. The native biometric capability is injected via `runtime.lock`
 * (the native shell); web/desktop have no bridge, so it stays unavailable.
 */
class AppLock {
	/** Opted in? Mirrors the persisted flag; drives the settings toggle. */
	enabled = $state(false);
	/** Biometrics actually usable here — the toggle is inert without. */
	available = $state(false);
	loaded = $state(false);

	/** Load the persisted opt-in and probe availability (for the settings UI).
	 *  Only queries status — it never shows a prompt, so it's safe at launch. */
	async init(): Promise<void> {
		this.enabled = readFlag();
		const lock = runtime.lock?.();
		this.available = lock ? await lock.isAvailable().catch(() => false) : false;
		this.loaded = true;
	}

	/** The launch gate. Pass-through unless the user opted in. Reads the flag
	 *  directly, so it's correct even before `init` resolves. */
	async ensureUnlocked(): Promise<boolean> {
		if (!readFlag()) return true;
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
