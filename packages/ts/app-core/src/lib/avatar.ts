// Profile-avatar helpers. Media now lives in private S3: uploads go straight to
// S3 via a presigned PUT (handled inside the client), and the API hands back a
// short-lived presigned GET URL usable directly in `<img src>` — so there are no
// more bearer-fetched object URLs to manage. On-device mode stores inline and
// returns a `data:` URL. Everything routes through the mode-aware `api` facade.
import { api } from './api.js';
import { runtime } from './runtime.js';

/** Upload/replace the avatar. `file` is a picked/captured image. */
export async function uploadAvatar(file: File): Promise<void> {
	await api.uploadAvatar(file);
}

/** Per-user cache of resolved avatar URLs (one resolve each per session). */
const friendAvatarCache = new Map<string, Promise<string | null>>();

/**
 * An `<img>`-usable avatar URL, or null when none is set.
 *  - no `userId` → the signed-in user's own avatar.
 *  - `userId` → a friend/circle-mate's avatar (cached; 404/403 → null).
 * The returned URL is a presigned S3 link, a provider CDN URL, or a `data:` URL
 * (on-device) — all directly assignable to `<img src>`.
 */
export async function fetchAvatarUrl(userId?: string): Promise<string | null> {
	if (!userId) return api.getAvatarUrl();
	const cached = friendAvatarCache.get(userId);
	if (cached) return cached;
	const pending = (async () => {
		try {
			return await api.getAvatarUrl(userId);
		} catch {
			// Transient error — drop the entry so the next render can retry.
			friendAvatarCache.delete(userId);
			return null;
		}
	})();
	friendAvatarCache.set(userId, pending);
	return pending;
}

/**
 * Forget cached *misses* (users we resolved to "no avatar"). Call when the
 * social graph changes so a newly-accepted friend's photo is re-fetched instead
 * of staying blank. Only drops null entries.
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

/** Drop cached friend avatar URLs (call on logout / hard refresh). The URLs are
 *  plain presigned/provider links now, so there's nothing to revoke. */
export function clearFriendAvatarCache(): void {
	friendAvatarCache.clear();
}

/**
 * The current avatar as a `data:` URL, or null when none is set. The native
 * account button (Liquid Glass overlay) decodes bitmaps natively from data
 * URLs, so a presigned/provider link is fetched and converted here.
 */
export async function fetchAvatarDataUrl(): Promise<string | null> {
	const url = await api.getAvatarUrl();
	if (!url) return null;
	if (url.startsWith('data:')) return url;
	const res = await runtime.fetchImpl()(url);
	if (!res.ok) return null;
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
	await api.deleteAvatar();
}

/**
 * Up to two uppercase initials from a display name, falling back to a friendly
 * face when there's nothing to derive. The avatar fallback (nav pill, sidebar
 * nav-user, account-menu header) all read this so the glyph never drifts.
 */
export function initialsFromName(name: string | null | undefined): string {
	return (
		(name ?? '')
			.trim()
			.split(/\s+/)
			.map((s) => s[0])
			.filter(Boolean)
			.slice(0, 2)
			.join('')
			.toUpperCase() || '🙂'
	);
}
