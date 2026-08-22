// Profile-avatar helpers. Media lives in private S3: uploads go straight there by
// presigned PUT and the API hands back a short-lived presigned GET usable
// directly in `<img src>`. On-device mode stores inline and returns a `data:`
// URL. Everything routes through the mode-aware `api` facade.
import { api } from './api.js';
import { runtime } from './runtime.js';

export async function uploadAvatar(file: File): Promise<void> {
	await api.uploadAvatar(file);
}

/** One resolve per user per session. */
const friendAvatarCache = new Map<string, Promise<string | null>>();

/**
 * An `<img>`-usable avatar URL — presigned S3, a provider CDN link, or a `data:`
 * URL on device — or null when none is set. No `userId` means the signed-in
 * user's own; a `userId` is a friend or circle-mate's, cached, with a 404/403
 * reading as null.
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
 * Forget cached MISSES only. Call when the social graph changes, so a
 * newly-accepted friend's photo is re-fetched instead of staying blank.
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

/** Call on logout. The URLs are plain presigned/provider links, so there is
 *  nothing to revoke. */
export function clearFriendAvatarCache(): void {
	friendAvatarCache.clear();
}

/**
 * The current avatar as a `data:` URL, or null when none is set. The native
 * account button decodes bitmaps only from data URLs, so a presigned or provider
 * link is fetched and converted here.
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

export async function deleteAvatar(): Promise<void> {
	await api.deleteAvatar();
}

/**
 * Up to two uppercase initials from a display name, falling back to a friendly
 * face when there is nothing to derive. Every avatar fallback reads this, so the
 * glyph never drifts.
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
