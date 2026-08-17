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
	GOAL_HEADROOM_SCALE,
	isComparisonParticipant,
	isComparisonWatcher,
	median,
	sameUnit,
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
 * What this feature says when the thing an act was aimed at is GONE — ended by
 * its steward, or left behind by the viewer on another device.
 *
 * It exists because the API's own 404 detail is `"No such comparison"`, and
 * `errorMessage` quite correctly passes that through: it opens with a letter, is
 * not a status phrase, and names no route, so nothing about its SHAPE says it
 * was never written for a reader. But it is the types' vocabulary and it is a
 * fragment. So every surface that acts on one of these branches on
 * {@link isGone} first and says this instead — the sentence form of the same
 * statement the page's empty state makes as a heading when it settles to `null`.
 *
 * `media-comparison-view.ts` carries the same constant in its own words, for the
 * same reason.
 */
export const NOT_HERE_ANYMORE = 'Not here anymore.';

/**
 * Whether stepping out is a thing this viewer may actually do — the one place
 * on the client where `c.owner` is the RIGHT field to read.
 *
 * The server refuses the exit to the CREATOR alone
 * (`tracker-comparisons.service.ts`: "You started this one — delete it rather
 * than leaving it behind."), gating on the persisted member row's `role`, which
 * is written `owner` only at create and never reassigned. `c.owner` is exactly
 * that person, so this is the same question the server will be asked.
 *
 * **Do not reach for {@link isOwnedBy} here, and the trap is a live one.** That
 * predicate reads the PROJECTED role, which the server sets for whoever is
 * currently steward — an heir, once a creator goes quiet. Gating the exit on it
 * would hide the door from precisely the person the server does let leave, and
 * corner them into "delete it or stay forever": a worse trap than the one
 * stewardship exists to undo. The two questions are different facts about
 * different people and only look alike.
 *
 * `media-comparison-view.ts` mirrors this deliberately — one rule, and the two
 * features may not drift on it.
 */
