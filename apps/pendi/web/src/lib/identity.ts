// Minimal pre-auth identity: a stable per-browser id that keys the user's
// server-stored profile. Just the key — never the profile (web is online-only).
// Upgrades to real authentication later. See docs/ARCHITECTURE.md.
const KEY = 'pendi_user_id';

export function getUserId(): string {
	if (typeof localStorage === 'undefined') return 'anonymous';
	let id = localStorage.getItem(KEY);
	if (!id) {
		id = crypto.randomUUID();
		localStorage.setItem(KEY, id);
	}
	return id;
}
