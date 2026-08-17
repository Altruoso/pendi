import { describe, expect, it } from 'vitest';
import type {
	ComparisonMemberKind,
	ComparisonMemberStatus,
	PublicUser,
	TrackerComparison
} from '@pendi/types';
// The server's own median, so the fixtures below compute a member's `typical`
// with the same arithmetic the API does rather than with numbers picked to pass.
// `GOAL_HEADROOM_SCALE` is the chart's headroom, imported for the same reason:
// the bar geometry is pinned to the shared constant rather than to a literal
// that happens to equal it today.
import { GOAL_HEADROOM_SCALE, median } from '@pendi/types';
// Imported through the package entry point, not by relative path, so this test
// exercises the same resolution the app does — an export map that stopped
// publishing the palette would fail here rather than at somebody's build.
import { COMPARISON_PALETTE as UI_COMPARISON_PALETTE } from '@pendi/ui/comparison-palette';
import {
	boundTrackerCounts,
	canStepOut,
	COMPARISON_PALETTE,
	contributingIds,
	inCircle,
	invitedAs,
	isOwnedBy,
	isPendingFor,
	isWatchingOnly,
	joinedMembers,
	memberUnit,
	needsATracker,
	newlyComparing,
	notInYet,
	pendingFor,
	reconcileList,
	seriesColors,
	todayBar,
	todayReference,
	todayWindowStart,
	TODAY_WINDOW_DAYS,
	viewerRow,
	withFriend,
	withWhomLabel,
	type TodayCriterionRow
} from './comparison-view.js';

// A two-word name so first-name extraction is actually exercised: "sam" → "Sam Lee".
const user = (id: string): PublicUser => ({
	id,
	name: `${id[0].toUpperCase()}${id.slice(1)} Lee`,
	email: `${id}@example.com`
});

/**
 * `[userId, status]`, plus the tracker id on rows that have bound one — which,
 * per ComparisonMember, is only ever populated on the VIEWER's own row — and
 * the member's KIND.
 *
 * `kind` is spelled out rather than left off because the wire field is
 * `.default("participant")`, so a row without one does not type-check: omitting
 * it is a compile error instead of a fixture that silently disagrees with every
 * payload the app receives. It stays optional HERE, where the factory supplies
 * the same default the schema does, so the many rows this file writes that are
 * simply participants read as they always did.
 */
type MemberSpec = [string, ComparisonMemberStatus, string?, ComparisonMemberKind?];

/**
 * `steward` is the user the SERVER would be answering — the wire projects
 * `role: 'owner'` onto that one person's own row and nobody else's, so the
 * fixture models it the same way. Omit it for a payload where the viewer is not
 * the steward, which is what everyone else's copy of the same comparison looks
 * like. `owner` stays the historical creator, independent of it.
 */
function comparison(
	over: Partial<Omit<TrackerComparison, 'members'>> = {},
	members: MemberSpec[] = [],
	steward?: string
): TrackerComparison {
	return {
		id: 'c1',
		scope: 'friend',
		name: 'Water',
		createdAt: '2026-08-01T00:00:00.000Z',
		owner: 'me',
		...over,
		members: members.map(([id, status, trackerId, kind]) => ({
			user: user(id),
			status,
			kind: kind ?? 'participant',
			role: id === steward ? ('owner' as const) : ('member' as const),
			joinedAt: '2026-08-01T00:00:00.000Z',
			trackerId,
			// A watcher bound nothing because there was never anything for them to
			// bind, so this is false for them for a different reason than it is for a
			// participant who has not picked one yet. Same value, different meaning —
			// which is exactly why `kind` has to be read first.
			hasBound: !!trackerId
		}))
	};
}

describe('viewerRow / isPendingFor', () => {
	const c = comparison({ owner: 'me' }, [
		['me', 'accepted', 't-mine'],
		['sam', 'pending']
	]);

	it('finds the viewer’s own row, which is the only one carrying a trackerId', () => {
		expect(viewerRow(c, 'me')?.trackerId).toBe('t-mine');
		expect(viewerRow(c, 'sam')?.trackerId).toBeUndefined();
		expect(viewerRow(c, 'nobody')).toBeUndefined();
	});

	it('reads pending off the viewer’s OWN row, not anybody else’s', () => {
		// Sam is pending, but that never makes the offer pending for me.
		expect(isPendingFor(c, 'me')).toBe(false);
		expect(isPendingFor(c, 'sam')).toBe(true);
		// Someone with no row at all is not pending — they were never offered it.
		expect(isPendingFor(c, 'nobody')).toBe(false);
	});
});

describe('isOwnedBy', () => {
	it('is true for the creator while they are still the steward', () => {
		const c = comparison(
			{ owner: 'me' },
			[
				['me', 'accepted', 't1'],
				['sam', 'pending']
			],
			'me'
		);
		expect(isOwnedBy(c, 'me')).toBe(true);
	});

	it('THE ORPHAN: the steward keeps their affordances after the creator left', () => {
		// `ghost` created it and is no longer a member. Reading `c.owner` would
		// hide Edit / Invite / Delete from sam, whom the server would happily let
		// use them — the orphaned comparison, on the client side of the wire.
		const c = comparison({ owner: 'ghost' }, [['sam', 'accepted', 't1']], 'sam');
		expect(c.owner).not.toBe('sam');
		expect(isOwnedBy(c, 'sam')).toBe(true);
	});

	it('is false for the recorded creator once stewardship has moved on', () => {
		const c = comparison(
			{ owner: 'me' },
			[
				['me', 'accepted', 't1'],
				['sam', 'accepted', 't2']
			],
			'sam'
		);
		// Still the creator on the wire, but no longer the one who may act.
		expect(c.owner).toBe('me');
		expect(isOwnedBy(c, 'me')).toBe(false);
	});

	it('never finds a steward on somebody ELSE’s row', () => {
		// The flag rides only on the requesting user's row, so a payload answered
		// FOR `me` carries nothing about sam. Searching the member list for "the
		// one whose role is owner" finds either you or nobody, by construction —
		// which is what stops the absence of a steward from disclosing a block.
		const answeredForMe = comparison(
			{ owner: 'me' },
			[
				['me', 'accepted', 't1'],
				['sam', 'accepted', 't2']
			],
			'me'
		);
		expect(isOwnedBy(answeredForMe, 'sam')).toBe(false);
		expect(answeredForMe.members.filter((m) => m.role === 'owner')).toHaveLength(1);
	});

	it('is false for everyone when no row carries the flag', () => {
		// What a non-steward's copy looks like: absence means "not you", and says
		// nothing about who the steward is or whether one is hidden.
		const c = comparison({ owner: 'ghost' }, [
			['me', 'accepted', 't1'],
			['sam', 'accepted', 't2']
		]);
		expect(isOwnedBy(c, 'me')).toBe(false);
		expect(isOwnedBy(c, 'sam')).toBe(false);
	});
});

