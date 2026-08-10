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
	median,
	type ComparisonMember,
	type ComparisonMemberKind,
	type ComparisonMemberSeries,
	type PublicUser,
	type TrackerComparison
} from '@pendi/types';
import { COMPARISON_PALETTE } from '@pendi/ui/comparison-palette';
import { parseDate } from '@internationalized/date';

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
 * How many days of history the Today rows read, and therefore the window this
 * surface asks the server for.
 *
 * FIXED, and deliberately not whatever window the chart beside it is showing.
 * The full view lets the reader swap between 7, 30 and 90 days; if Today
 * borrowed that, every bar on the page would rescale the moment somebody looked
 * further back, which says nothing about anybody's day. A fortnight is long
 * enough for a median to mean something and recent enough to still be this
 * month's rhythm — and it is the compact card's own chart window, so the card's
 * two views share ONE cached response instead of asking twice (the store keys
 * `series` by `id|from|to`).
 */
export const TODAY_WINDOW_DAYS = 14;

/**
 * The first day of that window, given the day it ends on — which is always
 * today, so the window carries today's own value as well as the history behind
 * it, and one request answers both questions.
 *
 * `@internationalized/date` rather than `Date` arithmetic, per DESIGN.md.
 */
export function todayWindowStart(to: string): string {
	return parseDate(to)
		.subtract({ days: TODAY_WINDOW_DAYS - 1 })
		.toString();
}

/**
 * How far past the reference a bar is allowed to draw before it stops growing:
 * the reference sits at 1/1.25 = 80% of the track, leaving a fifth of it for
 * the stretch beyond.
 *
 * A FIXED headroom, deliberately, and not the group's largest value. Scaling
 * the row to whoever logged most makes the fullest bar mean "top today", which
 * is the leaderboard this feature refuses to be — and it redraws everybody
 * else's morning every time one person logs. Fixed, the bar answers one
 * question only: how far along is this day against the reference.
 */
const BAR_HEADROOM = 1.25;

/** What every row of one comparison is drawn against — see
 *  {@link todayReference}, which is the only thing that builds one. */
export interface TodayReference {
	/** The number the rows are scaled to. Always finite and above zero. */
	value: number;
	/**
	 * Where it came from, because the two are drawn differently: a `goal` is a
	 * line the group agreed to and gets a tick on the track, while `typical` is
	 * the group's own ordinary day, which nobody agreed to and so marks nothing —
	 * it only decides where solid becomes hollow.
	 */
	kind: 'goal' | 'typical';
}

