// Faces for the people in a comparison, resolved once each and shared by the
// surfaces that draw them.
//
// It exists because the CHART needs them as data — a line labelled with a face
// reads as a person rather than a colour — and a chart is presentational, so
// resolving a user id to a photo is the consumer's job. `AvatarChip` already
// does this for itself, one component per face; the chart takes a plain record.
//
// Absence is the ordinary case, not an error. `fetchAvatarUrl` answers null for
// somebody with no photo and for somebody the viewer may not resolve (the
// per-user endpoint 403s across a block), and the two are indistinguishable on
// purpose — a missing face is a missing face. Nothing here retries, warns, or
// renders a gap differently from a person who simply has no picture.
import type { PublicUser } from '@pendi/types';
import { fetchAvatarUrl } from '$lib/avatar.js';

/**
 * A reactive `userId → avatar URL` record, filled in as the resolves land.
 *
 * Call it during component init (it opens an `$effect`); read it in a
 * `$derived` and the map re-renders when a face arrives. Users with no photo
 * never get a key, so `record[id]` is `undefined` for "nothing to draw", which
 * is what every caller wants anyway.
 *
 * `members` is a getter so the set can grow — somebody accepting an invitation
 * mid-session gets their face fetched without the caller re-mounting anything.
 */
export function memberAvatars(members: () => PublicUser[]): Record<string, string> {
	const urls = $state<Record<string, string>>({});

	// It reads `members()` and NOTHING ELSE — in particular not `urls`, which it
	// writes. An effect that consulted its own output to decide what to skip
	// would depend on its own writes; the de-duplication that would buy is
	// already `fetchAvatarUrl`'s, which memoises one resolve per user per
	// session, so a repeat call on a re-render costs a cached promise. Assigning
	// the same URL back changes nothing and wakes nobody.
	$effect(() => {
		for (const u of members()) {
			// `hasAvatar` is only populated on some payloads, so anything but a
			// definite false is worth a try — the same rule AvatarChip follows.
			if (u.hasAvatar === false || u.deleted) continue;
			void fetchAvatarUrl(u.id)
				.then((url) => {
					if (url) urls[u.id] = url;
				})
				.catch(() => {
					// Nothing to say and nothing to show. A face is decoration on every
					// surface that asks for one.
				});
		}
	});

	return urls;
}
