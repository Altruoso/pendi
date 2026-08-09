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
import {
	isComparisonParticipant,
	isComparisonWatcher,
	type ComparisonMember,
	type ComparisonMemberKind,
	type PublicUser,
	type TrackerComparison
} from '@pendi/types';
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
 * What the viewer was invited AS — the thing an accept form has to know BEFORE
 * it renders, because the two kinds accept differently: a participant names one
 * of their own trackers, a watcher names nothing.
 *
 * It reads the viewer's own member row, which a PENDING row already carries:
 * the invitation records what was offered before it is answered. Somebody with
 * no row at all was never offered anything, and reads as `participant` — the
 * same answer an absent `kind` gives, and the same one every comparison meant
 * before watchers existed.
 *
 * Sending a `trackerId` anyway is the UPGRADE and is always the invitee's to
 * make; what this must never do is put a tracker picker in front of somebody
 * whose invitation the server will refuse it for.
 */
export function invitedAs(c: TrackerComparison, userId: string): ComparisonMemberKind {
	return isComparisonWatcher(viewerRow(c, userId)?.kind) ? 'watcher' : 'participant';
}

/**
 * The viewer is IN this comparison and reading it without contributing — the
 * one state from which binding a tracker is an upgrade rather than a swap.
 *
 * Not the same question as "has the viewer bound anything": an accepted
 * PARTICIPANT who has not picked a tracker yet also has none, and the two want
 * opposite surfaces (one is mid-join and owes the comparison a series, the
 * other owes it nothing and never did). See {@link needsATracker}.
 */
export function isWatchingOnly(c: TrackerComparison, userId: string): boolean {
	const me = viewerRow(c, userId);
	return !!me && me.status === 'accepted' && isComparisonWatcher(me.kind);
}

/**
 * The viewer accepted as a participant and still has to say which of their
 * trackers counts — the "finish joining" state.
 *
 * **The `kind` check is the whole point, and `!hasBound` alone is the bug it
 * exists to prevent.** A watcher's `hasBound` is false forever and means
 * nothing (see ComparisonMember.hasBound): reading it bare shows a person who
 * agreed to watch a "pick a tracker" prompt they never asked for, on every
 * surface, permanently.
 */
export function needsATracker(c: TrackerComparison, userId: string): boolean {
	const me = viewerRow(c, userId);
	return !!me && me.status === 'accepted' && isComparisonParticipant(me.kind) && !me.hasBound;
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

/** Members who are in — watchers included, because a watcher who accepted is
 *  in. Never sorted: the server's order is the only order, because any sort we
 *  chose here would be a ranking. */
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

/**
 * How far past the shared goal a bar is allowed to draw before it stops
 * growing: the goal sits at 1/1.25 = 80% of the track, leaving a fifth of it
 * for the stretch beyond.
 *
 * A FIXED headroom, deliberately, and not the group's largest value. Scaling
 * the row to whoever logged most makes the fullest bar mean "top today", which
 * is the leaderboard this feature refuses to be — and it redraws everybody
 * else's morning every time one person logs. Fixed, the bar answers one
 * question only: how far along am I against the number we agreed on.
 */
const GOAL_HEADROOM = 1.25;

/** One meter row's geometry, all four numbers as percentages of the track. */
export interface GoalBar {
	/** The solid fill, up to the goal. */
	fillPct: number;
	/** The stretch past the goal, drawn hollow — never red, never a verdict. */
	overPct: number;
	/** Where the goal tick sits. Constant, so every row's goal lines up. */
	targetPct: number;
	/** The value ran past the drawable track and is cut off at the end, so the
	 *  reading beside the bar is the only place the real number appears. */
	clamped: boolean;
}

/**
 * A member's day against the shared daily goal, as bar geometry.
 *
 * Modelled on `needs-bars`: in-band fills solid, the stretch past it renders
 * hollow. Past the goal is an observation, not a medal and not an alarm — and
 * the clamp is the chart's own rule brought down to one row, so one enormous
 * morning cannot rescale everybody else's into the floor.
 *
 * Returns `null` when there is nothing to draw a bar AGAINST — no goal, or a
 * goal of zero. Zero is a real thing to have agreed on (`target: 0` is a goal
 * of zero, distinct from having none), but every possible day is past it and a
 * bar drawn toward it would say only that; the plain count says more. Callers
 * fall back to the count, which is what a comparison with no goal shows anyway.
 */
export function goalBar(value: number, target: number | undefined): GoalBar | null {
	if (target === undefined || !Number.isFinite(target) || target <= 0) return null;
	const scale = target * GOAL_HEADROOM;
	const pct = (v: number) => Math.max(0, Math.min(100, (v / scale) * 100));
	const v = Number.isFinite(value) ? Math.max(0, value) : 0;
	const targetPct = pct(target);
	return {
		fillPct: pct(Math.min(v, target)),
		overPct: v > target ? pct(v) - targetPct : 0,
		targetPct,
		clamped: v > scale
	};
}

/**
 * Everyone whose days are in this comparison's numbers right now — accepted
 * participants, watchers and pending invitees excluded.
 *
 * Paired with {@link newlyComparing}: that one says who just STARTED
 * contributing, this one says who is contributing at all, and the difference is
 * what lets a caller remember the answer across reads. See the store's
 * `#announced`, which unions this on every absorb so a response that arrives
 * out of order cannot re-arm an announcement already made.
 */
export function contributingIds(c: TrackerComparison): string[] {
	return c.members
		.filter((m) => m.status === 'accepted' && isComparisonParticipant(m.kind))
		.map((m) => m.user.id);
}

/**
 * Who went from watching to contributing between two reads of the same
 * comparison — the people whose line the viewer's chart is about to gain.
 *
 * **This exists so that never happens silently.** A watcher upgrades by binding
 * a tracker, which is theirs to do and needs nobody's fresh yes: someone
 * offering more of themselves inside an audience you already chose is not a
 * harm. But a chart that quietly grows a line and refits its band is a change
 * to what the viewer is looking at, and it should read as a moment somebody had
 * rather than as a picture that reshaped itself.
 *
 * Narrow on purpose: an ACCEPTED watcher becoming an ACCEPTED participant, and
 * never the viewer themselves — they just did it and already know. A pending
 * invitee accepting is a different event with its own arrival, and a member
 * this read simply did not carry is not news about anybody.
 */
export function newlyComparing(
	prev: TrackerComparison | null | undefined,
	next: TrackerComparison,
	currentUserId: string
): PublicUser[] {
	if (!prev) return [];
	const before = new Map(prev.members.map((m) => [m.user.id, m]));
	return next.members
		.filter((m) => {
			if (m.user.id === currentUserId) return false;
			if (m.status !== 'accepted' || !isComparisonParticipant(m.kind)) return false;
			const was = before.get(m.user.id);
			return !!was && was.status === 'accepted' && isComparisonWatcher(was.kind);
		})
		.map((m) => m.user);
}