/**
 * The other question about the same two fields, and the one that has to answer
 * the OPPOSITE way for the same person.
 *
 * The server refuses the exit to the CREATOR alone — the persisted member row's
 * role, written at create and never reassigned — and tells them to delete
 * instead. So the page reads `c.owner`, the one place on it where that field is
 * the right answer, and never `isOwnedBy`, which is stewardship and moves.
 */
describe('canStepOut', () => {
	it('is false for the creator, whom the server refuses and tells to delete', () => {
		const c = comparison(
			{ owner: 'me' },
			[
				['me', 'accepted', 't1'],
				['sam', 'accepted', 't2']
			],
			'me'
		);
		expect(canStepOut(c, 'me')).toBe(false);
	});

	it('is true for an ordinary member', () => {
		const c = comparison(
			{ owner: 'me' },
			[
				['me', 'accepted', 't1'],
				['sam', 'accepted', 't2']
			],
			'sam'
		);
		expect(canStepOut(c, 'sam')).toBe(true);
	});

	/**
	 * **THE HEIR, and the reason this is not `isOwnedBy`.** Sam inherited
	 * stewardship when the creator went quiet, so the server projects
	 * `role: 'owner'` onto their row — but the exit is refused by the PERSISTED
	 * creator's role, which is still ghost's. Gating on stewardship would corner
	 * the one person who never asked to look after this into "delete it or stay
	 * forever". The two predicates disagree here, and that is exactly right.
	 */
	it('is true for an HEIR steward, whom the server does let leave', () => {
		const c = comparison({ owner: 'ghost' }, [['sam', 'accepted', 't1']], 'sam');
		expect(isOwnedBy(c, 'sam')).toBe(true);
		expect(canStepOut(c, 'sam')).toBe(true);
	});
});

describe('joinedMembers / notInYet', () => {
	const c = comparison({}, [
		['me', 'accepted', 't1'],
		['sam', 'pending'],
		['ada', 'accepted']
	]);

	it('splits the two statuses and preserves the server’s order', () => {
		expect(joinedMembers(c).map((m) => m.user.id)).toEqual(['me', 'ada']);
		expect(notInYet(c).map((m) => m.user.id)).toEqual(['sam']);
	});

	it('counts an accepted member who has not bound a tracker as IN', () => {
		// "Ada hasn't picked a tracker yet" is a different statement from
		// "Ada isn't in yet", and the two must never collapse into one.
		expect(joinedMembers(c).find((m) => m.user.id === 'ada')?.hasBound).toBe(false);
		expect(notInYet(c).map((m) => m.user.id)).not.toContain('ada');
	});

	it('counts a WATCHER as in — they accepted, and that is what being in is', () => {
		// A watcher contributes no series, which is a fact about the numbers and
		// not about their membership. Filtering them out of "who is in" would drop
		// them off every roster in the app.
		const withWatcher = comparison({}, [
			['me', 'accepted', 't1'],
			['ada', 'accepted', undefined, 'watcher']
		]);
		expect(joinedMembers(withWatcher).map((m) => m.user.id)).toEqual(['me', 'ada']);
		expect(notInYet(withWatcher)).toEqual([]);
	});
});

describe('invitedAs / isWatchingOnly / needsATracker', () => {
	it('reads what the PENDING row was offered, before it is answered', () => {
		// The invitation records the kind, so an accept form knows which of the two
		// shapes to render instead of building one that can only be refused.
		const offer = comparison({}, [
			['me', 'pending', undefined, 'watcher'],
			['sam', 'accepted', 't1']
		]);
		expect(invitedAs(offer, 'me')).toBe('watcher');
		expect(invitedAs(offer, 'sam')).toBe('participant');
	});

	it('answers participant for somebody with no row at all', () => {
		// They were never offered anything, and "participant" is what an absent
		// kind means everywhere else — failing toward the ordinary arrangement.
		const c = comparison({}, [['sam', 'accepted', 't1']]);
		expect(invitedAs(c, 'nobody')).toBe('participant');
	});

	it('THE WATCHER TRAP: an unbound watcher is never asked to pick a tracker', () => {
		// `!hasBound` alone is true for a watcher forever — they bound nothing
		// because there was never anything for them to bind — so reading it bare
		// puts a "pick a tracker" prompt in front of somebody who asked for none,
		// on every surface, permanently. This is the whole reason both predicates
		// consult `kind` first.
		const c = comparison({}, [
			['me', 'accepted', undefined, 'watcher'],
			['sam', 'accepted', 't1']
		]);
		expect(viewerRow(c, 'me')?.hasBound).toBe(false);
		expect(needsATracker(c, 'me')).toBe(false);
		expect(isWatchingOnly(c, 'me')).toBe(true);
	});

	it('still asks a PARTICIPANT who has not picked one', () => {
		const c = comparison({}, [['me', 'accepted']]);
		expect(needsATracker(c, 'me')).toBe(true);
		expect(isWatchingOnly(c, 'me')).toBe(false);
	});

	it('asks nothing of somebody who has not answered the invitation yet', () => {
		// Mid-join is a different state from not-in-yet: a pending row owes the
		// comparison an answer, not a tracker.
		const c = comparison({}, [['me', 'pending']]);
		expect(needsATracker(c, 'me')).toBe(false);
		expect(isWatchingOnly(c, 'me')).toBe(false);
	});

	it('treats a legacy row with no kind as a participant', () => {
		// Every member that existed before watchers did is one, so a row whose kind
		// never got written must not read as somebody who agreed only to watch.
		const c = comparison({}, [['me', 'accepted']]);
		const legacy = {
			...c,
			members: c.members.map((m) => {
				const row: Record<string, unknown> = { ...m };
				delete row.kind;
				return row;
			})
		} as unknown as TrackerComparison;
		expect(invitedAs(legacy, 'me')).toBe('participant');
		expect(isWatchingOnly(legacy, 'me')).toBe(false);
		expect(needsATracker(legacy, 'me')).toBe(true);
	});
});

/**
 * One member's slice of a series response, computed the way the API computes it:
 * `typical` is the median of their POSITIVE days in the window (a comparison's
 * `counts` never carry a non-positive day — the service drops them, because an
 * un-logged day is absence, not a measured zero).
 *
 * `criterion` is the pair the SERVER resolved for this member — their own
 * tracker's unit and target, or the comparison's shared default where that
 * honestly applied (`memberCriterion` in `@pendi/types`). It is spread in
 * whole, never split, because a goal without its unit is a number nobody can
 * read.
 */
const memberSeries = (
	userId: string,
	counts: Record<string, number>,
	criterion: { unit?: string; goal?: number } = {}
) => ({
	userId,
	counts,
	typical: median(Object.values(counts)),
	...criterion
});

