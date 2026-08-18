/*
 * Pendi Web Push service worker. Plain (non-bundled) so it stays framework-
 * agnostic under adapter-static and is served at the origin root (scope "/").
 * Registered on demand from the notification settings toggle — never on load.
 *
 * Payload shape (from the server's WebPushSender):
 *   { title, body, data: { kind, conversationId?, circleId?, storyId?, ... } }
 */

self.addEventListener('push', (event) => {
	let payload;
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

/** `/?d=<date>&w=your-day&focus=<uid>` — the day surface, opened on the block.
 *  Keep in sync with app-core's planBlockPath (same construction, same order). */
function planBlockPath(data) {
	const parts = [];
	if (/^\d{4}-\d{2}-\d{2}$/.test(data.date || '')) parts.push('d=' + data.date);
	parts.push('w=your-day');
	if (data.entityId) parts.push('focus=' + encodeURIComponent(data.entityId));
	return '/?' + parts.join('&');
}

/** Map a push payload to an in-app route. Message pushes deep-link to the exact
 *  conversation: a circle thread (`/social/c/<circleId>`) or a friend DM
 *  (`/social/f/<actorId>` — in a DM the other party is the push actor). The
 *  conversationId is the API's derived id (`circle:<id>` / `dm:<lo>:<hi>` /
 *  `ai:pendi`); `circleId`/`actorId` match the ids the app uses in those routes.
 *  Friend requests/accepts, circle invites, and story rings surface on the chat
 *  list. */
function deepLinkPath(data) {
	if (!data) return '/';
	if (data.kind === 'message') {
		if (data.circleId) return '/social/c/' + data.circleId;
		const convo = data.conversationId || '';
		if (convo.startsWith('dm:')) return data.actorId ? '/social/f/' + data.actorId : '/social';
		if (convo.startsWith('ai:')) return '/life';
		return '/social';
	}
	switch (data.kind) {
		case 'friendRequest':
		case 'friendAccepted':
		case 'circleInvite':
		case 'story':
			return '/social';
		case 'project':
			// The projects page selects a project by `?p=`, not a path segment.
			return data.projectId ? '/projects?p=' + data.projectId : '/projects';
		case 'planTogether':
			// A circle hangout opens its circle; a meetup between two people has
			// no page of its own, so it lands on the social surface that lists it.
			return data.circleId ? '/social/c/' + data.circleId : '/social';
		case 'reminder':
			return '/todos';
		case 'mediaRelease':
			// Land on Life › You, where the Playlist + Continue rail live.
			return '/life?tab=you';
		case 'planBlock':
			// Land ON the block: the Your-day surface for its date, scrolled and
			// pulsed to the block itself. Mirrors app-core's deepLinkForPush.
			return planBlockPath(data);
		case 'rhythmNudge':
			// Rhythms are listed and edited on Life › You, and no page exists for one
			// on its own — so no id is read here even when one travelled.
			return '/life?tab=you';
		case 'comparison':
			// Open the comparison the notice is about. Without an id there is no
			// page to open, so fall back to the surface that lists them.
			return data.entityId ? '/social/compare/' + data.entityId : '/social';
		case 'mediaComparison':
			// The watching-together twin, and a DIFFERENT route on purpose: this id
			// names a media comparison, which `/social/compare` would resolve against
			// the tracker table. Same optional-id guard as its neighbour — the set of
			// publishers grows without this router being told.
			return data.entityId ? '/social/watch/' + data.entityId : '/social';
		default:
			return '/';
	}
}
