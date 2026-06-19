// A version counter bumped whenever the signed-in user changes their own avatar
// (upload or delete on the settings page). The nav bar — both the web `<img>`
// and the native profile button — watches this so it re-fetches the fresh photo
// immediately, instead of showing a stale one until a full reload.
//
// The avatar API hands back a fresh presigned GET (or a `data:` URL on-device)
// on every call, so a plain re-fetch is all that's needed — no cache-busting.
let version = $state(0);

export const avatarSignal = {
	get version(): number {
		return version;
	},
	/** Call after a successful avatar upload or delete. */
	bump(): void {
		version += 1;
	}
};
