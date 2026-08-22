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

/** No bridge means PASS-THROUGH, so the gate never traps a device that cannot
 *  answer it. */
async function runBiometric(reason: string): Promise<boolean> {
	const lock = runtime.lock?.();
	if (!lock) return true;
	return lock.authenticate(reason).catch(() => false);
}

/**
 * Biometric app lock — OPT-IN, off by default, and it never prompts until the user
 * turns it on in Settings › Advanced. The capability is injected via `runtime.lock`,
 * so web and desktop have no bridge and it stays unavailable there.
 */
class AppLock {
	/** Mirrors the persisted flag. */
	enabled = $state(false);
	/** Biometrics actually usable here; the toggle is inert without. */
	available = $state(false);
	loaded = $state(false);

	/** Queries status only — it never shows a prompt, so it is safe at launch. */
	async init(): Promise<void> {
		this.enabled = readFlag();
		const lock = runtime.lock?.();
		this.available = lock ? await lock.isAvailable().catch(() => false) : false;
		this.loaded = true;
	}

	/** The launch gate: pass-through unless the user opted in. Reads the persisted
	 *  flag directly, so it is correct even before `init` resolves. */
	async ensureUnlocked(): Promise<boolean> {
		if (!readFlag()) return true;
		return runBiometric('Unlock Pendi');
	}

	/**
	 * Turning it ON first runs one auth, so the user proves the gate works before
	 * they could ever be locked behind it; a cancel or a failure leaves it off.
	 * Returns the value actually saved.
	 */
	async setEnabled(on: boolean): Promise<boolean> {
		if (on && !(await runBiometric('Turn on app lock'))) return false;
		this.enabled = on;
		writeFlag(on);
		return on;
	}
}

export const appLock = new AppLock();