/** A member's criterion row with a `typical` stated directly — for the cases
 *  that are about the reference rather than about a window of days. */
const row = (
	userId: string,
	typical: number,
	criterion: { unit?: string; goal?: number } = {}
): TodayCriterionRow => ({ userId, typical, ...criterion });

/** The last day of the window these rows read, which is always today. */
const TODAY = '2026-08-09';

describe('todayWindowStart', () => {
	it('opens a fortnight that ends on the day it was given', () => {
		// Inclusive of both ends, so the count of days is the constant itself — and
		// today is INSIDE it, which is what lets one response carry both today's
		// value and the history that says what an ordinary day looks like.
		expect(TODAY_WINDOW_DAYS).toBe(14);
		expect(todayWindowStart(TODAY)).toBe('2026-07-27');
		expect(todayWindowStart('2026-03-01')).toBe('2026-02-16');
	});
});

describe('memberUnit', () => {
	it("is the member's own label, and the comparison's only when they name none", () => {
		expect(memberUnit({ unit: 'litres' }, 'cups')).toBe('litres');
		expect(memberUnit({ unit: undefined }, 'cups')).toBe('cups');
		expect(memberUnit({ unit: undefined }, undefined)).toBeUndefined();
	});

	it('treats whitespace as naming nothing, on either side', () => {
		// The same reading `sameUnit` takes, and they have to agree: a blank label
		// is ABSENT there and therefore compatible with everything, so handing it
		// out as a label here would print a space where a unit goes on a row whose
		// compatibility test had already decided it had none. `??` alone gets this
		// wrong — '' is not nullish, so it would shadow the shared label.
		expect(memberUnit({ unit: '   ' }, 'cups')).toBe('cups');
		expect(memberUnit({ unit: '' }, 'cups')).toBe('cups');
		expect(memberUnit({ unit: '  ' }, '  ')).toBeUndefined();
	});

	it('never normalises the label it keeps', () => {
		// Case-insensitivity belongs to the COMPARISON of two units, not to the
		// label a person typed — "Cups" stays theirs.
		expect(memberUnit({ unit: 'Cups' }, 'cups')).toBe('Cups');
	});

	it('reads a row that has no criterion at all', () => {
		// A response written before criteria were resolved per member carries
		// neither field, and every row of it should read exactly as it used to:
		// the comparison's shared label over everybody.
		expect(memberUnit(undefined, 'cups')).toBe('cups');
	});
});