/**
 * The one number every row of a comparison is scaled to today.
 *
 * **A shared goal wins whenever there is one.** It is the thing the group
 * actually agreed to look at, so a bar against it answers "how far along am I"
 * with nobody else's morning in the answer.
 *
 * **With no goal the reference is the group's own ordinary day** — the median of
 * the members' `typical` values, each of which is itself the median of that
 * person's positive days in the window.
 *
 * That is the same robust PHILOSOPHY `robustBand` draws the chart with — a
 * median, never a mean and never a maximum — over a deliberately DIFFERENT
 * sample, and the two must not be conflated. The chart bands the
 * per-(person, day) cloud, which weights people by how often they log; this
 * counts each person once. `ComparisonBand`'s own doc says so: banding the
 * typicals instead draws a materially different picture. Somebody logging twenty
 * every day among people logging six sporadically pulls the cloud's centre up
 * toward twenty and leaves this reference at six.
 *
 * So `band.center` is NOT a shortcut to reach for here, even though it arrives
 * in the same response. One vote per person is the right sample for a surface
 * that draws one ROW per person — otherwise the most prolific logger quietly
 * sets the scale everybody else's morning is read against, which is the ranking
 * this whole surface exists to avoid.
 *
 * Three properties this reference has that the obvious alternative does not:
 *
 *  - **It is not a ranking.** The group's largest value is the one reference
 *    this must never use: it makes the day's highest logger full BY
 *    CONSTRUCTION, every day, which is a leaderboard however it is drawn. A
 *    median makes fullness a statement about distance from the middle instead —
 *    everybody logging the same amount reads the same, and nobody is full for
 *    being first.
 *  - **It barely moves.** One person logging twenty among people logging six
 *    leaves the median at six, so their day cannot squash everybody else's into
 *    the floor. That is the whole reason `robust-stats.ts` exists.
 *  - **Absence is not a low score.** A member's `typical` is 0 when they logged
 *    nothing in the window, and that 0 means "nothing to say" rather than "an
 *    ordinary day of zero" (see `ComparisonMemberSeries.typical`). Counting
 *    those would drag the reference toward the floor and quietly stretch
 *    everybody's bar, so they are left out — the same filter `robust-stats.ts`
 *    asks of every caller.
 *
 * Returns undefined when there is nothing to draw against: no goal, and nobody
 * with any history. That case is narrower than it sounds, because the window
 * ENDS today — anyone with a value today has a positive day inside it and so a
 * positive `typical`. "No reference" and "somebody logged today" cannot both be
 * true, so a comparison with no reference is one where every row already reads
 * "Nothing yet" and no bar was ever going to be drawn.
 *
 * A goal of zero is a real thing to have agreed on (`target: 0`, distinct from
 * having none — a reduction or abstinence group agrees on exactly that, and both
 * forms will send it) but every possible day is already past it, so it can scale
 * nothing and the group's ordinary day is used instead. A day still gets the bar
 * it earned rather than being stranded by a goal nobody can fall short of.
 *
 * **Which makes the returned `kind`, not the `target` that went in, the thing a
 * row says its words from.** Branch the reading beside the bar on the target and
 * a zero-goal row prints "3 of 0 cigarettes" above a bar measured against
 * something else and a screen-reader label describing a third thing again. One
 * reference in, three channels agreeing out.
 */
export function todayReference(
	target: number | undefined,
	series: readonly Pick<ComparisonMemberSeries, 'typical'>[] | undefined
): TodayReference | undefined {
	if (target !== undefined && Number.isFinite(target) && target > 0) {
		return { value: target, kind: 'goal' };
	}
	const typicals = (series ?? []).map((s) => s.typical).filter((t) => Number.isFinite(t) && t > 0);
	if (typicals.length === 0) return undefined;
	return { value: median(typicals), kind: 'typical' };
}

/** One meter row's geometry — three percentages of the track, plus what the
 *  track was drawn against. */
export interface TodayBar {
	/** The solid fill, up to the reference. */
	fillPct: number;
	/** The stretch past the reference, drawn hollow — never red, never a
	 *  verdict. */
	overPct: number;
	/** Where the reference sits. The same on every row, so they line up. */
	referencePct: number;
	/** The value ran past the drawable track and is cut off at the end, so the
	 *  reading beside the bar is the only place the real number appears. */
	clamped: boolean;
	/** Carried through from the reference so the row can draw a goal's tick and
	 *  say what it is measuring against. */
	kind: TodayReference['kind'];
}

/**
 * A member's day against that reference, as bar geometry.
 *
 * Modelled on `needs-bars`: in-band fills solid, the stretch past it renders
 * hollow. Past the reference is an observation, not a medal and not an alarm —
 * and the clamp is the chart's own rule brought down to one row, so one enormous
 * morning cannot rescale everybody else's into the floor.
 *
 * Returns `null` only when there is no reference to draw against. A member who
 * logged nothing has no bar either, but that is not this function's call to
 * make: absence is a gap rather than a zero, so the caller never asks for a bar
 * at all (see comparison-today.svelte, where it stays the words "Nothing yet").
 */
export function todayBar(value: number, reference: TodayReference | undefined): TodayBar | null {
	if (!reference || !Number.isFinite(reference.value) || reference.value <= 0) return null;
	const scale = reference.value * BAR_HEADROOM;
	const pct = (v: number) => Math.max(0, Math.min(100, (v / scale) * 100));
	const v = Number.isFinite(value) ? Math.max(0, value) : 0;
	const referencePct = pct(reference.value);
	return {
		fillPct: pct(Math.min(v, reference.value)),
		overPct: v > reference.value ? pct(v) - referencePct : 0,
		referencePct,
		clamped: v > scale,
		kind: reference.kind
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
