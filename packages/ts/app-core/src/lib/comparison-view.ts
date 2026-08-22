/**
 * Pure, viewer-relative readings of a {@link TrackerComparison} — the design is
 * argued in docs/COMPARISONS.md. Kept out of `comparisons.svelte.ts` because
 * this package's vitest config bypasses the Svelte plugin, so a helper that
 * lives beside `$state` cannot be imported by a test at all.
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

export { COMPARISON_PALETTE };

export function viewerRow(c: TrackerComparison, userId: string): ComparisonMember | undefined {
	return c.members.find((m) => m.user.id === userId);
}

export function isPendingFor(c: TrackerComparison, userId: string): boolean {
	return viewerRow(c, userId)?.status === 'pending';
}

/** What the viewer was invited AS — an accept form needs it before it renders,
 *  since a participant names one of their own trackers and a watcher names
 *  nothing. */
export function invitedAs(c: TrackerComparison, userId: string): ComparisonMemberKind {
	return isComparisonWatcher(viewerRow(c, userId)?.kind) ? 'watcher' : 'participant';
}

export function isWatchingOnly(c: TrackerComparison, userId: string): boolean {
	const me = viewerRow(c, userId);
	return !!me && me.status === 'accepted' && isComparisonWatcher(me.kind);
}

/** Accepted as a participant and still owing the comparison a tracker. The
 *  `kind` check is load-bearing: a watcher's `hasBound` is false forever, so
 *  `!hasBound` alone puts a "pick a tracker" prompt in front of somebody who
 *  agreed only to watch. */
export function needsATracker(c: TrackerComparison, userId: string): boolean {
	const me = viewerRow(c, userId);
	return !!me && me.status === 'accepted' && isComparisonParticipant(me.kind) && !me.hasBound;
}

/**
 * Whether this viewer may act on the comparison — rename it, move or clear its
 * goal, invite, delete.
 *
 * **Not `c.owner === userId`.** `owner` is the historical CREATOR; `role` is
 * STEWARDSHIP, projected onto the viewer's own row alone (`ComparisonRole` in
 * `@pendi/types`). Reading `owner` here strips all four affordances from the
 * heir the server would happily let use them, the moment a creator walks away.
 * Neither field is ATTRIBUTION — for that use {@link withWhomLabel}, which reads
 * membership.
 */
export function isOwnedBy(c: TrackerComparison, userId: string): boolean {
	return viewerRow(c, userId)?.role === 'owner';
}

/**
 * What this feature says when the thing an act was aimed at is GONE.
 *
 * Every surface branches on `isGone` before reaching for `errorMessage`: the
 * API's 404 detail (`"No such comparison"`) passes every test that reader
 * applies — it opens with a letter, names no route, is not a status phrase — so
 * nothing about its SHAPE stops the types' vocabulary reaching a person.
 * `media-comparison-view.ts` carries the same constant in its own words.
 */
export const NOT_HERE_ANYMORE = 'Not here anymore.';

/**
 * Whether stepping out is a thing this viewer may actually do — the one place on
 * the client where `c.owner` is the RIGHT field to read, because the server
 * refuses the exit to the CREATOR alone.
 *
 * **Not {@link isOwnedBy}.** That reads the PROJECTED role, which moves to an
 * heir once a creator goes quiet, so gating the exit on it hides the door from
 * exactly the person the server does let leave and corners them into "delete it
 * or stay forever". `media-comparison-view.ts` mirrors this deliberately.
 */
export function canStepOut(c: TrackerComparison, userId: string): boolean {
	return c.owner !== userId;
}

/** Who the viewer would be watching this with, named from the ACCEPTED members.
 *  '' when nobody else is in yet — a real state (a pending offer whose inviter
 *  has since stepped out), not a gap to paper over with "Someone". */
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

/** Members who are in, watchers included. Never sorted: the server's order is
 *  the only order, because any sort chosen here would be a ranking. */
export function joinedMembers(c: TrackerComparison): ComparisonMember[] {
	return c.members.filter((m) => m.status === 'accepted');
}

export function notInYet(c: TrackerComparison): ComparisonMember[] {
	return c.members.filter((m) => m.status === 'pending');
}

/** Every comparison shared with one friend. Matched on MEMBERSHIP, not
 *  `audienceId`: a friend-scope comparison carries none, because its audience IS
 *  its member rows. */
export function withFriend(list: TrackerComparison[], friendUserId: string): TrackerComparison[] {
	return list.filter(
		(c) => c.scope === 'friend' && c.members.some((m) => m.user.id === friendUserId)
	);
}

