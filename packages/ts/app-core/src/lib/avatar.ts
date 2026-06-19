// Profile-avatar upload/serve helpers. The API stores the image in a SurrealDB
// bucket (or inline) and only serves it to the authenticated owner, so we fetch
// the bytes with the bearer token and hand the UI a local object URL to display.
import { runtime } from './runtime.js';
import { getToken } from './token.js';

const authHeaders = (): Record<string, string> => {
	const t = getToken();
	return t ? { Authorization: `Bearer ${t}` } : {};
};

const apiUrl = () => runtime.apiUrl().replace(/\/+$/, '');
const doFetch = (...args: Parameters<typeof fetch>) => runtime.fetchImpl()(...args);

/**
 * Resolve an avatar GET response to an `<img>`-usable src. An avatar synced from
 * a connected account comes back as JSON `{ url }` (a public provider CDN link
 * used directly); an uploaded one comes back as image bytes the bearer-token
 * fetch turns into a local object URL.
 */
async function avatarSrc(res: Response): Promise<string> {
	if ((res.headers.get('content-type') ?? '').includes('application/json')) {
		const { url } = (await res.json()) as { url: string };
		return url;
	}
	return URL.createObjectURL(await res.blob());
}

/** Upload/replace the avatar (raw image bytes; Content-Type carries the MIME). */
export async function uploadAvatar(file: File): Promise<void> {
	const res = await doFetch(`${apiUrl()}/profile/avatar`, {
		method: 'POST',
		headers: { ...authHeaders(), 'Content-Type': file.type },
		body: file
	});
	if (!res.ok) {
		const msg =
			res.status === 503 ? 'Avatar storage is not enabled on the server' : await res.text();
		throw new Error(msg || 'Upload failed');
	}
}

/** Per-user object-URL cache for friend/circle-mate avatars (one fetch each). */
const friendAvatarCache = new Map<string, Promise<string | null>>();

/**
 * Fetch an avatar as an object URL, or null when none is set.
 *  - no `userId` → the signed-in user's own avatar (`/profile/avatar`).
 *  - `userId` → a friend/circle-mate's avatar (`/circles/users/:id/avatar`),
 *    cached; the server 404s/403s when there's no avatar or no shared context.
 * An `<img src>` can't carry the bearer token, so we fetch the bytes and hand
 * the UI a local object URL.
 */
export async function fetchAvatarUrl(userId?: string): Promise<string | null> {
	if (!userId) {
		// `no-store`: the owner's avatar changes in place (same URL), so a cached
		// GET would keep showing the old image after an upload until a hard
		// refresh. Skipping the HTTP cache makes re-fetches (nav menu, profile
		// form remount) reflect a new upload immediately.
		const res = await doFetch(`${apiUrl()}/profile/avatar`, {
			headers: authHeaders(),
			cache: 'no-store'
		});
		if (res.status === 404) return null;
		if (!res.ok) throw new Error('Could not load avatar');
		return avatarSrc(res);
	}
	const cached = friendAvatarCache.get(userId);
	if (cached) return cached;
	const pending = (async () => {
		try {
			const res = await doFetch(`${apiUrl()}/circles/users/${encodeURIComponent(userId)}/avatar`, {
				headers: authHeaders(),
				cache: 'no-store'
			});
			// 404 (none) / 403 (not allowed) cache as null — a real, stable answer.
			if (!res.ok) return null;
			return avatarSrc(res);
		} catch {
			// Transient network error — drop the entry so the next render can retry.
			friendAvatarCache.delete(userId);
			return null;
		}
	})();
	friendAvatarCache.set(userId, pending);
	return pending;
}

/**
 * Forget cached *misses* (users we resolved to "no avatar", e.g. a 403 while
 * they were still a pending request). Call when the social graph changes so a
 * newly-accepted friend's photo is re-fetched instead of staying blank. Only
 * drops null entries — never revokes a live object URL that's still on screen.
 */
export function forgetMissingAvatars(): void {
	for (const [id, pending] of friendAvatarCache) {
		void pending
			.then((url) => {
				if (!url) friendAvatarCache.delete(id);
			})
			.catch(() => friendAvatarCache.delete(id));
	}
}

/** Drop cached friend avatar object URLs (call on logout / hard refresh). */
export function clearFriendAvatarCache(): void {
	for (const pending of friendAvatarCache.values()) {
		pending.then((url) => url && URL.revokeObjectURL(url)).catch(() => {});
	}
	friendAvatarCache.clear();
}

/**
 * Fetch the current avatar as a `data:` URL, or null when none is set. The
 * native account button (Liquid Glass overlay) decodes bitmaps natively from
 * base64 / data URLs — an object URL won't do.
 */
export async function fetchAvatarDataUrl(): Promise<string | null> {
	const res = await doFetch(`${apiUrl()}/profile/avatar`, {
		headers: authHeaders(),
		cache: 'no-store'
	});
	if (res.status === 404) return null;
	if (!res.ok) throw new Error('Could not load avatar');
	// A synced avatar is already a usable (provider CDN) URL — hand it back as-is.
	if ((res.headers.get('content-type') ?? '').includes('application/json')) {
		const { url } = (await res.json()) as { url: string };
		return url;
	}
	const blob = await res.blob();
	return await new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onerror = () => reject(reader.error);
		reader.onload = () => resolve(reader.result as string);
		reader.readAsDataURL(blob);
	});
}

/** Remove the avatar. */
export async function deleteAvatar(): Promise<void> {
	const res = await doFetch(`${apiUrl()}/profile/avatar`, {
		method: 'DELETE',
		headers: authHeaders()
	});
	if (!res.ok && res.status !== 404) throw new Error('Could not remove avatar');
}
