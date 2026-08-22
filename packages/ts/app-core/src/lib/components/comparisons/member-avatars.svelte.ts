// Faces for the people in a comparison, as DATA rather than as components: the
// chart is presentational and takes a plain record, where `AvatarChip` resolves
// one face per instance.
//
// Absence is the ordinary case, not an error — `fetchAvatarUrl` answers null
// both for somebody with no photo and for somebody the viewer may not resolve
// (the per-user endpoint 403s across a block), and the two are indistinguishable
// on purpose.
import type { PublicUser } from '@pendi/types';
import { fetchAvatarUrl } from '$lib/avatar.js';

/**
 * A reactive `userId → avatar URL` record, filled in as the resolves land. Must
 * be called during component init — it opens an `$effect`. A user with no photo
 * never gets a key, so `record[id]` is `undefined` for "nothing to draw".
 *
 * `members` is a GETTER so the set can grow: somebody accepting an invitation
 * mid-session gets their face fetched without the caller re-mounting anything.
 */
export function memberAvatars(members: () => PublicUser[]): Record<string, string> {
	const urls = $state<Record<string, string>>({});

	// Reads `members()` and NOTHING ELSE — in particular not `urls`, which it
	// writes. The de-duplication that would buy is already `fetchAvatarUrl`'s,
	// which memoises one resolve per user per session.
	$effect(() => {
		for (const u of members()) {
			// `hasAvatar` is only populated on some payloads, so anything but a
			// definite false is worth a try — the rule AvatarChip follows too.
			if (u.hasAvatar === false || u.deleted) continue;
			void fetchAvatarUrl(u.id)
				.then((url) => {
					if (url) urls[u.id] = url;
				})
				.catch(() => {
					// A face is decoration on every surface that asks for one.
				});
		}
	});

	return urls;
}
