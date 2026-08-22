/** Native biometric bridge, declared here so app-core stays web-safe. Web/desktop
 *  leave it undefined and app lock stays unavailable — the toggle is shown but
 *  inert. */
export interface LockBridge {
	/** Whether biometrics / device passcode is usable on this device. */
	isAvailable(): Promise<boolean>;
	/** True on success, AND when there is nothing to prompt, so the launch gate never
	 *  traps a device that cannot answer it. False only on an explicit cancel or
	 *  failure. */
	authenticate(reason: string): Promise<boolean>;
}
