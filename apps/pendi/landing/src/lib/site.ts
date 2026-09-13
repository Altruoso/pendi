/**
 * Site-wide constants.
 *
 * Every URL the landing emits (canonical, og:url, sitemap, JSON-LD @id) is
 * derived from ORIGIN through `abs()`, so the origin is stated once. The
 * trailing-slash convention matters more than which one you pick: canonical,
 * sitemap and internal links must agree or Google picks a winner for you, and
 * it may not be the one you meant. Convention here: no trailing slash except
 * the root, which is `https://pendi.io/`.
 */
export const ORIGIN = 'https://pendi.io';

/** The real app. */
export const APP_URL = 'https://app.pendi.io';

/** Where people can reach Pendi's owners for help and feedback. */
export const SUPPORT_EMAIL = 'support@altruoso.com';

/** Community, and where Android testing access is handed out. */
export const DISCORD_URL = 'https://discord.gg/bgsWmRRMjZ';

/**
 * The iOS beta, joinable directly: no Discord hop, no request to approve. Apple
 * hands out TestFlight access from this link itself, so it is the one platform
 * where "become a tester" is a single click, and the copy around it should say so
 * rather than routing iPhone users through the community first.
 */
export const TESTFLIGHT_URL = 'https://testflight.apple.com/join/wkyvvvAA';

/** The company that makes Pendi. */
export const PUBLISHER = { name: 'Altruoso', url: 'https://altruoso.com' } as const;

/** The demo on the home page, also the subject of the VideoObject node. */
export const DEMO_VIDEO = {
	id: 'ACtSlBZwyA4',
	name: 'Pendi early-access demo: a real day, up close',
	description:
		'A walkthrough of Pendi as it stands today: a real timeline placed by the energy model, the Life tab, and the chat making real, visible edits to the day.',
	/** ISO 8601 duration. */
	duration: 'PT4M39S',
	/**
	 * ISO 8601 datetime **with an offset**, copied from what YouTube itself
	 * publishes for this video. Required by VideoObject and must not be in the
	 * future. A date alone is what Search Console rejects: it reads as an invalid
	 * datetime AND as one missing a time zone, so Googlebot would otherwise
	 * resolve the day in its own zone rather than ours.
	 */
	uploadDate: '2026-07-27T23:22:27-07:00'
} as const;

/**
 * When the competitor claims on /compare were last checked against their public
 * pages. Rendered on every comparison page so a reader can judge how stale a
 * claim might be, and so a wrong claim is dated rather than timeless.
 */
export const COMPARISON_CHECKED = '2026-07-29';

/** Absolute URL for a site-relative path. `/` in, `https://pendi.io/` out. */
export function abs(path = '/'): string {
	if (path === '/') return `${ORIGIN}/`;
	return `${ORIGIN}${path.startsWith('/') ? path : `/${path}`}`;
}