export function inCircle(list: TrackerComparison[], circleId: string): TrackerComparison[] {
	return list.filter((c) => c.scope === 'circle' && c.audienceId === circleId);
}

export function pendingFor(list: TrackerComparison[], userId: string): TrackerComparison[] {
	return list.filter((c) => isPendingFor(c, userId));
}

/**
 * Fold a freshly-read list from the server into what the client already holds,
 * given which ids the user changed WHILE the read was in flight (`moved`). The
 * rule is that a late answer may not overrule a deliberate local act, and it
 * cuts three ways — hence three outputs rather than one filtered list:
 *
 *  - **`list`** — untouched rows as sent; a moved row keeps whatever is held
 *    locally (dropped stays dropped, a fresh write stays written); a
 *    locally-fresh row the server did not mention is appended rather than lost.
 *  - **`prime`** — the untouched rows alone, the ones the answer is still
 *    authoritative about and so the ones to write back into a cache.
 *  - **`forget`** — rows the server no longer lists AND this answer is still
 *    current for. Without the second condition it deletes a comparison created
 *    after the read went out.
 *
 * Generic over the row because nothing here reads anything but `id`, and shared
 * with the media comparison store rather than copied into it.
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
 * By member ORDER and never by anybody's numbers — a palette that reacted to
 * totals would be a ranking. The viewer holds slot 0 whether or not they appear
 * in this list, so their position never shifts anybody else's and a person keeps
 * their colour between a friend page and a circle page; the viewer is told apart
 * by their LABEL ("You"), not by hue (WCAG 1.4.1).
 *
 * **`--primary` is offered to nobody here.** The accents and the kind tokens are
 * drawn from one wheel, so four of the seven are character-identical to a slot
 * on some theme — Sky is `oklch(0.62 0.11 235)` and so is `--kind-work`, at TWO
 * members, i.e. every 1:1 friend comparison. No test can see it: this emits
 * token names, and the clash only exists once CSS resolves them.
 */
export function seriesColors(memberIds: string[], currentUserId: string): Record<string, string> {
	const out: Record<string, string> = {};
	let i = 0;
	for (const id of memberIds) {
		if (id === currentUserId) out[id] = COMPARISON_PALETTE[0];
		else out[id] = COMPARISON_PALETTE[1 + (i++ % (COMPARISON_PALETTE.length - 1))];
	}
	return out;
}

/**
 * How many days of history the Today rows read.
 *
 * FIXED, and deliberately not the chart's 7/30/90 selection: borrowing that
 * would rescale every bar on the page the moment somebody looked further back. A
 * fortnight is long enough for a median to mean something and recent enough to
 * still be this month's rhythm — and it is the compact card's own chart window,
 * so the card's two views share ONE cached response (the store keys `series` by
 * `id|from|to`).
 */
export const TODAY_WINDOW_DAYS = 14;

/** The first day of that window, given the day it ends on. Inclusive of both
 *  ends, and the end is always today, so one request answers both today's value
 *  and the history behind it. */
export function todayWindowStart(to: string): string {
	return parseDate(to)
		.subtract({ days: TODAY_WINDOW_DAYS - 1 })
		.toString();
}

/**
 * What ONE row is drawn against, built only by {@link todayReference}.
 *
 * Per member, not per comparison: a completion criterion has to be true in the
 * unit its owner counts in, so "8 of 12 cups" and "3 of 8 litres" are both real
 * days down one column. What stays identical is the GEOMETRY — the headroom is
 * fixed, so the reference lands in the same place on every track (see
 * {@link todayBar}).
 */
export interface TodayReference {
	/** The number this row is scaled to. Always finite and above zero. */
	value: number;
	/** A `goal` is a criterion its owner set and gets a tick on the track;
	 *  `typical` is an ordinary day, which nobody agreed to and so marks nothing
	 *  — it only decides where solid becomes hollow. */
	kind: 'goal' | 'typical';
	/** The unit this row speaks. Absent when nobody named one, and the numbers
	 *  are then simply numbers. It rides on the reference because unit and goal
	 *  are a PAIR (`memberCriterion` in `@pendi/types`): 12 is not a goal, 12 cups
	 *  is. */
	unit?: string;
}

/** The fields a row's criterion is resolved from, so a caller can hand this the
 *  response it already has. `unit` and `goal` are the SERVER's answer
 *  (`memberCriterion` in `@pendi/types`); nothing here re-derives that
 *  precedence. */
