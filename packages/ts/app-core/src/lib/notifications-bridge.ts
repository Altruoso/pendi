/** Native push bridge contract. Web/desktop leave it undefined and the app falls
 *  back to Web Push, or shows notifications as unavailable. */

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

export interface NativeNotificationTap {
	/** The push's data bag (deep-link fields: kind, conversationId, circleId,
	 *  actorId, …) — the same string map the server attaches to every transport. */
	data?: Record<string, string>;
}

export interface NotificationsBridge {
	requestPermission(): Promise<boolean>;
	registerForPush(): Promise<NativePushRegistration | null>;
	/** Push delivered while the app is FOREGROUNDED. Returns an unsubscribe fn. */
	onForeground(handler: (n: NativeForegroundNotification) => void): Promise<() => void>;
	/** The user TAPPING a notification — a warm tap and a cold start (the app
	 *  launched by the tap) alike. Returns an unsubscribe fn. */
	onNotificationTapped(handler: (n: NativeNotificationTap) => void): Promise<() => void>;
}
