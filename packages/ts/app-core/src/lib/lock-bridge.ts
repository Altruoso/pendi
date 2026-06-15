/**
 * Native biometric bridge — declared here so app-core stays web-safe (no plugin
 * imports), mirroring `health-bridge`. The native shell provides it via
 * initRuntime({ lock }) on mobile; web/desktop leave it undefined and app lock
 * stays unavailable (the toggle is shown but inert).
 */
export interface LockBridge {
	/** Whether biometrics / device passcode is usable on this device. */
	isAvailable(): Promise<boolean>;
	/**
	 * Show the native auth prompt. Resolves true on success — or when there's
	 * nothing to prompt — so the launch gate never traps a device that can't
	 * answer it; false only on an explicit cancel / failure.
	 */
	authenticate(reason: string): Promise<boolean>;
}