export function canStepOut(c: TrackerComparison, userId: string): boolean {
	return c.owner !== userId;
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
 *
 * **Generic over the row, and shared with the media comparison store rather
 * than copied into it.** Nothing here reads anything but `id`: the three ways a
 * late list answer can overrule a deliberate local act are a property of
 * list-reading, not of trackers, and "watching together" reaches every one of
 * them through the same doors (decline, leave, create). A second copy of this
 * would be a second place for a rule this subtle to be fixed in only one of.
 */
export function reconcileList<T extends { id: string }>(
	rows: T[],
	held: ReadonlyMap<string, T | null>,
	moved: (id: string) => boolean
): { list: T[]; prime: T[]; forget: string[] } {
	const serverIds = new Set(rows.map((c) => c.id));
	const list: T[] = [];
	const prime: T[] = [];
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
 * What ONE row is drawn against — see {@link todayReference}, which is the only
 * thing that builds one.
 *
 * Per member, not per comparison. Two rows of the same comparison can honestly
 * be drawn against different numbers in different units, because a completion
 * criterion has to be true in the unit its owner counts in: "8 of 12 cups" and
 * "3 of 8 litres" are both real days and neither is the other.
 *
 * What stays identical down the column is the GEOMETRY — the headroom is fixed,
 * so the reference lands at the same place on every track (see
 * {@link todayBar}). Personal denominators, one shape: the column still answers
 * "how far through your own day are you" and still refuses to answer "who is
 * ahead".
 */
export interface TodayReference {
	/** The number this row is scaled to. Always finite and above zero. */
	value: number;
	/**
	 * Where it came from, because the two are drawn differently: a `goal` is a
	 * criterion its owner set (or the group's shared default resolved onto them)
	 * and gets a tick on the track, while `typical` is an ordinary day, which
	 * nobody agreed to and so marks nothing — it only decides where solid becomes
	 * hollow.
	 */
	kind: 'goal' | 'typical';
	/**
	 * The unit this row speaks — the member's own, falling back to the
	 * comparison's shared label. Absent when neither names one, and the numbers
	 * are then simply numbers.
	 *
	 * It rides on the reference rather than being looked up beside it because
	 * unit and goal are a PAIR (see `memberCriterion` in `@pendi/types`): 12 is
	 * not a goal, 12 cups is. Carrying them together is what makes it
	 * unrepresentable for a row to print one person's twelve against another
	 * person's litres.
	 */
	unit?: string;
}

/**
 * The fields a row's criterion is resolved from — a slice of one member's
 * series, so a caller can hand this the response it already has.
 *
 * `unit` and `goal` are the SERVER's answer (`memberCriterion` in
 * `@pendi/types`), already resolved against that member's own bound tracker and
 * the comparison's shared default. Nothing here re-derives that precedence:
 * one rule, computed once, so no two clients can disagree about whose twelve a
 * row is counting against.
 */
export type TodayCriterionRow = Pick<
	ComparisonMemberSeries,
	'userId' | 'typical' | 'unit' | 'goal'
>;

/**
 * A unit label that actually names something — the member's own, falling back
 * to the comparison's shared one, and nothing at all when neither names one.
 *
 * **Whitespace names nothing**, which mirrors `sameUnit` in `@pendi/types`
 * exactly: a blank label there is ABSENT and therefore compatible with
 * everything, so treating it as a label here would let a row print a space
 * where its unit goes while the compatibility test had already decided it had
 * none. A plain `??` gets this wrong — an empty-string unit is not nullish, so
 * it would shadow the shared label with nothing.
 *
 * **The shared fallback is back-compat, not a guess.** A payload the server
 * resolved per member already carries the shared unit wherever the member's own
 * tracker named none, so this branch cannot fire on one: absent there means
 * genuinely nobody named a unit. It fires only for a response written BEFORE
 * criteria were resolved per member, where falling back reproduces exactly what
 * every row of this surface used to print. `ComparisonMemberSeries.unit` warns
 * a reader off guessing "the shared one" on the server's behalf, and this does
 * not — it is the pre-criterion reading of an old payload, kept so a cached
 * response does not silently lose its labels.
 */
export function memberUnit(
	row: Pick<ComparisonMemberSeries, 'unit'> | undefined,
	sharedUnit: string | undefined
): string | undefined {
	const named = (u: string | undefined) => (u !== undefined && u.trim().length > 0 ? u : undefined);
	return named(row?.unit) ?? named(sharedUnit);
}

/**
 * The number ONE row is scaled to today, and the unit it says that number in.
 *
 * **The member's own resolved goal wins whenever they have one.** It is the
 * criterion their day is actually a fraction of — their own tracker's target,
 * or the group's shared default where that honestly applies — and the server
 * settled which (`memberCriterion` in `@pendi/types`). Nothing here re-derives
 * that precedence: a client that recomputed it from `comparison.target` would
 * be a second opinion about whose twelve a row counts against, and the row
 * reads "8 of 12 cups" beside somebody else's "3 of 8 litres" precisely because
 * there is only one.
 *
 * **With no goal the reference is an ordinary day among that member's
 * UNIT-MATES** — the median of the `typical` values of the rows whose unit is
 * compatible with this one (`sameUnit`), this member included, one vote per
 * person.
 *
 * The electorate is per-unit because the units now genuinely differ. An
 * all-members median over a comparison where three people count cups and one
 * counts litres is a number in no unit at all, and it was silently cross-unit
 * before criteria were resolved per person — it simply did not show, because
 * one shared label was printed over everybody. Scoping it keeps the fallback
 * meaning what it says: an ordinary day, stated in the unit this row speaks.
 *
 * **Compatibility is not transitivity, and that is deliberate.** A member who
 * names no unit is compatible with everybody (`sameUnit` treats absent as
 * compatible), so the cups row and the litres row can each count them and
 * neither counts the other. Each row asks its own question and gets its own
 * honest answer; there is no partition to be consistent with, and inventing one
 * would mean deciding on somebody's behalf which camp their blank label joined.
 *
 * **A member who is the only speaker of their unit gets their own typical**,
 * which falls out of the electorate rather than being a special case: they are
 * in it, and they are the only positive vote in it. The same sentence covers
 * the one-participant comparison it always did.
 *
 * **A member whose bound tracker was DELETED arrives with empty counts, a
 * `typical` of 0, and no criterion of their own — the shared default, where one
 * is set — and that is an ordinary quiet row.** `memberCriterion`'s rule 4 is
 * the whole of it: having nothing of their own, they fall through with vacuous
 * compatibility and get whatever the comparison's own `unit` and `target`
 * resolve to, which is exactly what every member got before criteria were
 * resolved per person. So "deleted" does NOT imply "no goal", and nothing may
 * detect one by the other: in a comparison that sets a shared target, such a
 * member arrives WITH a goal, and code written to the opposite reading is wrong
 * against the type one import away.
 *
 * Both branches land in the same place here, and neither needs one. With no
 * goal, the ordinary-day path takes over and a `typical` of 0 is filtered out of
 * every electorate including their own. With the shared default, the goal is
 * returned as any other goal is. Either way there is no value today, so the
 * caller never asks for a bar at all — nothing divides by an absent goal and
 * nothing prints "of undefined", and the row reads "Nothing yet", the same words
 * it would show at 7am, because the person is still a member in good standing
 * and their row must not read as an error or as a setup they failed to finish.
 *
 * The chart's mode gate is a separate question with a separate answer: it leaves
 * such a member out of its "does everybody have a goal" vote, so the band can be
 * in fraction mode while this row's `goal` is absent. That is the server's
 * answer and not a gap to paper over.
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
 * Returns undefined when there is nothing to draw against: no goal of this
 * member's own, and nobody counting in their unit with any history. That case is
 * narrower than it sounds, because the window ENDS today — anyone with a value
 * today has a positive day inside it and so a positive `typical`, and they are
 * always in their own electorate. "No reference" and "this member logged today"
 * cannot both be true, so a row with no reference is one that already reads
 * "Nothing yet" and was never going to draw a bar.
 *
 * A goal of zero is a real thing to have set (`target: 0`, distinct from having
 * none — a reduction or abstinence goal is exactly that, and both forms will
 * send it) but every possible day is already past it, so it can scale nothing.
 * The server resolves it to NO goal for that member, and the ordinary day is
 * used instead; the `> 0` test here is the same stance kept locally, so a
 * payload that carried a zero through anyway cannot strand a day that had
 * something to show.
 *
 * **Which makes the returned reference — `kind`, `value` and `unit` — the thing
 * a row says its words from, never `comparison.target` or `comparison.unit`.**
 * Branch the reading beside the bar on the shared target and a zero-goal row
 * prints "3 of 0 cigarettes" above a bar measured against something else and a
 * screen-reader label describing a third thing again; label it with the shared
 * unit and somebody's 3 litres is announced as 3 cups. One reference in, three
 * channels agreeing out.
 */
export function todayReference(
	row: TodayCriterionRow | undefined,
	series: readonly TodayCriterionRow[] | undefined,
	sharedUnit?: string
): TodayReference | undefined {
	if (!row) return undefined;
	const unit = memberUnit(row, sharedUnit);

	const goal = row.goal;
	if (goal !== undefined && Number.isFinite(goal) && goal > 0) {
		return { value: goal, kind: 'goal', unit };
	}

	// This member's unit-mates, this member first and exactly once — a row is
	// normally found INSIDE `series`, and dropping the duplicate is what keeps
	// "one vote per person" true rather than merely usual. Nobody is admitted
	// twice and nobody is left out of their own electorate.
	const electorate = [row, ...(series ?? []).filter((s) => s.userId !== row.userId)];
	const typicals = electorate
		.filter((s) => sameUnit(memberUnit(s, sharedUnit), unit))
		.map((s) => s.typical)
		.filter((t) => Number.isFinite(t) && t > 0);
	if (typicals.length === 0) return undefined;
	return { value: median(typicals), kind: 'typical', unit };
}

/** One meter row's geometry — three percentages of the track, plus what the
 *  track was drawn against. */
export interface TodayBar {
	/** The solid fill, up to the reference. */
	fillPct: number;
	/** The stretch past the reference, drawn hollow — never red, never a
	 *  verdict. */
	overPct: number;
	/**
	 * Where the reference sits.
	 *
	 * The same on every row, so they line up — and it stays that way now that
	 * every row has a reference of its OWN, because the headroom is a fixed
	 * multiple: `v / (v · 1.25)` is 80% whatever `v` is. Personal denominators,
	 * one geometry, which is exactly the property that lets the column be read
	 * down without inviting anybody to read across it.
	 */
	referencePct: number;
	/** The value ran past the drawable track and is cut off at the end, so the
	 *  reading beside the bar is the only place the real number appears. */
	clamped: boolean;
	/** Carried through from the reference so the row can draw a goal's tick and
	 *  say what it is measuring against. */
	kind: TodayReference['kind'];
}

/**
 * A member's day against their own reference, as bar geometry.
 *
 * Modelled on `needs-bars`: in-band fills solid, the stretch past it renders
 * hollow. Past the reference is an observation, not a medal and not an alarm —
 * and the clamp is the chart's own rule brought down to one row, so one enormous
 * morning cannot rescale everybody else's into the floor.
 *
 * **The headroom is `GOAL_HEADROOM_SCALE`, the chart's own constant, imported
 * rather than restated.** The reference sits at 1/1.25 = 80% of the track,
 * leaving a fifth of it for the stretch beyond — and the chart's goal line sits
 * at exactly the same fraction in its floor case. A meter row and a chart line
 * that disagreed about where "my whole day" sits would be two answers to one
 * question on the same screen, and two literals is how that starts.
 *
 * It is a FIXED headroom, deliberately, and not the group's largest value.
 * Scaling the row to whoever logged most makes the fullest bar mean "top today",
 * which is the leaderboard this feature refuses to be — and it redraws everybody
 * else's morning every time one person logs. Fixed, the bar answers one question
 * only: how far along is this day against its own reference.
 *
 * Returns `null` only when there is no reference to draw against. A member who
 * logged nothing has no bar either, but that is not this function's call to
 * make: absence is a gap rather than a zero, so the caller never asks for a bar
 * at all (see comparison-today.svelte, where it stays the words "Nothing yet").
 */
export function todayBar(value: number, reference: TodayReference | undefined): TodayBar | null {
	if (!reference || !Number.isFinite(reference.value) || reference.value <= 0) return null;
	const scale = reference.value * GOAL_HEADROOM_SCALE;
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
 * The viewer's own trackers that are bound to at least one comparison, counted
 * by how many — the answer to "does editing this tracker change what somebody
 * else sees".
 *
 * **It exists because binding widened what a tracker shares, and the private
 * tracker form did not hear about it.** A bound tracker sends its daily numbers,
 * its UNIT and its TARGET to everyone in the comparison, resolved into that
 * member's completion criterion, so a row there reads "8 of 12 cups". Those two
 * fields are editable from Life › You › Trackers, a surface with no comparison
 * anywhere in it — which means somebody can change what a group sees while
 * looking at a form that says nothing about a group (see `Tracker.target` in
 * `@pendi/types`, which says so in as many words).
 *
 * Read off the viewer's OWN member rows, because `trackerId` is projected onto
 * those and no others (see {@link ComparisonMember}) — it is not a lookup that
 * could accidentally report somebody else's binding, because the wire never
 * carries one. A comparison the viewer is only watching, or has not answered,
 * contributes nothing: they bound nothing in it.
 */
export function boundTrackerCounts(
	list: readonly TrackerComparison[] | undefined,
	userId: string
): Map<string, number> {
	const out = new Map<string, number>();
	for (const c of list ?? []) {
		const id = viewerRow(c, userId)?.trackerId;
		if (!id) continue;
		out.set(id, (out.get(id) ?? 0) + 1);
	}
	return out;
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
