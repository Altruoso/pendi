// Bumped whenever the signed-in user changes their own avatar, so the nav bar —
// the web `<img>` and the native profile button alike — re-fetches instead of
// showing a stale photo until a full reload. The avatar API hands back a fresh
// presigned GET on every call, so a plain re-fetch is enough and nothing here
// needs cache-busting.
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
