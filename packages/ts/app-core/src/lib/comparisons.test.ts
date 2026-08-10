import { describe, expect, it } from 'vitest';
import type {
	ComparisonMemberKind,
	ComparisonMemberStatus,
	PublicUser,
	TrackerComparison
} from '@pendi/types';
// The server's own median, so the fixtures below compute a member's `typical`
// with the same arithmetic the API does rather than with numbers picked to pass.
import { median } from '@pendi/types';
// Imported through the package entry point, not by relative path, so this test
// exercises the same resolution the app does — an export map that stopped
// publishing the palette would fail here rather than at somebody's build.
import { COMPARISON_PALETTE as UI_COMPARISON_PALETTE } from '@pendi/ui/comparison-palette';
import {
	COMPARISON_PALETTE,
	contributingIds,
	inCircle,
	invitedAs,
	isOwnedBy,
	isPendingFor,
	isWatchingOnly,
	joinedMembers,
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
	withWhomLabel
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
 */
const memberSeries = (counts: Record<string, number>) => ({
	counts,
	typical: median(Object.values(counts))
});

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

describe('todayReference', () => {
	it('is the shared goal whenever the group agreed on one', () => {
		// The goal outranks everything the members happen to have logged: it is the
		// number they chose to look at, so nobody else's morning is in the answer.
		expect(todayReference(8, [{ typical: 2 }, { typical: 30 }])).toEqual({
			value: 8,
			kind: 'goal'
		});
	});

	it("is the group's own ordinary day when they agreed on none", () => {
		expect(todayReference(undefined, [{ typical: 4 }, { typical: 6 }, { typical: 8 }])).toEqual({
			value: 6,
			kind: 'typical'
		});
	});

	it('leaves out the people who logged nothing, rather than counting them as zero', () => {
		// `typical: 0` means "nothing to say", not "an ordinary day of zero".
		// Counting those would drag the reference toward the floor and quietly
		// stretch everybody else's bar — absence read as a low score.
		expect(todayReference(undefined, [{ typical: 6 }, { typical: 0 }, { typical: 0 }])).toEqual({
			value: 6,
			kind: 'typical'
		});
	});

	it("is never the group's maximum — one enormous logger cannot move it", () => {
		// The property that keeps this from being a leaderboard. Scaling to the
		// largest value would put the reference at 200 and draw everybody else's
		// six as the floor of the row; the median does not move at all.
		const ordinary = [{ typical: 6 }, { typical: 6 }, { typical: 6 }];
		expect(todayReference(undefined, ordinary)?.value).toBe(6);
		expect(todayReference(undefined, [...ordinary, { typical: 200 }])?.value).toBe(6);
	});

	it("is one person's own ordinary day when they are the only one logging", () => {
		// One participant and any number of watchers is a first-class arrangement,
		// and the group's ordinary day is that person's — which is the same
		// statement, not a special case.
		expect(todayReference(undefined, [{ typical: 5 }, { typical: 0 }])).toEqual({
			value: 5,
			kind: 'typical'
		});
	});

	it('has nothing to offer a comparison where nobody has logged anything yet', () => {
		expect(todayReference(undefined, [{ typical: 0 }, { typical: 0 }])).toBeUndefined();
		expect(todayReference(undefined, [])).toBeUndefined();
		// Before the response lands there is nothing to read either.
		expect(todayReference(undefined, undefined)).toBeUndefined();
	});

	it('falls back to the ordinary day for a goal of zero', () => {
		// `target: 0` is a real statement — a goal of zero, distinct from having
		// none, and exactly what a reduction or abstinence group agrees on — but
		// every possible day is already past it, so it can scale nothing. The day
		// still gets the bar it earned.
		//
		// The `kind` is the load-bearing half of the answer: the row reads its
		// WORDS off it too, so "3 of 0 cigarettes" over a bar drawn against
		// something else is unreachable rather than merely unlikely.
		expect(todayReference(0, [{ typical: 6 }])).toEqual({ value: 6, kind: 'typical' });
		expect(todayReference(0, [{ typical: 0 }])).toBeUndefined();
	});

	it('exists whenever anybody has a value today, so a logged day always gets a bar', () => {
		// The invariant the whole design rests on: the window ENDS today, so a
		// value today IS a positive day inside it and therefore a positive
		// `typical`. "Nobody has any history" and "somebody logged today" cannot
		// both be true, which is why the no-reference case never strands a row that
		// had something to show.
		const windows: Record<string, number>[][] = [
			[{}, {}],
			[{ [TODAY]: 4 }, {}],
			[{ '2026-08-01': 3, '2026-08-05': 5 }, {}],
			[{ '2026-08-01': 3, [TODAY]: 4 }, { [TODAY]: 9 }]
		];
		const logged = windows.map((w) => {
			const series = w.map(memberSeries);
			const anyToday = series.some((s) => s.counts[TODAY] !== undefined);
			if (anyToday) expect(todayReference(undefined, series)).toBeDefined();
			return anyToday;
		});
		// Both branches are actually exercised — otherwise the loop above proves
		// nothing.
		expect(logged).toContain(true);
		expect(logged).toContain(false);
		// And the one case with no history at all has no reference AND nothing to
		// draw: every row of it reads "Nothing yet".
		expect(todayReference(undefined, windows[0].map(memberSeries))).toBeUndefined();
	});
});

describe('todayBar', () => {
	const goal = { value: 8, kind: 'goal' } as const;
	const typical = { value: 6, kind: 'typical' } as const;

	it('has nothing to draw without a reference', () => {
		expect(todayBar(3, undefined)).toBeNull();
		// A reference that could not scale anything is the same answer.
		expect(todayBar(3, { value: 0, kind: 'typical' })).toBeNull();
	});

	it('puts the reference at the same place on every row', () => {
		// The fixed headroom is what makes the rows comparable to the REFERENCE
		// without making them a ranking of each other: nobody's number moves
		// anybody else's geometry.
		const a = todayBar(1, goal);
		const b = todayBar(40, goal);
		expect(a?.referencePct).toBe(b?.referencePct);
		expect(a?.referencePct).toBeCloseTo(80, 6);
		expect(todayBar(1, typical)?.referencePct).toBeCloseTo(80, 6);
	});

	it('fills to the reference and no further, then goes hollow', () => {
		const half = todayBar(4, goal);
		expect(half?.fillPct).toBeCloseTo(40, 6);
		expect(half?.overPct).toBe(0);

		const exact = todayBar(8, goal);
		expect(exact?.fillPct).toBeCloseTo(80, 6);
		expect(exact?.overPct).toBe(0);

		const over = todayBar(9, goal);
		// The solid part STOPS at the reference; the extra is the hollow stretch.
		expect(over?.fillPct).toBeCloseTo(80, 6);
		expect(over?.overPct).toBeCloseTo(10, 6);
		expect(over?.clamped).toBe(false);
	});

	it('draws a day past the ordinary one exactly as it draws a day past a goal', () => {
		// Same geometry, because past-the-reference is an observation either way.
		// The only difference is `kind`, which is what tells the row whether there
		// is a line anybody agreed to and can be marked.
		const past = todayBar(9, { value: 6, kind: 'typical' });
		expect(past?.fillPct).toBeCloseTo(80, 6);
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
		const ref = todayReference(undefined, [{ typical: 6 }, { typical: 6 }, { typical: 6 }]);
		const bars = [6, 6, 6].map((v) => todayBar(v, ref));
		expect(bars[0]).toEqual(bars[1]);
		expect(bars[1]).toEqual(bars[2]);
		expect(bars[0]?.fillPct).toBeCloseTo(80, 6);
		expect(bars[0]?.overPct).toBe(0);
		expect(bars[0]?.clamped).toBe(false);
	});

	it("does not make the day's highest logger full just for being highest", () => {
		// The difference between a scale and a ranking. Two people, one logging a
		// little more: with the group's maximum as the reference the higher bar
		// would be full every single day by construction. Against the middle it is
		// simply a little longer.
		const ref = todayReference(undefined, [{ typical: 6 }, { typical: 7 }]);
		expect(ref?.value).toBe(6.5);
		const higher = todayBar(7, ref);
		expect(higher?.clamped).toBe(false);
		expect((higher?.fillPct ?? 0) + (higher?.overPct ?? 0)).toBeLessThan(100);
		expect(higher?.fillPct).toBeGreaterThan(todayBar(6, ref)?.fillPct ?? 0);
	});

	it("lets one person be far above without touching anybody else's row", () => {
		const ordinary = [{ typical: 6 }, { typical: 6 }, { typical: 6 }];
		const withHeavy = todayReference(undefined, [...ordinary, { typical: 20 }]);
		// The three ordinary days draw identically whether or not the twenty is in
		// the room — the reference did not move to meet it.
		expect(todayBar(6, withHeavy)).toEqual(todayBar(6, todayReference(undefined, ordinary)));
		const heavy = todayBar(20, withHeavy);
		expect(heavy?.clamped).toBe(true);
		// Clamped and hollow-tipped, never a badge: the reading beside the bar is
		// where the real twenty is said.
		expect(heavy?.overPct).toBeGreaterThan(0);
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

	it('is built only from tokens the accent axis cannot touch', () => {
		// `@pendi/ui` additionally proves every one of these is defined in EVERY
		// theme block of app.css; here we only guard the shape, so a token that is
		// accent-driven (or misspelled into nothing) cannot reach a member's line.
		expect(COMPARISON_PALETTE).toHaveLength(8);
		for (const color of COMPARISON_PALETTE) {
			expect(color).not.toMatch(/--chart-\d|--primary|--ring/);
			expect(color).toMatch(/^var\(--(kind-[a-z]+|leisure|mind)\)$/);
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