describe('todayReference', () => {
	it("is this member's own resolved goal whenever the server gave them one", () => {
		// The goal outranks everything anybody happens to have logged: it is what
		// their day is actually a fraction of, so nobody else's morning is in the
		// answer.
		const me = row('me', 2, { unit: 'cups', goal: 12 });
		expect(todayReference(me, [me, row('sam', 30, { unit: 'cups', goal: 12 })])).toEqual({
			value: 12,
			kind: 'goal',
			unit: 'cups'
		});
	});

	it('lets two people be measured against different goals in different units', () => {
		// The whole point of the change: "8 of 12 cups" beside "3 of 8 litres",
		// both true, neither converted into the other.
		const me = row('me', 8, { unit: 'cups', goal: 12 });
		const sam = row('sam', 3, { unit: 'litres', goal: 8 });
		const series = [me, sam];
		expect(todayReference(me, series, 'cups')).toEqual({
			value: 12,
			kind: 'goal',
			unit: 'cups'
		});
		expect(todayReference(sam, series, 'cups')).toEqual({
			value: 8,
			kind: 'goal',
			unit: 'litres'
		});
	});

	it("never re-derives the shared target's precedence — it takes the server's answer", () => {
		// There is deliberately no shared-target parameter: `memberCriterion` on
		// the server already decided whether the comparison's default reaches this
		// member, and a client that decided again would be a second opinion about
		// whose twelve a row counts against. A row the server gave no goal has
		// none, whatever the comparison's own target says.
		const me = row('me', 6, { unit: 'cups' });
		expect(todayReference(me, [me], 'cups')).toEqual({
			value: 6,
			kind: 'typical',
			unit: 'cups'
		});
	});

	it('falls back to an ordinary day among the people counting in the same unit', () => {
		// The electorate is per-unit because the units genuinely differ now. A
		// median taken across cups and litres together is a number in no unit at
		// all — it simply did not show while one shared label was printed over
		// everybody.
		const cups = [
			row('a', 4, { unit: 'cups' }),
			row('b', 6, { unit: 'cups' }),
			row('c', 8, { unit: 'cups' })
		];
		const litres = [row('d', 100, { unit: 'litres' }), row('e', 200, { unit: 'litres' })];
		const series = [...cups, ...litres];
		expect(todayReference(cups[1], series)).toEqual({ value: 6, kind: 'typical', unit: 'cups' });
		expect(todayReference(litres[0], series)).toEqual({
			value: 150,
			kind: 'typical',
			unit: 'litres'
		});
		// And the cross-unit median nobody should ever see: over all five typicals
		// it would be 8, which is neither an ordinary cup day nor an ordinary
		// litre day.
		expect(median([4, 6, 8, 100, 200])).toBe(8);
	});

	it('is one person’s own ordinary day when they are the only one counting that way', () => {
		// Falls out of the electorate rather than being a special case: they are in
		// it, and they are the only positive vote in it.
		const me = row('me', 5, { unit: 'litres' });
		const series = [me, row('a', 40, { unit: 'cups' }), row('b', 60, { unit: 'cups' })];
		expect(todayReference(me, series)).toEqual({ value: 5, kind: 'typical', unit: 'litres' });
	});

	it('lets a member who names no unit be counted by everybody, and count everybody', () => {
		// `sameUnit` treats an absent label as compatible, and compatibility is not
		// transitivity — deliberately. Each row asks its own question; there is no
		// partition to be consistent with, and inventing one would mean deciding
		// on somebody's behalf which camp their blank label joined.
		const blank = row('blank', 10);
		const cup = row('cup', 4, { unit: 'cups' });
		const litre = row('litre', 100, { unit: 'litres' });
		const series = [blank, cup, litre];
		// The cups row counts itself and the blank one, and not the litres one.
		expect(todayReference(cup, series)?.value).toBe(median([4, 10]));
		expect(todayReference(litre, series)?.value).toBe(median([100, 10]));
		// The blank row counts everybody, because it contradicts nobody.
		expect(todayReference(blank, series)?.value).toBe(median([10, 4, 100]));
		expect(todayReference(blank, series)?.unit).toBeUndefined();
	});

	it('counts each person once, even when the row is also inside the series', () => {
		// "One vote per person" is the sample that makes this a scale and not a
		// ranking, and the caller finds the row INSIDE the response — so the
		// duplicate has to be dropped rather than merely be unusual.
		const me = row('me', 10, { unit: 'cups' });
		const series = [me, row('a', 2, { unit: 'cups' }), row('b', 2, { unit: 'cups' })];
		// Three votes: median(10, 2, 2) = 2. Counting `me` twice would give
		// median(10, 10, 2, 2) = 6 and quietly scale everybody to the loudest row.
		expect(todayReference(me, series)?.value).toBe(2);
	});

	it('leaves out the people who logged nothing, rather than counting them as zero', () => {
		// `typical: 0` means "nothing to say", not "an ordinary day of zero".
		// Counting those would drag the reference toward the floor and quietly
		// stretch everybody else's bar — absence read as a low score.
		const me = row('me', 6, { unit: 'cups' });
		const series = [me, row('a', 0, { unit: 'cups' }), row('b', 0, { unit: 'cups' })];
		expect(todayReference(me, series)).toEqual({ value: 6, kind: 'typical', unit: 'cups' });
	});

	it("is never the group's maximum — one enormous logger cannot move it", () => {
		// The property that keeps this from being a leaderboard. Scaling to the
		// largest value would put the reference at 200 and draw everybody else's
		// six as the floor of the row; the median does not move at all.
		const me = row('me', 6, { unit: 'cups' });
		const ordinary = [me, row('a', 6, { unit: 'cups' }), row('b', 6, { unit: 'cups' })];
		expect(todayReference(me, ordinary)?.value).toBe(6);
		expect(todayReference(me, [...ordinary, row('c', 200, { unit: 'cups' })])?.value).toBe(6);
	});

	it('has nothing to offer a row whose unit-mates have all logged nothing', () => {
		const me = row('me', 0, { unit: 'cups' });
		expect(todayReference(me, [me, row('a', 0, { unit: 'cups' })])).toBeUndefined();
		// Somebody counting differently is no help: their ordinary day is not this
		// row's ordinary day, and borrowing it would be the cross-unit median in
		// its worst form.
		expect(todayReference(me, [me, row('a', 40, { unit: 'litres' })])).toBeUndefined();
		expect(todayReference(me, [])).toBeUndefined();
		// Before the response lands there is nothing to read either, and a member
		// with no series row at all has nothing to be a reference for.
		expect(todayReference(me, undefined)).toBeUndefined();
		expect(todayReference(undefined, [me])).toBeUndefined();
	});

	it('falls back to the ordinary day for a goal that cannot be a denominator', () => {
		// A target of ZERO is a real statement — distinct from having none, and
		// exactly what a reduction or abstinence goal is — but every possible day
		// is already past it, so it can scale nothing. The server resolves it to
		// no goal; this is the same stance kept locally, so a payload that carried
		// one through anyway cannot strand a day that had something to show.
		//
		// The `kind` is the load-bearing half of the answer: the row reads its
		// WORDS off it too, so "3 of 0 cigarettes" over a bar drawn against
		// something else is unreachable rather than merely unlikely.
		const zero = row('me', 6, { unit: 'cups', goal: 0 });
		expect(todayReference(zero, [zero])).toEqual({ value: 6, kind: 'typical', unit: 'cups' });
		const nothing = row('me', 0, { unit: 'cups', goal: 0 });
		expect(todayReference(nothing, [nothing])).toBeUndefined();
		// And a stored number that is not one at all is refused the same way.
		const nan = row('me', 6, { unit: 'cups', goal: Number.NaN });
		expect(todayReference(nan, [nan])?.kind).toBe('typical');
		const negative = row('me', 6, { unit: 'cups', goal: -3 });
		expect(todayReference(negative, [negative])?.kind).toBe('typical');
	});

	it('reads a member whose bound tracker was deleted as an ordinary quiet row', () => {
		// Having nothing of their own, they fall through `memberCriterion`'s rule 4
		// with vacuous compatibility and take the comparison's own unit and target.
		// So the wire gives them empty counts, `typical: 0`, and the shared default
		// — which means a deleted tracker does NOT imply an absent goal, and BOTH
		// branches are exercised here rather than only the tidy one.
		const sam = memberSeries('sam', { [TODAY]: 8, '2026-08-08': 8 }, { unit: 'cups', goal: 12 });

		// Branch 1 — a comparison that sets no shared target. No goal to be a
		// denominator, so nothing can read "of undefined".
		const goneNoDefault = memberSeries('gone', {}, { unit: 'cups' });
		const noDefault = [goneNoDefault, sam];
		expect(goneNoDefault.counts[TODAY]).toBeUndefined();
		const bare = todayReference(goneNoDefault, noDefault, 'cups');
		expect(bare?.kind).toBe('typical');
		expect(bare?.unit).toBe('cups');

		// Branch 2 — a comparison that DOES set one, so the shared default reaches
		// them and they arrive with a goal like anybody else. Detecting a deleted
		// tracker by an absent goal would be wrong here, which is why this case is
		// written down rather than assumed away.
		const goneWithDefault = memberSeries('gone', {}, { unit: 'cups', goal: 10 });
		const withDefault = [goneWithDefault, sam];
		const defaulted = todayReference(goneWithDefault, withDefault, 'cups');
		expect(defaulted).toEqual({ value: 10, kind: 'goal', unit: 'cups' });

		// Either way the answer is finite and positive or absent — never a NaN that
		// would draw a bar of the wrong length in silence — and either way there is
		// no value today, so the caller asks for no bar at all and the row reads
		// "Nothing yet" rather than "0 of 10 cups".
		for (const ref of [bare, defaulted]) {
			if (ref) expect(Number.isFinite(ref.value) && ref.value > 0).toBe(true);
		}
		expect(goneWithDefault.counts[TODAY]).toBeUndefined();

		// And in neither branch are they a zero in anybody else's arithmetic: Sam is
		// measured against Sam's own twelve, exactly as if the deleted row were not
		// in the room.
		const samAlone = todayReference(sam, [sam], 'cups');
		expect(samAlone).toEqual({ value: 12, kind: 'goal', unit: 'cups' });
		expect(todayReference(sam, noDefault, 'cups')).toEqual(samAlone);
		expect(todayReference(sam, withDefault, 'cups')).toEqual(samAlone);

		// Alone with nobody else counting in cups and no default to fall back on,
		// they have no reference at all — the same state as "nobody has logged
		// anything yet", where the row already reads "Nothing yet".
		expect(todayReference(goneNoDefault, [goneNoDefault], 'cups')).toBeUndefined();
	});

	it('exists whenever this member has a value today, so a logged day always gets a bar', () => {
		// The invariant the whole design rests on: the window ENDS today, so a
		// value today IS a positive day inside it and therefore a positive
		// `typical` — and a member is always in their own electorate, so the
		// invariant survived the electorate becoming per-unit. "Nobody in my unit
		// has any history" and "I logged today" cannot both be true, which is why
		// the no-reference case never strands a row that had something to show.
		const windows: Record<string, number>[][] = [
			[{}, {}],
			[{ [TODAY]: 4 }, {}],
			[{ '2026-08-01': 3, '2026-08-05': 5 }, {}],
			[{ '2026-08-01': 3, [TODAY]: 4 }, { [TODAY]: 9 }]
		];
		const logged = windows.map((w) => {
			// Deliberately mixed units, so each member's electorate is only ever
			// themselves — the narrowest the scoping can make it.
			const series = w.map((counts, i) =>
				memberSeries(`m${i}`, counts, { unit: i === 0 ? 'cups' : 'litres' })
			);
			const withToday = series.filter((s) => s.counts[TODAY] !== undefined);
			for (const s of withToday) expect(todayReference(s, series)).toBeDefined();
			return withToday.length > 0;
		});
		// Both branches are actually exercised — otherwise the loop above proves
		// nothing.
		expect(logged).toContain(true);
		expect(logged).toContain(false);
		// And the one case with no history at all has no reference AND nothing to
		// draw: every row of it reads "Nothing yet".
		const empty = windows[0].map((counts, i) => memberSeries(`m${i}`, counts));
		for (const s of empty) expect(todayReference(s, empty)).toBeUndefined();
	});
});

