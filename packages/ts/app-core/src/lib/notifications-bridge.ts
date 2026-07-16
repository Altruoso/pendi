/**
 * Native push bridge contract. The native (Tauri) shell implements this over
 * our own push plugin (@spicavi/tauri-plugin-push-notifications — FCM token
 * on Android, APNs token on iOS); web/desktop leave it undefined and the app
 * falls back to Web Push (web) or shows notifications as unavailable.
 */

/** An OS-local notification to schedule (a reminder — no server involved). */
export interface LocalNotificationInput {
	/** Stable 32-bit int id — scheduling the same id again REPLACES the
	 *  pending notification (the resync primitive). */
	id: number;
	title: string;
	body?: string;
	/** Epoch ms to fire at. Past instants fire immediately. */
	atMs: number;
	/** Delivered back through onNotificationTapped as the data bag. */
	data?: Record<string, string>;
}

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
	/** Ensure notification permission (requesting if needed). */
	requestPermission(): Promise<boolean>;
	/** Register for push; returns the device token + platform, or null. */
	registerForPush(): Promise<NativePushRegistration | null>;
	/** Listen for push delivered while the app is foregrounded. Returns an
	 *  unsubscribe function. */
	onForeground(handler: (n: NativeForegroundNotification) => void): Promise<() => void>;
	/** Listen for the user TAPPING a notification — fires for a warm tap and for
	 *  a cold start (the app launched by the tap). Returns an unsubscribe
	 *  function. Use the data bag to deep-link to the relevant content. */
	onNotificationTapped(handler: (n: NativeNotificationTap) => void): Promise<() => void>;
	/** Schedule an OS-local notification (mobile only — optional so older
	 *  bridge implementations remain valid). Taps arrive through the same
	 *  onNotificationTapped pipeline as push taps. */
	scheduleLocal?(n: LocalNotificationInput): Promise<void>;
	/** Cancel pending local notifications by id. */
	cancelLocal?(ids: number[]): Promise<void>;
}
