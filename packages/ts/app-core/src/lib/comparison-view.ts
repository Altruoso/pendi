/**
 * Pure, viewer-relative readings of a {@link TrackerComparison}: whose row is
 * whose, who is in, which comparisons belong to a given relationship, and what
 * color each member's line takes.
 *
 * Kept OUT of `comparisons.svelte.ts` on purpose. This package's vitest config
 * deliberately bypasses the Svelte plugin because its unit tests cover PURE
 * modules, so a helper that lives beside `$state` cannot be imported by a test
 * at all. Splitting them is what makes these testable — see comparisons.test.ts.
 */
import type { ComparisonMember, TrackerComparison } from '@pendi/types';

/** The viewer's OWN member row, which is the only one carrying a `trackerId`. */
export function viewerRow(c: TrackerComparison, userId: string): ComparisonMember | undefined {
	return c.members.find((m) => m.user.id === userId);
}

/** The viewer has been offered this comparison and has not answered yet. */
export function isPendingFor(c: TrackerComparison, userId: string): boolean {
	return viewerRow(c, userId)?.status === 'pending';
}

/** Whoever started it — they alone rename it, move its goal, or delete it.
 *  Read off `owner` rather than a member row, as the type's doc requires. */
export function isOwnedBy(c: TrackerComparison, userId: string): boolean {
	return c.owner === userId;
}

/** Members who are in. Never sorted — the server's order is the only order,
 *  because any sort we chose here would be a ranking. */
export function joinedMembers(c: TrackerComparison): ComparisonMember[] {
	return c.members.filter((m) => m.status === 'accepted');
}

/** Members who have been invited and have not answered. They are not in yet;
 *  they are not late, and nobody is waiting on them. */
export function notInYet(c: TrackerComparison): ComparisonMember[] {
	return c.members.filter((m) => m.status === 'pending');
}

/** Every comparison shared with one friend — a friend-scope comparison carries
 *  no `audienceId` (its audience IS its member rows), so match on membership. */
export function withFriend(list: TrackerComparison[], friendUserId: string): TrackerComparison[] {
	return list.filter(
		(c) => c.scope === 'friend' && c.members.some((m) => m.user.id === friendUserId)
	);
}

/** Every comparison scoped to one circle. */
export function inCircle(list: TrackerComparison[], circleId: string): TrackerComparison[] {
	return list.filter((c) => c.scope === 'circle' && c.audienceId === circleId);
}

/** The offers waiting on the viewer — the requests-inbox source. */
export function pendingFor(list: TrackerComparison[], userId: string): TrackerComparison[] {
	return list.filter((c) => isPendingFor(c, userId));
}

/**
 * The line colors, in the members' own order.
 *
 * **Every entry is accent-INDEPENDENT, and that is the whole point.** An earlier
 * cut gave the viewer `var(--primary)` so they could find themselves, which
 * quietly broke DESIGN.md's promise that any accent works on any theme: the
 * accents and the kind tokens were drawn from the same wheel, so four of the
 * seven collide with a slot. Sky is `oklch(0.62 0.11 235)` and so is
 * `--kind-work` — character-identical on Dawn and Light, at TWO members, i.e.
 * every 1:1 friend comparison. Clementine, the default, is indistinguishable
 * from `--kind-break` on Dusk/Dark/Umber. No test can see it, because this
 * function emits token names and the clash only exists after CSS resolves them.
 * So `--primary` is not offered to anybody here, and nothing in this list may be
 * an accent-driven token.
 *
 * The same eight tokens, in this order, are what the chart component uses for
 * its own defaults. The mirroring is deliberate: two lists that are supposed to
 * agree and are maintained apart is how a member's line and their legend swatch
 * end up different colors.
 *
 * Two properties this preserves. Colour is assigned by member ORDER and never by
 * anybody's numbers — a palette that reacted to totals would be a ranking. And
 * the viewer holds slot 0 rather than being skipped, so their position in the
 * member array never shifts anyone else's slot, and a person keeps their colour
 * between a friend page and a circle page. The viewer is told apart by their
 * LABEL ("You"), not by hue — WCAG 1.4.1 asks for exactly that, and it is the
 * one channel available given the chart's frozen props.
 */
export const COMPARISON_PALETTE = [
	'var(--kind-work)',
	'var(--kind-break)',
	'var(--kind-movement)',
	'var(--leisure)',
	'var(--mind)',
	'var(--kind-connection)',
	'var(--kind-rest)',
	'var(--kind-personal)'
] as const;

export function seriesColors(memberIds: string[], currentUserId: string): Record<string, string> {
	const out: Record<string, string> = {};
	let i = 0;
	for (const id of memberIds) {
		// Slot 0 is reserved for the viewer whether or not they are in this list,
		// so everybody else's slot is a function of the other members alone.
		if (id === currentUserId) out[id] = COMPARISON_PALETTE[0];
		else out[id] = COMPARISON_PALETTE[1 + (i++ % (COMPARISON_PALETTE.length - 1))];
	}
	return out;
}
