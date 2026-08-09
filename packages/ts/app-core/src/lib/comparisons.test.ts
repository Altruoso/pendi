import { describe, expect, it } from 'vitest';
import type { ComparisonMemberStatus, PublicUser, TrackerComparison } from '@pendi/types';
import {
	COMPARISON_PALETTE,
	inCircle,
	isOwnedBy,
	isPendingFor,
	joinedMembers,
	notInYet,
	pendingFor,
	seriesColors,
	viewerRow,
	withFriend
} from './comparison-view.js';

const user = (id: string): PublicUser => ({ id, name: `Name ${id}`, email: `${id}@example.com` });

/** `[userId, status]`, plus the tracker id on rows that have bound one — which,
 *  per ComparisonMember, is only ever populated on the VIEWER's own row. */
type MemberSpec = [string, ComparisonMemberStatus] | [string, ComparisonMemberStatus, string];

function comparison(
	over: Partial<Omit<TrackerComparison, 'members'>> = {},
	members: MemberSpec[] = []
): TrackerComparison {
	const owner = over.owner ?? 'me';
	return {
		id: 'c1',
		scope: 'friend',
		name: 'Water',
		createdAt: '2026-08-01T00:00:00.000Z',
		...over,
		owner,
		members: members.map(([id, status, trackerId]) => ({
			user: user(id),
			status,
			role: id === owner ? ('owner' as const) : ('member' as const),
			joinedAt: '2026-08-01T00:00:00.000Z',
			trackerId,
			hasBound: !!trackerId
		}))
	};
}

describe('viewerRow / isPendingFor / isOwnedBy', () => {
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

	it('reads ownership off `owner`, not off a member row’s role', () => {
		expect(isOwnedBy(c, 'me')).toBe(true);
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

describe('seriesColors', () => {
	it('gives the viewer the accent and everyone else a distinct palette entry', () => {
		const colors = seriesColors(['me', 'sam', 'ada'], 'me');
		expect(colors.me).toBe('var(--primary)');
		expect(colors.sam).toBe(COMPARISON_PALETTE[0]);
		expect(colors.ada).toBe(COMPARISON_PALETTE[1]);
	});

	it('does not spend a palette slot on the viewer, wherever they sit in the order', () => {
		// The viewer in the middle must not push Ada off Sam's color — otherwise
		// the same person changes color between a friend page and a circle page.
		expect(seriesColors(['sam', 'me', 'ada'], 'me')).toEqual({
			sam: COMPARISON_PALETTE[0],
			me: 'var(--primary)',
			ada: COMPARISON_PALETTE[1]
		});
	});

	it('is positional only — the same ids in the same order always map the same', () => {
		const ids = ['sam', 'ada', 'ben'];
		expect(seriesColors(ids, 'me')).toEqual(seriesColors([...ids], 'me'));
	});

	it('assigns distinct colors up to the palette length, then wraps', () => {
		const ids = Array.from({ length: COMPARISON_PALETTE.length }, (_, i) => `u${i}`);
		const colors = seriesColors(ids, 'me');
		expect(new Set(Object.values(colors)).size).toBe(COMPARISON_PALETTE.length);
		const wrapped = seriesColors([...ids, 'extra'], 'me');
		expect(wrapped.extra).toBe(COMPARISON_PALETTE[0]);
	});

	it('handles a comparison the viewer is not in (a circle they only preview)', () => {
		const colors = seriesColors(['sam', 'ada'], 'me');
		expect(Object.values(colors)).not.toContain('var(--primary)');
	});
});
