/*
 * Pendi Web Push service worker. Plain (non-bundled) so it stays framework-
 * agnostic under adapter-static and is served at the origin root (scope "/").
 * Registered on demand from the notification settings toggle — never on load.
 *
 * Payload shape (from the server's WebPushSender):
 *   { title, body, data: { kind, conversationId?, circleId?, storyId?, ... } }
 */

self.addEventListener('push', (event) => {
	let payload = {};
	try {
		payload = event.data ? event.data.json() : {};
	} catch {
		payload = { title: 'Pendi', body: event.data ? event.data.text() : '' };
	}
	const data = payload.data || {};
	const title = payload.title || 'Pendi';
	event.waitUntil(
		self.registration.showNotification(title, {
			body: payload.body || '',
			icon: '/apple-touch-icon.png',
			badge: '/apple-touch-icon.png',
			// Collapse repeated notifications for the same thread/author.
			tag: data.collapseKey || undefined,
			renotify: !!data.collapseKey,
			data
		})
	);
});

self.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const url = deepLinkPath(event.notification.data || {});
	event.waitUntil(
		(async () => {
			const all = await self.clients.matchAll({
				type: 'window',
				includeUncontrolled: true
			});
			for (const client of all) {
				if ('focus' in client) {
					await client.focus();
					if ('navigate' in client) {
						try {
							await client.navigate(url);
						} catch {
							/* cross-origin / not allowed — focus is enough */
						}
					}
					return;
				}
			}
			await self.clients.openWindow(url);
		})()
	);
});

// A subscription can be rotated by the browser/push service — re-subscribe and
// let the app re-register it on next launch (it reconciles on the settings load).
self.addEventListener('pushsubscriptionchange', (event) => {
	event.waitUntil(
		(async () => {
			try {
				const appServerKey = event.oldSubscription?.options?.applicationServerKey;
				if (appServerKey) {
					await self.registration.pushManager.subscribe({
						userVisibleOnly: true,
						applicationServerKey: appServerKey
					});
				}
			} catch {
				/* the app re-subscribes from settings if this fails */
			}
		})()
	);
});

/** Map a push payload to an in-app route. All social surfaces live on /chat
 *  (conversations, requests, and story rings), so route there. */
function deepLinkPath(data) {
	switch (data && data.kind) {
		case 'message':
		case 'friendRequest':
		case 'friendAccepted':
		case 'circleInvite':
		case 'story':
			return '/chat';
		default:
			return '/';
	}
}