describe('todayBar', () => {
	const goal = { value: 8, kind: 'goal', unit: 'cups' } as const;
	const typical = { value: 6, kind: 'typical', unit: 'cups' } as const;
	/** Where a reference sits on the track, given the shared headroom. Written as
	 *  the formula rather than as 80 so this test is pinned to the CONSTANT and
	 *  not to a number that happens to match it today. */
	const REFERENCE_PCT = 100 / GOAL_HEADROOM_SCALE;

	it('has nothing to draw without a reference', () => {
		expect(todayBar(3, undefined)).toBeNull();
		// A reference that could not scale anything is the same answer.
		expect(todayBar(3, { value: 0, kind: 'typical' })).toBeNull();
	});

	it("draws its headroom from the chart's own constant, not a second literal", () => {
		// A meter row and a chart line that disagreed about where "my whole day"
		// sits would be two answers to one question on the same screen, and two
		// literals is how that starts. `GOAL_HEADROOM_SCALE` is the one number.
		expect(GOAL_HEADROOM_SCALE).toBe(1.25);
		expect(REFERENCE_PCT).toBeCloseTo(80, 6);
		expect(todayBar(1, goal)?.referencePct).toBeCloseTo(REFERENCE_PCT, 6);
		// The clamp is that same headroom: a day at exactly 1.25× the reference is
		// the last one drawn to scale.
		expect(todayBar(8 * GOAL_HEADROOM_SCALE, goal)?.clamped).toBe(false);
		expect(todayBar(8 * GOAL_HEADROOM_SCALE + 0.01, goal)?.clamped).toBe(true);
	});

	it('puts the reference at the same place on every row, whatever it is drawn against', () => {
		// The fixed headroom is what makes the rows comparable to their OWN
		// references without making them a ranking of each other: nobody's number
		// moves anybody else's geometry, and now nobody's GOAL does either.
		const a = todayBar(1, goal);
		const b = todayBar(40, goal);
		expect(a?.referencePct).toBe(b?.referencePct);
		expect(a?.referencePct).toBeCloseTo(REFERENCE_PCT, 6);
		expect(todayBar(1, typical)?.referencePct).toBeCloseTo(REFERENCE_PCT, 6);
	});

	it('lines two people up even when their days are different sizes in different units', () => {
		// The headline case: 8 of 12 cups above 3 of 8 litres. The two references
		// land in the same place, so the column can be read down; the two fills
		// differ because they say how far through each person's OWN day they are,
		// which is the only thing a row was ever claiming.
		const cups = todayBar(8, { value: 12, kind: 'goal', unit: 'cups' });
		const litres = todayBar(3, { value: 8, kind: 'goal', unit: 'litres' });
		expect(cups?.referencePct).toBeCloseTo(litres?.referencePct ?? 0, 6);
		expect(cups?.fillPct).toBeCloseTo((8 / 12) * REFERENCE_PCT, 6);
		expect(litres?.fillPct).toBeCloseTo((3 / 8) * REFERENCE_PCT, 6);
		// And neither is full, so neither is "winning" — they are two thirds and
		// three eighths of two different days.
		expect(cups?.clamped).toBe(false);
		expect(litres?.clamped).toBe(false);
	});

	it('fills to the reference and no further, then goes hollow', () => {
		const half = todayBar(4, goal);
		expect(half?.fillPct).toBeCloseTo(40, 6);
		expect(half?.overPct).toBe(0);

		const exact = todayBar(8, goal);
		expect(exact?.fillPct).toBeCloseTo(REFERENCE_PCT, 6);
		expect(exact?.overPct).toBe(0);

		const over = todayBar(9, goal);
		// The solid part STOPS at the reference; the extra is the hollow stretch.
		expect(over?.fillPct).toBeCloseTo(REFERENCE_PCT, 6);
		expect(over?.overPct).toBeCloseTo(10, 6);
		expect(over?.clamped).toBe(false);
	});

	it('draws a day past the ordinary one exactly as it draws a day past a goal', () => {
		// Same geometry, because past-the-reference is an observation either way.
		// The only difference is `kind`, which is what tells the row whether there
		// is a line its owner actually set and can be marked.
		const past = todayBar(9, { value: 6, kind: 'typical' });
		expect(past?.fillPct).toBeCloseTo(REFERENCE_PCT, 6);
		expect(past?.overPct).toBeCloseTo(20, 6);
		expect(past?.kind).toBe('typical');
		expect(todayBar(9, { value: 6, kind: 'goal' })?.kind).toBe('goal');
	});

	it('clamps an enormous morning instead of rescaling the row', () => {
		// The chart's own rule, brought down to one row: one huge value must not
		// squash everybody else's ordinary one into the floor. The number beside
		// the bar is where the real value is always readable.
		const huge = todayBar(400, goal);
		expect(huge?.clamped).toBe(true);
		expect((huge?.fillPct ?? 0) + (huge?.overPct ?? 0)).toBeCloseTo(100, 6);
	});

	it('never draws below empty', () => {
		expect(todayBar(0, goal)?.fillPct).toBe(0);
		expect(todayBar(-5, goal)?.fillPct).toBe(0);
		expect(todayBar(-5, goal)?.overPct).toBe(0);
	});

	it('draws everybody the same when everybody logged the same', () => {
		// Nobody is full, nobody is at the floor, and no row is privileged — which
		// is what "how is today going" looks like when the answer is "the usual".
		const series = [
			row('a', 6, { unit: 'cups' }),
			row('b', 6, { unit: 'cups' }),
			row('c', 6, { unit: 'cups' })
		];
		const bars = series.map((s) => todayBar(6, todayReference(s, series)));
		expect(bars[0]).toEqual(bars[1]);
		expect(bars[1]).toEqual(bars[2]);
		expect(bars[0]?.fillPct).toBeCloseTo(REFERENCE_PCT, 6);
		expect(bars[0]?.overPct).toBe(0);
		expect(bars[0]?.clamped).toBe(false);
	});

	it("does not make the day's highest logger full just for being highest", () => {
		// The difference between a scale and a ranking. Two people, one logging a
		// little more: with the group's maximum as the reference the higher bar
		// would be full every single day by construction. Against the middle it is
		// simply a little longer.
		const series = [row('a', 6, { unit: 'cups' }), row('b', 7, { unit: 'cups' })];
		const ref = todayReference(series[1], series);
		expect(ref?.value).toBe(6.5);
		const higher = todayBar(7, ref);
		expect(higher?.clamped).toBe(false);
		expect((higher?.fillPct ?? 0) + (higher?.overPct ?? 0)).toBeLessThan(100);
		expect(higher?.fillPct).toBeGreaterThan(todayBar(6, ref)?.fillPct ?? 0);
	});

	it("lets one person be far above without touching anybody else's row", () => {
		const ordinary = [
			row('a', 6, { unit: 'cups' }),
			row('b', 6, { unit: 'cups' }),
			row('c', 6, { unit: 'cups' })
		];
		const withHeavy = [...ordinary, row('d', 20, { unit: 'cups' })];
		// The three ordinary days draw identically whether or not the twenty is in
		// the room — the reference did not move to meet it.
		expect(todayBar(6, todayReference(ordinary[0], withHeavy))).toEqual(
			todayBar(6, todayReference(ordinary[0], ordinary))
		);
		const heavy = todayBar(20, todayReference(withHeavy[3], withHeavy));
		expect(heavy?.clamped).toBe(true);
		// Clamped and hollow-tipped, never a badge: the reading beside the bar is
		// where the real twenty is said.
		expect(heavy?.overPct).toBeGreaterThan(0);
	});

	it("cannot be moved by somebody else's goal", () => {
		// The composition that matters once goals are personal: a member with no
		// goal of their own is drawn against an ordinary day, and a unit-mate
		// setting or changing a goal is not part of that number at all. Nobody
		// rescales anybody by aiming higher.
		const me = row('me', 6, { unit: 'cups' });
		const modest = [me, row('sam', 6, { unit: 'cups', goal: 8 })];
		const ambitious = [me, row('sam', 6, { unit: 'cups', goal: 800 })];
		expect(todayBar(6, todayReference(me, modest))).toEqual(
			todayBar(6, todayReference(me, ambitious))
		);
	});
});

