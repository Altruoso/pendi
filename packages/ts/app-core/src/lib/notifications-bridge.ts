/**
 * Native push bridge contract. The native (Tauri) shell implements this over
 * the choochmeque notifications plugin (FCM token on Android, APNs token on
 * iOS); web/desktop leave it undefined and the app falls back to Web Push (web)
 * or shows notifications as unavailable.
 */

export interface NativePushRegistration {
	/** The device push token (FCM on Android, APNs on iOS). */
	token: string;
	platform: 'android' | 'ios';
}

export interface NativeForegroundNotification {
	title?: string;
	body?: string;
	data?: Record<string, string>;
}

export interface NotificationsBridge {
	/** Ensure notification permission (requesting if needed). */
	requestPermission(): Promise<boolean>;
	/** Register for push; returns the device token + platform, or null. */
	registerForPush(): Promise<NativePushRegistration | null>;
	/** Listen for push delivered while the app is foregrounded. Returns an
	 *  unsubscribe function. */
	onForeground(handler: (n: NativeForegroundNotification) => void): Promise<() => void>;
}
