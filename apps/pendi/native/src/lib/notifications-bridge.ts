import { isTauri } from '@tauri-apps/api/core';
import type { NotificationsBridge } from '@pendi/app-core';
import { IS_MOBILE, TAURI_PLATFORM } from './platform';

/**
 * The mobile implementation of app-core's NotificationsBridge over the
 * choochmeque notifications plugin (same as the metastate app):
 * `registerForPushNotifications` returns an FCM token on Android / an APNs token
 * on iOS, which the server sends via firebase-admin / apn respectively.
 * Resolves undefined off mobile so the plugin import is dead-code-eliminated.
 */
export async function nativeNotificationsBridge(): Promise<NotificationsBridge | undefined> {
	if (!IS_MOBILE || !isTauri()) return undefined;
	const n = await import('@choochmeque/tauri-plugin-notifications-api');
	return {
		requestPermission: async () => {
			if (await n.isPermissionGranted()) return true;
			return (await n.requestPermission()) === 'granted';
		},
		registerForPush: async () => {
			const token = await n.registerForPushNotifications();
			if (!token) return null;
			return { token, platform: TAURI_PLATFORM === 'ios' ? 'ios' : 'android' };
		},
		onForeground: async (handler) => {
			const listener = await n.onNotificationReceived((evt) => {
				// Only push-delivered notifications route here (not local ones).
				const source = (evt as { source?: string }).source;
				if (source && source !== 'push') return;
				handler({
					title: evt.title ?? undefined,
					body: evt.body ?? undefined,
					data: stringMap((evt as { extra?: unknown }).extra)
				});
			});
			return () => listener.unregister();
		},
		onNotificationTapped: async (handler) => {
			// Fires when the user taps a notification (push or local), and replays
			// a cold-start tap (app launched from a notification) as soon as we
			// subscribe. `data` carries the server's deep-link fields verbatim.
			const listener = await n.onNotificationClicked((evt) => {
				handler({ data: evt.data ?? undefined });
			});
			return () => listener.unregister();
		}
	};
}

/** Keep only string-valued entries from a loose payload bag. */
function stringMap(extra: unknown): Record<string, string> | undefined {
	if (!extra || typeof extra !== 'object') return undefined;
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(extra as Record<string, unknown>)) {
		if (typeof v === 'string') out[k] = v;
	}
	return Object.keys(out).length ? out : undefined;
}