describe('boundTrackerCounts', () => {
	it('counts the viewer’s own bindings, and only theirs', () => {
		// `trackerId` is projected onto the viewer's own row and nobody else's, so
		// this cannot report somebody else's binding — the wire never carries one.
		// Sam's row in the second comparison has one here only to prove the point.
		const list = [
			comparison({ id: 'c1' }, [
				['me', 'accepted', 't1'],
				['sam', 'accepted']
			]),
			comparison({ id: 'c2' }, [
				['me', 'accepted', 't1'],
				['sam', 'accepted', 't9']
			]),
			comparison({ id: 'c3' }, [['me', 'accepted', 't2']])
		];
		const counts = boundTrackerCounts(list, 'me');
		expect(counts.get('t1')).toBe(2);
		expect(counts.get('t2')).toBe(1);
		expect(counts.get('t9')).toBeUndefined();
	});

	it('says nothing about a tracker the viewer has not put in anywhere', () => {
		// A watcher bound nothing, a pending invitee has agreed to nothing, and a
		// participant who has not picked yet has nothing to report — none of the
		// three should make a private tracker read as shared.
		const list = [
			comparison({ id: 'c1' }, [['me', 'accepted', undefined, 'watcher']]),
			comparison({ id: 'c2' }, [['me', 'pending']]),
			comparison({ id: 'c3' }, [['me', 'accepted']])
		];
		expect(boundTrackerCounts(list, 'me').size).toBe(0);
		// Before the list lands there is nothing to say either — and silence is the
		// right answer, because claiming "not shared" would be a promise this
		// cannot keep yet.
		expect(boundTrackerCounts(undefined, 'me').size).toBe(0);
	});
});

describe('contributingIds', () => {
	it('is the accepted PARTICIPANTS, and nobody else', () => {
		// Watchers have no days and pending invitees have consented to nothing, so
		// neither is in the numbers — the same filter the series itself applies.
		const c = comparison({}, [
			['me', 'accepted', 't1'],
			['ada', 'accepted', undefined, 'watcher'],
			['sam', 'pending'],
			['ben', 'accepted']
		]);
		expect(contributingIds(c)).toEqual(['me', 'ben']);
	});

	it('counts a legacy row with no kind, which is the whole back-compat rule', () => {
		const c = comparison({}, [['ada', 'accepted', 't1']]);
		const legacy = {
			...c,
			members: c.members.map((m) => {
				const row: Record<string, unknown> = { ...m };
				delete row.kind;
				return row;
			})
		} as unknown as TrackerComparison;
		expect(contributingIds(legacy)).toEqual(['ada']);
	});
});

