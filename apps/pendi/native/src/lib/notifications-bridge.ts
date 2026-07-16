import { invoke, isTauri } from '@tauri-apps/api/core';
import type { LocalNotificationInput, NotificationsBridge } from '@pendi/app-core';
import { IS_MOBILE, TAURI_PLATFORM } from './platform';

/**
 * The mobile implementation of app-core's NotificationsBridge over our own
 * push plugin (@spicavi/tauri-plugin-push-notifications): `registerForPush`
 * returns an FCM token on Android / an APNs token on iOS, which the server
 * sends via firebase-admin / apn respectively. Foreground receives and taps
 * (including the cold-start tap — the plugin queues and replays it) arrive
 * as plugin events. Resolves undefined off mobile so the plugin import is
 * dead-code-eliminated.
 */
export async function nativeNotificationsBridge(): Promise<NotificationsBridge | undefined> {
	if (!IS_MOBILE || !isTauri()) return undefined;
	const n = await import('@spicavi/tauri-plugin-push-notifications');
	return {
		requestPermission: async () => {
			if (await n.isPermissionGranted()) return true;
			return n.requestPermission();
		},
		registerForPush: async () => {
			const token = await n.registerForPush();
			if (!token) return null;
			return { token, platform: TAURI_PLATFORM === 'ios' ? 'ios' : 'android' };
		},
		onForeground: async (handler) => {
			// Only foreground PUSH deliveries route here — the plugin emits
			// nothing for local notifications, so no source filtering needed.
			const listener = await n.onNotificationReceived((evt) => {
				handler({ title: evt.title, body: evt.body, data: evt.data });
			});
			return () => void listener.unregister();
		},
		onNotificationTapped: async (handler) => {
			// Fires when the user taps a notification, and replays a cold-start
			// tap (app launched from a notification) as soon as we subscribe.
			// `data` carries the server's deep-link fields verbatim.
			const listener = await n.onNotificationTapped((evt) => {
				handler({ data: evt.data });
			});
			return () => void listener.unregister();
		},
		// Local scheduled notifications (arrival check-ins). Raw invoke() rather
		// than the guest-js exports: the npm package pinned here is still 0.1
		// (0.2's dist isn't published yet) while the Rust side is git-pinned to
		// 0.2 — the wire commands exist either way, and this keeps typechecking
		// decoupled from the npm release.
		scheduleLocal: (notification: LocalNotificationInput) =>
			invoke('plugin:push-notifications|schedule_local', { notification }),
		cancelLocal: (ids: number[]) => invoke('plugin:push-notifications|cancel_local', { ids })
	};
}
