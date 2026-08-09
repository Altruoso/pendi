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
import { COMPARISON_PALETTE } from '@pendi/ui/comparison-palette';

/**
 * The line colours, re-exported from the ONE module that declares them.
 *
 * It lives in `@pendi/ui` rather than here because the chart component needs
 * the same eight tokens in the same order for its positional fallback, and two
 * copies is precisely the failure this feature already nearly shipped: each
 * package pinned its own array in its own test, so a future edit would fail one
 * suite and "update the test to match" would look like a local fix while the
 * same person quietly changed colour between a card and the full view. See
 * `@pendi/ui/comparison-palette` for why every entry has to be
 * accent-independent.
 */
export { COMPARISON_PALETTE };

/** The viewer's OWN member row, which is the only one carrying a `trackerId`. */
export function viewerRow(c: TrackerComparison, userId: string): ComparisonMember | undefined {
	return c.members.find((m) => m.user.id === userId);
}

/** The viewer has been offered this comparison and has not answered yet. */
export function isPendingFor(c: TrackerComparison, userId: string): boolean {
	return viewerRow(c, userId)?.status === 'pending';
}

/**
 * Whether this viewer may act on the comparison — rename it, move or clear its
 * goal, invite, delete.
 *
 * **This is NOT `c.owner === userId`, and the difference is the whole point.**
 * The two fields carry different facts:
 *
 *  - `c.owner` is the CREATOR. Historical, and permanent. It does not say who
 *    may act, and once the creator stops being a live member it names somebody
 *    with no power over the row at all.
 *  - `members[].role === 'owner'` is STEWARDSHIP, and the server projects it
 *    **only onto the requesting user's own row**, and only when that user is the
 *    current steward. It is never present on anybody else's row, so searching
 *    the member list for "the one whose role is owner" finds either you or
 *    nobody.
 *
 * That confinement is a privacy decision, not an accident. If the flag rode on
 * whichever member is steward, a viewer who is accepted and live and can see no
 * steward anywhere would learn one exists and is being hidden from them — and
 * only a block hides a live accepted member. Keeping it on the viewer's own row
 * makes its absence say the same thing to everyone: you are not the steward.
 *
 * So read the viewer's own row. Reading `c.owner` here silently strips Edit,
 * Invite and Delete from the person the server would happily let use them, the
 * moment a creator walks away — the orphaned-comparison problem, on the client
 * side of the wire.
 *
 * And never render either field as ATTRIBUTION — not "started by", not "invited
 * you". `c.owner` may be someone long gone, and the role flag is only ever about
 * the viewer. Use {@link withWhomLabel}, which reads membership.
 */
export function isOwnedBy(c: TrackerComparison, userId: string): boolean {
	return viewerRow(c, userId)?.role === 'owner';
}

/**
 * Who the viewer would be watching this with, named from the ACCEPTED members
 * rather than from `owner` — see the attribution warning above. Returns '' when
 * nobody else is in yet, which is a real state — a pending offer whose inviter
 * has since stepped out — and not a gap to paper over with "Someone".
 */
export function withWhomLabel(c: TrackerComparison, currentUserId: string): string {
	const first = (n: string) => n.trim().split(/\s+/)[0] || n;
	const others = c.members
		.filter((m) => m.status === 'accepted' && m.user.id !== currentUserId)
		.map((m) => first(m.user.name));
	if (others.length === 0) return '';
	if (others.length === 1) return others[0];
	if (others.length === 2) return `${others[0]} and ${others[1]}`;
	return `${others[0]}, ${others[1]} and ${others.length - 2} other${
		others.length - 2 === 1 ? '' : 's'
	}`;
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
 * Fold a freshly-read list from the server into what the client already holds,
 * given which ids the user changed WHILE the read was in flight (`moved`).
 *
 * This exists because a whole-list read is the one write path a per-row guard
 * does not naturally cover, and it produced a durable ghost: any `#sync` failure
 * (ordinary churn — being removed from a comparison makes its entity read 403)
 * kicks off a list read; the response already contains pending offer B; the user
 * taps "Not now" on B; the list lands and puts B back. Declining again fails
 * server-side, and a declined non-member receives no further events, so the
 * offer sits in the inbox for the rest of the session.
 *
 * The rule is that a late answer may not overrule a deliberate local act, and it
 * cuts three ways — hence three outputs rather than one filtered list:
 *
 *  - **Untouched rows** are taken as sent. The server is authoritative.
 *  - **A row the user moved** keeps whatever is held locally: dropped stays
 *    dropped (declined, left), and a row just written stays as written, because
 *    an answer that predates the write is stale about it by definition.
 *  - **Forgetting** is only ever the server's news — a row it no longer lists —
 *    and only about rows this answer is still current for. Without that second
 *    condition a comparison created a moment ago, which the read predates, would
 *    be deleted by it.
 *
 * A locally-fresh row the server did not mention is appended rather than lost,
 * which is what keeps a just-created comparison on screen.
 */
export function reconcileList(
	rows: TrackerComparison[],
	held: ReadonlyMap<string, TrackerComparison | null>,
	moved: (id: string) => boolean
): { list: TrackerComparison[]; prime: TrackerComparison[]; forget: string[] } {
	const serverIds = new Set(rows.map((c) => c.id));
	const list: TrackerComparison[] = [];
	const prime: TrackerComparison[] = [];
	for (const row of rows) {
		if (!moved(row.id)) {
			prime.push(row);
			list.push(row);
			continue;
		}
		const local = held.get(row.id);
		if (local) list.push(local);
	}
	const forget: string[] = [];
	for (const [id, local] of held) {
		if (local === null || serverIds.has(id)) continue;
		if (moved(id)) {
			// Created (or freshly written) after this read went out — keep it.
			list.push(local);
			continue;
		}
		forget.push(id);
	}
	return { list, prime, forget };
}

/**
 * The line colours for one comparison, in the members' own order.
 *
 * **This is the viewer-aware assignment, and it is not the chart's.** The chart
 * has a positional fallback (`paletteColor`) for a series that arrives without a
 * colour; it knows nothing about who is reading, so it cannot reserve a slot for
 * them. That is why every surface calls this and passes explicit colours — the
 * component default is a floor, never a second opinion, and the two agree only
 * when the viewer happens to be first in the member list.
 *
 * An earlier cut gave the viewer `var(--primary)` so they could find themselves,
 * which quietly broke DESIGN.md's promise that any accent works on any theme:
 * the accents and the kind tokens were drawn from the same wheel, so four of the
 * seven collide with a slot. Sky is `oklch(0.62 0.11 235)` and so is
 * `--kind-work` — character-identical on Dawn and Light, at TWO members, i.e.
 * every 1:1 friend comparison. Clementine, the default, is indistinguishable
 * from `--kind-break` on Dusk/Dark/Umber. No test can see it, because this
 * function emits token names and the clash only exists after CSS resolves them.
 * So `--primary` is not offered to anybody here, and the shared palette this
 * draws from admits no accent-driven token at all.
 *
 * Two properties this preserves. Colour is assigned by member ORDER and never by
 * anybody's numbers — a palette that reacted to totals would be a ranking. And
 * the viewer holds slot 0 rather than being skipped, so their position in the
 * member array never shifts anyone else's slot, and a person keeps their colour
 * between a friend page and a circle page. The viewer is told apart by their
 * LABEL ("You"), not by hue — WCAG 1.4.1 asks for exactly that, and the chart's
 * legend prints that label on every surface, the compact card included.
 */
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