describe('newlyComparing', () => {
	const watching = () =>
		comparison({}, [
			['me', 'accepted', 't1'],
			['ada', 'accepted', undefined, 'watcher']
		]);
	const comparingNow = () =>
		comparison({}, [
			['me', 'accepted', 't1'],
			['ada', 'accepted']
		]);

	it('names whoever went from watching to contributing', () => {
		expect(newlyComparing(watching(), comparingNow(), 'me').map((u) => u.id)).toEqual(['ada']);
	});

	it('says nothing on a first read, when there is no BEFORE', () => {
		// Everybody would look new, and a page opening would announce the whole
		// member list as though it had just happened.
		expect(newlyComparing(undefined, comparingNow(), 'me')).toEqual([]);
		expect(newlyComparing(null, comparingNow(), 'me')).toEqual([]);
	});

	it('never announces the viewer to themselves', () => {
		const before = comparison({}, [['me', 'accepted', undefined, 'watcher']]);
		const after = comparison({}, [['me', 'accepted', 't9']]);
		expect(newlyComparing(before, after, 'me')).toEqual([]);
	});

	it('is not an accept notice — a pending invitee joining is a different event', () => {
		const before = comparison({}, [
			['me', 'accepted', 't1'],
			['ada', 'pending']
		]);
		expect(newlyComparing(before, comparingNow(), 'me')).toEqual([]);
	});

	it('says nothing about somebody the earlier read did not carry', () => {
		// A member list that grew is news about membership, not about anyone
		// changing their mind.
		const before = comparison({}, [['me', 'accepted', 't1']]);
		expect(newlyComparing(before, comparingNow(), 'me')).toEqual([]);
	});

	it('stays quiet while a watcher is still watching', () => {
		expect(newlyComparing(watching(), watching(), 'me')).toEqual([]);
	});

	it('THE DOUBLE TOAST: a memory of who contributes survives an out-of-order read', () => {
		// The store writes any same-generation response in ARRIVAL order, so with
		// two windows open a response that left the server BEFORE the bind can land
		// after one that left after it — reverting the cached kind and re-arming
		// this diff for a second identical announcement. `contributingIds` is the
		// memory that outlives that, because the store unions it and a stale row
		// can only fail to add.
		const announced = new Set(contributingIds(watching()));
		expect(announced.has('ada')).toBe(false);

		// The post-bind response lands: news, and ada is remembered.
		expect(newlyComparing(watching(), comparingNow(), 'me').map((u) => u.id)).toEqual(['ada']);
		for (const id of contributingIds(comparingNow())) announced.add(id);

		// The pre-bind response lands late and reverts the cache. It says nothing —
		// and, crucially, cannot take ada back out of the memory.
		expect(newlyComparing(comparingNow(), watching(), 'me')).toEqual([]);
		for (const id of contributingIds(watching())) announced.add(id);
		expect(announced.has('ada')).toBe(true);

		// The refetch that follows sees the same transition all over again — and
		// the memory is what keeps it silent.
		expect(newlyComparing(watching(), comparingNow(), 'me').map((u) => u.id)).toEqual(['ada']);
		expect(announced.has('ada')).toBe(true);
	});

	it('does not fire for a participant who merely swapped their tracker', () => {
		const before = comparison({}, [
			['me', 'accepted', 't1'],
			['ada', 'accepted', 't2']
		]);
		const after = comparison({}, [
			['me', 'accepted', 't1'],
			['ada', 'accepted', 't3']
		]);
		expect(newlyComparing(before, after, 'me')).toEqual([]);
	});
});

describe('withFriend / inCircle', () => {
	const friendly = comparison({ id: 'f1', scope: 'friend' }, [
		['me', 'accepted', 't1'],
		['sam', 'accepted']
	]);
	const otherFriend = comparison({ id: 'f2', scope: 'friend' }, [
		['me', 'accepted', 't1'],
		['ada', 'pending']
	]);
	const grouped = comparison({ id: 'g1', scope: 'circle', audienceId: 'circle-7' }, [
		['me', 'accepted', 't1'],
		['sam', 'accepted']
	]);
	const list = [friendly, otherFriend, grouped];

	it('matches a friend comparison on MEMBERSHIP — friend scope carries no audienceId', () => {
		expect(friendly.audienceId).toBeUndefined();
		expect(withFriend(list, 'sam').map((c) => c.id)).toEqual(['f1']);
		// A pending invitee is still someone this comparison is with.
		expect(withFriend(list, 'ada').map((c) => c.id)).toEqual(['f2']);
	});

	it('never returns a circle comparison as a friend one, even with shared members', () => {
		// Sam is in the circle comparison too; scope is what decides.
		expect(withFriend(list, 'sam').every((c) => c.scope === 'friend')).toBe(true);
	});

	it('matches a circle comparison on its audienceId', () => {
		expect(inCircle(list, 'circle-7').map((c) => c.id)).toEqual(['g1']);
		expect(inCircle(list, 'circle-nope')).toEqual([]);
	});
});

describe('pendingFor', () => {
	it('lists only the offers waiting on THIS viewer', () => {
		const list = [
			comparison({ id: 'a' }, [['me', 'pending']]),
			comparison({ id: 'b' }, [
				['me', 'accepted', 't1'],
				['sam', 'pending']
			]),
			comparison({ id: 'c' }, [['sam', 'pending']])
		];
		expect(pendingFor(list, 'me').map((c) => c.id)).toEqual(['a']);
		expect(pendingFor(list, 'sam').map((c) => c.id)).toEqual(['b', 'c']);
	});
});

describe('withWhomLabel', () => {
	it('names the ACCEPTED members, never the owner', () => {
		// `owner` is the historical CREATOR and is never reassigned, so it can name
		// somebody who has long since left — a surface that said "owner invited
		// you" would credit a person who is not even here. Here `ghost` created it
		// and is not a member at all; the label must not mention them.
		const c = comparison({ owner: 'ghost' }, [
			['me', 'pending'],
			['sam', 'accepted', 't1']
		]);
		expect(withWhomLabel(c, 'me')).toBe('Sam');
	});

	it('excludes the viewer, and anyone not in yet', () => {
		const c = comparison({}, [
			['me', 'accepted', 't1'],
			['sam', 'accepted'],
			['ada', 'pending']
		]);
		// Ada has consented to nothing yet and is not someone you are watching with.
		expect(withWhomLabel(c, 'me')).toBe('Sam');
	});

	it('joins two, then summarises', () => {
		const many = (n: number) =>
			comparison({}, [
				['me', 'accepted', 't1'],
				...Array.from({ length: n }, (_, i) => [`p${i}`, 'accepted'] as MemberSpec)
			]);
		expect(withWhomLabel(many(2), 'me')).toBe('P0 and P1');
		expect(withWhomLabel(many(3), 'me')).toBe('P0, P1 and 1 other');
		expect(withWhomLabel(many(5), 'me')).toBe('P0, P1 and 3 others');
	});

	it('is empty when nobody else is in — a real state, not a gap to fill', () => {
		const c = comparison({}, [['me', 'pending']]);
		expect(withWhomLabel(c, 'me')).toBe('');
	});
});