export type TodayCriterionRow = Pick<
	ComparisonMemberSeries,
	'userId' | 'typical' | 'unit' | 'goal'
>;

/**
 * A unit label that actually names something — the member's own, falling back to
 * the comparison's shared one, and nothing at all when neither names one.
 *
 * **Whitespace names nothing**, mirroring `sameUnit` in `@pendi/types`, and a
 * plain `??` gets that wrong: an empty-string unit is not nullish, so it would
 * shadow the shared label with a space.
 *
 * **The shared fallback is BACK-COMPAT, not a guess.** A payload the server
 * resolved per member already carries the shared unit wherever the member's own
 * tracker named none, so that branch fires only for a response written before
 * criteria were resolved per member — where falling back reproduces exactly what
 * the row used to print.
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
 * docs/COMPARISONS.md §"Which sample the feature feeds in" argues the choice.
 *
 * The member's own resolved goal wins whenever they have one: the server settled
 * that precedence (`memberCriterion` in `@pendi/types`), and recomputing it from
 * `comparison.target` would be a second opinion about whose twelve a row counts
 * against. A goal of ZERO scales nothing — every possible day is already past it
 * — so it falls through to the ordinary day, the same stance the server takes.
 *
 * With no goal the reference is the median of the `typical` values of the rows
 * whose unit is compatible with this one (`sameUnit`), one vote per person.
 * **`band.center` is NOT a shortcut to it**, even though it arrives in the same
 * response: the band medians the per-(person, day) cloud, which weights a person
 * by how often they log, and this surface draws one ROW per person.
 *
 * Undefined when there is nothing to draw against — which only a row already
 * reading "Nothing yet" can reach, because the window ENDS today, so anyone with
 * a value today has a positive `typical` and is always in their own electorate.
 *
 * The returned reference, never `comparison.target` or `comparison.unit`, is
 * what the bar, the reading beside it and the screen-reader label are all drawn
 * from, so the three cannot say three different things.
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
	// "one vote per person" true rather than merely usual.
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
	/** Where the reference sits — the same on every row, so a column of PERSONAL
	 *  denominators still lines up, because the headroom is a fixed multiple:
	 *  `v / (v · 1.25)` is 80% whatever `v` is. */
	referencePct: number;
	/** The value ran past the drawable track and is cut off at the end, so the
	 *  reading beside the bar is the only place the real number appears. */
	clamped: boolean;
	/** Carried through from the reference so the row can draw a goal's tick and
	 *  say what it is measuring against. */
	kind: TodayReference['kind'];
}

/**
 * A member's day against their own reference, as bar geometry. Past the
 * reference is an observation, not a medal and not an alarm.
 *
 * The headroom is `GOAL_HEADROOM_SCALE`, the chart's own constant, so a meter
 * row and a chart line cannot disagree about where "my whole day" sits
 * (docs/COMPARISONS.md §`GOAL_HEADROOM_SCALE`). FIXED, deliberately, and not the
 * group's largest value: scaling to whoever logged most makes the fullest bar
 * mean "top today" and redraws everybody else's morning every time one person
 * logs.
 *
 * `null` only when there is no reference. A member who logged nothing has no bar
 * either, but that is the caller's call — absence is a gap rather than a zero,
 * so it never asks for one (comparison-today.svelte keeps the words "Nothing
 * yet").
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
 * It exists because binding widened what a tracker shares: a bound tracker sends
 * its UNIT and its TARGET as well as its daily numbers, and both stay editable
 * from Life › You › Trackers, a surface with no comparison anywhere in it (see
 * `Tracker.target` in `@pendi/types`).
 *
 * Read off the viewer's OWN member rows, because `trackerId` is projected onto
 * those and no others — the wire never carries anybody else's.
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

/** Everyone whose days are in this comparison's numbers right now. Paired with
 *  {@link newlyComparing}: that says who just STARTED contributing, this says
 *  who is contributing at all, and the difference is what lets a caller remember
 *  the answer across reads (the store's `#announced`). */
export function contributingIds(c: TrackerComparison): string[] {
	return c.members
		.filter((m) => m.status === 'accepted' && isComparisonParticipant(m.kind))
		.map((m) => m.user.id);
}

/**
 * Who went from watching to contributing between two reads of the same
 * comparison — the people whose line the viewer's chart is about to gain, so
 * that never happens silently.
 *
 * Narrow on purpose: an ACCEPTED watcher becoming an ACCEPTED participant, and
 * never the viewer themselves. A pending invitee accepting is a different event
 * with its own arrival, and a member this read simply did not carry is not news
 * about anybody.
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