describe('reconcileList', () => {
	const A = comparison({ id: 'A' }, [['me', 'accepted', 't1']]);
	const B = comparison({ id: 'B' }, [['me', 'pending']]);
	const nothingMoved = () => false;

	it('takes the server list whole when nothing changed under it', () => {
		const held = new Map<string, TrackerComparison | null>();
		const { list, prime, forget } = reconcileList([A, B], held, nothingMoved);
		expect(list.map((c) => c.id)).toEqual(['A', 'B']);
		expect(prime.map((c) => c.id)).toEqual(['A', 'B']);
		expect(forget).toEqual([]);
	});

	it('THE GHOST: an offer declined while the read was in flight stays gone', () => {
		// The exact sequence: a sync failure kicks off a list read whose response
		// already contains pending offer B; the user taps "Not now"; the list lands.
		// B must not come back — declining again fails server-side and a declined
		// non-member gets no events, so the row would sit there all session.
		const held = new Map<string, TrackerComparison | null>([
			['A', A],
			['B', null] // #forget wrote this
		]);
		const { list, prime, forget } = reconcileList([A, B], held, (id) => id === 'B');
		expect(list.map((c) => c.id)).toEqual(['A']);
		expect(prime.map((c) => c.id)).toEqual(['A']);
		expect(forget).toEqual([]);
	});

	it('keeps a locally-written row rather than the stale one the read carried', () => {
		// Accepting bumps the generation, so a read that predates it is out of date
		// about that row even though the row is still ours.
		const staleB = { ...B, name: 'old name' };
		const freshB = { ...B, name: 'new name' };
		const held = new Map<string, TrackerComparison | null>([['B', freshB]]);
		const { list, prime } = reconcileList([staleB], held, (id) => id === 'B');
		expect(list).toEqual([freshB]);
		// Crucially NOT primed — priming would overwrite the fresh row with the stale.
		expect(prime).toEqual([]);
	});

	it('does not delete a comparison created after the read went out', () => {
		// The server list predates the create, so `C` is absent from it. Forgetting
		// on absence alone would remove a comparison the user just made.
		const C = comparison({ id: 'C' }, [['me', 'accepted', 't9']]);
		const held = new Map<string, TrackerComparison | null>([
			['A', A],
			['C', C]
		]);
		const { list, forget } = reconcileList([A], held, (id) => id === 'C');
		expect(forget).toEqual([]);
		expect(list.map((c) => c.id).sort()).toEqual(['A', 'C']);
	});

	it('still forgets what the server genuinely dropped', () => {
		// The one thing only the server can tell us — and it must keep working, or
		// the guard would have traded one stale row for another.
		const held = new Map<string, TrackerComparison | null>([
			['A', A],
			['B', B]
		]);
		const { list, forget } = reconcileList([A], held, nothingMoved);
		expect(forget).toEqual(['B']);
		expect(list.map((c) => c.id)).toEqual(['A']);
	});

	it('does not re-forget rows already dropped locally', () => {
		const held = new Map<string, TrackerComparison | null>([['B', null]]);
		expect(reconcileList([], held, nothingMoved).forget).toEqual([]);
	});
});

describe('seriesColors', () => {
	// A SEAM test, in the sense containment-seam.test.ts is one: it asserts that
	// what this package colours members with is literally the chart component's
	// list, reached through the published entry point rather than copied.
	//
	// It is written as an identity check and not as eight restated literals on
	// purpose. Both halves of this feature were built at once and each pinned its
	// own copy of the array; neither suite could see the other, so a later edit to
	// one would fail only that one, and "update the test to match" would read as a
	// local fix while the same person silently changed colour between a card and
	// the full view. A shared export makes that drift unrepresentable, and this
	// test fails loudly if anybody reintroduces a private copy here.
	it('is the chart component’s own list, not a copy of it', () => {
		expect([...COMPARISON_PALETTE]).toEqual([...UI_COMPARISON_PALETTE]);
	});

	it('is built only from mark tokens the accent axis cannot touch', () => {
		// `@pendi/ui` additionally proves every one of these is defined in EVERY
		// theme block of app.css; here we only guard the shape, so a token that is
		// accent-driven (or misspelled into nothing) cannot reach a member's line.
		//
		// The `-mark` suffix is load-bearing, not decoration. A series line is a
		// graphical object drawn on the chart's own surface, so it owes 3:1 there,
		// and the raw hues do not pay it — bare on Dawn, `--mind` measures 2.49 and
		// `--leisure` 2.74. The sibling is the same hue and chroma moved in
		// lightness only, so requiring it here costs the palette none of its
		// separation and makes a revert to the raw hue fail loudly instead of
		// silently dimming eight lines back under the floor.
		expect(COMPARISON_PALETTE).toHaveLength(8);
		for (const color of COMPARISON_PALETTE) {
			expect(color).not.toMatch(/--chart-\d|--primary|--ring/);
			expect(color).toMatch(/^var\(--(kind-[a-z]+|leisure|mind)-mark\)$/);
		}
	});

	it('never hands anyone an accent-driven token — not even the viewer', () => {
		// The regression this exists for: `--primary` (and `--ring`, which is the
		// accent at alpha) collided with four of the seven accents.
		const forbidden = ['var(--primary)', 'var(--ring)'];
		for (const ids of [['me'], ['me', 'sam'], ['sam', 'me', 'ada'], ['sam', 'ada']]) {
			for (const color of Object.values(seriesColors(ids, 'me'))) {
				expect(forbidden).not.toContain(color);
			}
		}
	});

	it('gives every member a palette entry, the viewer taking slot 0', () => {
		const colors = seriesColors(['me', 'sam', 'ada'], 'me');
		expect(colors.me).toBe(COMPARISON_PALETTE[0]);
		expect(colors.sam).toBe(COMPARISON_PALETTE[1]);
		expect(colors.ada).toBe(COMPARISON_PALETTE[2]);
	});

	it('the viewer’s position never shifts anybody else’s slot', () => {
		// Slot 0 is reserved whether or not the viewer appears, and wherever they
		// appear — so Sam keeps one colour between a friend page and a circle page
		// instead of sliding a slot because the server ordered members differently.
		expect(seriesColors(['sam', 'me', 'ada'], 'me')).toEqual({
			sam: COMPARISON_PALETTE[1],
			me: COMPARISON_PALETTE[0],
			ada: COMPARISON_PALETTE[2]
		});
		expect(seriesColors(['sam', 'ada'], 'me').sam).toBe(COMPARISON_PALETTE[1]);
	});

	it('is positional only — the same ids in the same order always map the same', () => {
		const ids = ['sam', 'ada', 'ben'];
		expect(seriesColors(ids, 'me')).toEqual(seriesColors([...ids], 'me'));
	});

	it('assigns distinct colors to every member of a full comparison, then wraps', () => {
		// The viewer plus (palette − 1) others fills it exactly with no repeat.
		const others = Array.from({ length: COMPARISON_PALETTE.length - 1 }, (_, i) => `u${i}`);
		const colors = seriesColors(['me', ...others], 'me');
		expect(new Set(Object.values(colors)).size).toBe(COMPARISON_PALETTE.length);
		// The next one round-trips to the first NON-viewer slot, never onto slot 0.
		const wrapped = seriesColors(['me', ...others, 'extra'], 'me');
		expect(wrapped.extra).toBe(COMPARISON_PALETTE[1]);
		expect(wrapped.extra).not.toBe(wrapped.me);
	});

	it('handles a comparison the viewer is not in (a circle they only preview)', () => {
		const colors = seriesColors(['sam', 'ada'], 'me');
		expect(Object.values(colors)).not.toContain(COMPARISON_PALETTE[0]);
	});
});
