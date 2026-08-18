import { describe, expect, it } from 'vitest';
import type {
	MediaComparison,
	MediaComparisonMember,
	MediaComparisonMemberProgress
} from '@pendi/types';
import {
	absentReason,
	canStepOut,
	companionsState,
	coverLabel,
	coverReason,
	coveredIds,
	forTitle,
	invitedAs,
	isOwnedBy,
	isPendingFor,
	isWatchingOnly,
	lastWatchedLabel,
	memberRows,
	needsTheirCopy,
	partNoun,
	playlistGate,
	positionAria,
	positionLine,
	progressPlacesViewer,
	viewerCopyOf,
	withFriend,
	withWhomLabel,
	type MediaMemberRow,
	type OpenPosition
} from './media-comparison-view.js';
import { unitOf } from './components/goals/media-backlog.js';

/**
 * Watching one title together, from the reading side.
 *
 * `docs/WATCHING-TOGETHER.md` states two rules and says in as many words that
 * the wire shape cannot keep either: the server sends honest numbers to
 * everyone who consented, and the client decides what to say out loud. This
 * file is where those two stop being prose.
 *
 *  1. **Nobody is ahead or behind.** Rows come out in the server's member
 *     order, and the shape refuses the fields and the operations a ranking
 *     would need.
 *  2. **A position past the viewer's own is revealed on ask, not at rest** —
 *     and the covered branch carries no numbers AT ALL, which is what makes a
 *     resting spoiler unwritable rather than merely discouraged.
 *
 * The fixtures deliberately put the two arrays in DIFFERENT orders and
 * DIFFERENT lengths, because equal-and-aligned is the one shape that would let
 * an index zip pass.
 */

// ── Fixtures ─────────────────────────────────────────────────────────────────

const user = (id: string, name: string) => ({ id, name, email: `${id}@example.com` });

function member(
	id: string,
	name: string,
	over: Partial<MediaComparisonMember> = {}
): MediaComparisonMember {
	return {
		user: user(id, name),
		status: 'accepted',
		kind: 'participant',
		role: 'member',
		joinedAt: '2026-08-01T00:00:00.000Z',
		hasBound: true,
		...over
	};
}

function comparison(
	members: MediaComparisonMember[],
	over: Partial<MediaComparison> = {}
): MediaComparison {
	return {
		id: 'mc1',
		scope: 'friend',
		owner: 'u1',
		mediaKind: 'anime',
		provider: 'anilist',
		externalId: '1',
		title: 'Frieren',
		createdAt: '2026-08-01T00:00:00.000Z',
		members,
		...over
	};
}

const progress = (
	userId: string,
	over: Partial<MediaComparisonMemberProgress> = {}
): MediaComparisonMemberProgress => ({ userId, watched: 0, ...over });

/** Narrow to the open branch in a test, loudly. A test that silently skipped
 *  its assertions because a row came back covered would prove nothing. */
function open(row: MediaMemberRow | undefined): OpenPosition {
	expect(row?.position, 'expected a position on this row').toBeDefined();
	expect(row!.position!.covered, 'expected this row to be OPEN').toBe(false);
	return row!.position as OpenPosition;
}

// ── 1. Nobody is ahead or behind ─────────────────────────────────────────────

describe('the ranking refusal', () => {
	/**
	 * The load-bearing one. `progress` arrives ordered by `joinedAt` and MUST NOT
	 * be re-ordered by position — sorting it by `furthest` or `watched` is a
	 * ranking whichever direction it runs, and doing it client-side is the same
	 * act one layer up. So the rows come out in `members`' order whatever order
	 * the numbers arrive in.
	 */
	it('emits rows in the server’s member order, whatever order progress arrives in', () => {
		const c = comparison([member('u1', 'Sam'), member('u2', 'Alex'), member('u3', 'Robin')]);
		// Ascending by furthest, descending by furthest, and the server's own —
		// three orders, one answer.
		const ascending = [
			progress('u1', { watched: 1, furthest: 1 }),
			progress('u2', { watched: 5, furthest: 5 }),
			progress('u3', { watched: 9, furthest: 9 })
		];
		const orders = [
			ascending,
			[...ascending].reverse(),
			[ascending[1], ascending[2], ascending[0]]
		];
		for (const p of orders) {
			// A viewer past everybody, so nothing is covered and the numbers are all
			// visible — the state in which a leaderboard would be easiest to build.
			const rows = memberRows(c, p, 'u1', { revealed: new Set(['u2', 'u3']) });
			expect(rows.map((r) => r.member.user.id)).toEqual(['u1', 'u2', 'u3']);
		}
	});

	/**
	 * A compile-time guarantee, not a runtime one, and it is checked by
	 * `pnpm --filter @pendi/app-core check` rather than by vitest: `readonly
	 * MediaMemberRow[]` is a `ReadonlyArray`, which has no `sort` and no
	 * `reverse`. If the return type is ever widened to a mutable array these
	 * `@ts-expect-error`s become "unused" and the type check FAILS — so the
	 * guard cannot rot silently in either direction.
	 */
	it('refuses in-place ordering at the type level', () => {
		const rows = memberRows(comparison([member('u1', 'Sam')]), [progress('u1')], 'u1');
		// @ts-expect-error — sorting members by anything is a ranking; ReadonlyArray has no sort.
		expect(() => rows.sort()).toBeTypeOf('function');
		// @ts-expect-error — reversing is a ranking too, just the other way up.
		expect(() => rows.reverse()).toBeTypeOf('function');
	});

	/**
	 * The same field-name sweep the entity itself carries in
	 * `@pendi/types`' media-comparison.test.ts, applied one layer up — because
	 * the type is only half the defence. A view model is exactly where somebody
	 * being helpful would add `aheadBy`, and it would pass every test in the
	 * package.
	 */
	it('puts no ranking or relative field on a row or a position', () => {
		const c = comparison([member('u1', 'Sam'), member('u2', 'Alex')]);
		const rows = memberRows(
			c,
			[progress('u1', { watched: 3, furthest: 3 }), progress('u2', { watched: 9, furthest: 9 })],
			'u1',
			{ revealed: new Set(['u2']) }
		);
		const banned = [
			'rank',
			'ranking',
			'place',
			'placement',
			'position',
			'standing',
			'score',
			'aheadBy',
			'behindBy',
			'isAhead',
			'isBehind',
			'ahead',
			'behind',
			'lead',
			'gap',
			'delta',
			'percent',
			'percentage',
			'winner',
			'isFirst',
			'first',
			'fastest',
			'streak'
		];
		// `position` is a legitimate key on the ROW (it names one person's place in
		// a story, which is the whole feature) and would be a verdict on the
		// POSITION, so the two shapes are swept with different lists.
		for (const row of rows) {
			for (const field of banned.filter((f) => f !== 'position')) {
				expect(field in row, `MediaMemberRow.${field} would rank people`).toBe(false);
			}
			const p = row.position;
			expect(p).toBeDefined();
			for (const field of banned) {
				expect(field in p!, `MemberPosition.${field} would rank people`).toBe(false);
			}
			const comparative =
				/rank|place|standing|score|ahead|behind|lead|percent|winner|fastest|streak|versus|compared/i;
			const offenders = Object.keys(p!).filter((k) => comparative.test(k));
			expect(
				offenders,
				`these read as comparisons between members: ${offenders.join(', ')}`
			).toEqual([]);
		}
	});

	/**
	 * The module's own surface, swept the same way. A ranking does not have to be
	 * a FIELD — an exported `leaderOf` or `aheadOfViewer` would let every
	 * component build one while the row shape stayed spotless.
	 */
	it('exports no comparative reading', async () => {
		const mod = await import('./media-comparison-view.js');
		const comparative =
			/rank|leader|podium|winner|fastest|ahead|behind|versus|compare(?!.*View)|sortBy|orderBy|daysSince|sinceDays|lapse|idle|stale|inactive/i;
		const offenders = Object.keys(mod).filter((k) => comparative.test(k));
		expect(
			offenders,
			`these would let a caller rank members or count days since: ${offenders.join(', ')}`
		).toEqual([]);
	});
});

// ── 2. The join ──────────────────────────────────────────────────────────────

describe('members are joined to progress on userId, never by index', () => {
	/**
	 * The trap the doc spells out: both arrays are ordered by `joinedAt`, but
	 * with DIFFERENT tiebreakers — members by display name, progress by user id —
	 * so two people who joined in the same instant sit in opposite orders in
	 * arrays of IDENTICAL LENGTH. An index zip then prints one person's name over
	 * another person's position, and nothing about the lengths gives it away.
	 */
	it('gives each member their OWN numbers when the two arrays are equal-length and opposite', () => {
		const c = comparison([member('u2', 'Alex'), member('u1', 'Sam')]);
		const rows = memberRows(
			c,
			// Ordered by user id, as the server orders progress — the reverse of the
			// member order above, which is by name.
			[progress('u1', { watched: 3, furthest: 3 }), progress('u2', { watched: 9, furthest: 9 })],
			'u2'
		);
		expect(rows.map((r) => r.member.user.id)).toEqual(['u2', 'u1']);
		expect(open(rows[0]).furthest).toBe(9); // Alex's own
		expect(open(rows[1]).furthest).toBe(3); // Sam's own
	});

	it('leaves a member with no progress entry without a position at all', () => {
		// A comparison is BORN in this state: one accepted creator, one pending
		// invitee. Absent is a THIRD state, not an empty second one.
		const c = comparison([
			member('u1', 'Sam'),
			member('u2', 'Alex', { status: 'pending', hasBound: false })
		]);
		const rows = memberRows(c, [progress('u1', { watched: 3, furthest: 3 })], 'u1');
		expect(rows).toHaveLength(2);
		expect(rows[1].position).toBeUndefined();
		expect(absentReason(rows[1])).toBe('Not in yet');
	});

	it('drops a progress entry for somebody who is not a visible member', () => {
		// Per-viewer both ways: a member hidden by a block is absent from
		// `members`, and a row of numbers with no name on it is worse than no row.
		const c = comparison([member('u1', 'Sam')]);
		const rows = memberRows(c, [progress('u1'), progress('ghost', { watched: 40 })], 'u1');
		expect(rows).toHaveLength(1);
		expect(rows[0].member.user.id).toBe('u1');
	});

	it('handles a progress array that is missing entirely', () => {
		const c = comparison([member('u1', 'Sam')]);
		expect(memberRows(c, undefined, 'u1')[0].position).toBeUndefined();
	});
});

describe('absentReason reads kind before hasBound', () => {
	/**
	 * A watcher's `hasBound` is false forever and means neither "not started" nor
	 * "not on their playlist" — they bound nothing because there was never
	 * anything for them to bind. Reading the flag bare puts an "add this" prompt
	 * in front of somebody who asked for none, permanently.
	 */
	it('says a watcher is following along, never that they are missing a copy', () => {
		const c = comparison([member('u2', 'Alex', { kind: 'watcher', hasBound: false })]);
		const rows = memberRows(c, [], 'u1');
		// One word for one thing: every button in this feature says "follow", and
		// a second watching-word inside a section titled "Watching together"
		// distinguishes nothing.
		expect(absentReason(rows[0])).toBe('Following along');
	});

	it('says a participant with a dangling binding is not on their playlist yet', () => {
		const c = comparison([member('u2', 'Alex', { hasBound: false })]);
		expect(absentReason(memberRows(c, [], 'u1')[0])).toBe('Not on their playlist yet');
	});

	it('says nothing about a bound participant the response simply did not carry', () => {
		// The payload is per-viewer. Anything said here would be a claim about
		// numbers nobody sent.
		const c = comparison([member('u2', 'Alex')]);
		expect(absentReason(memberRows(c, [], 'u1')[0])).toBeUndefined();
	});
});

// ── 3. The spoiler rule ──────────────────────────────────────────────────────

describe('a position past the viewer’s own is revealed on ask, not at rest', () => {
	const twoPeople = comparison([member('u1', 'Sam'), member('u2', 'Alex')]);

	/** The whole enforcement, asserted as an absence: a covered position holds no
	 *  number, so no surface can print one, order by one, or leak one into an
	 *  aria-label. */
	it('covers a further-in member and carries NO numbers on the covered row', () => {
		const rows = memberRows(
			twoPeople,
			[progress('u1', { watched: 3, furthest: 3 }), progress('u2', { watched: 11, furthest: 11 })],
			'u1'
		);
		const theirs = rows[1].position!;
		expect(theirs.covered).toBe(true);
		for (const field of ['watched', 'furthest', 'total', 'completedAt']) {
			expect(field in theirs, `a covered position must not carry ${field}`).toBe(false);
		}
		expect(coveredIds(rows)).toEqual(['u2']);
	});

	it('shows a member at or behind the viewer in full', () => {
		const rows = memberRows(
			twoPeople,
			[progress('u1', { watched: 11, furthest: 11 }), progress('u2', { watched: 3, furthest: 3 })],
			'u1'
		);
		expect(open(rows[1]).furthest).toBe(3);
		// Exactly level is not past: there is nothing left to protect.
		const level = memberRows(
			twoPeople,
			[progress('u1', { watched: 5, furthest: 5 }), progress('u2', { watched: 5, furthest: 5 })],
			'u1'
		);
		expect(open(level[1]).furthest).toBe(5);
		expect(coveredIds(level)).toEqual([]);
	});

	it('never covers the viewer’s own row', () => {
		// You cannot spoil yourself, and a lid over your own number is nonsense.
		const rows = memberRows(
			twoPeople,
			[progress('u1', { watched: 11, furthest: 11, completedAt: '2026-08-09T00:00:00.000Z' })],
			'u1'
		);
		expect(open(rows[0]).furthest).toBe(11);
		expect(open(rows[0]).completedAt).toBe('2026-08-09T00:00:00.000Z');
	});

	it('opens exactly the rows the viewer asked for, and no others', () => {
		const c = comparison([member('u1', 'Sam'), member('u2', 'Alex'), member('u3', 'Robin')]);
		const p = [
			progress('u1', { watched: 3, furthest: 3 }),
			progress('u2', { watched: 11, furthest: 11 }),
			progress('u3', { watched: 9, furthest: 9 })
		];
		expect(coveredIds(memberRows(c, p, 'u1'))).toEqual(['u2', 'u3']);
		const asked = memberRows(c, p, 'u1', { revealed: new Set(['u2']) });
		expect(open(asked[1]).furthest).toBe(11);
		expect(coveredIds(asked)).toEqual(['u3']);
	});

	/**
	 * The viewer at the very start. `furthest` is ABSENT for them and absent for
	 * somebody who has marked nothing, and the two absences mean opposite things
	 * — which is why they are two clauses and not one comparison of
	 * possibly-undefined numbers.
	 */
	it('covers everybody who has marked anything when the viewer has not', () => {
		const c = comparison([member('u1', 'Sam'), member('u2', 'Alex'), member('u3', 'Robin')]);
		const rows = memberRows(
			c,
			[
				progress('u1', { watched: 0 }),
				progress('u2', { watched: 1, furthest: 1 }),
				progress('u3', { watched: 0 })
			],
			'u1'
		);
		expect(coveredIds(rows)).toEqual(['u2']);
		// Somebody who has also marked nothing spoils nobody, so nothing is hidden.
		expect(open(rows[2]).watched).toBe(0);
	});

	/**
	 * **The gate protects the READER, and it fails CLOSED.**
	 *
	 * A watcher binds nothing, so no `progress` entry is ever sent for them — and
	 * they may still be three episodes in. Consent to RECEIVE is settled once, at
	 * accept; whether a number is shown AT REST is a different question asked on
	 * every viewing, and answering the second with the first is what an earlier
	 * cut of this did. Their own playlist row is the honest answer to "where are
	 * you", and every surface already holds it.
	 */
	it('places a watcher from their own playlist row', () => {
		const c = comparison([
			member('u1', 'Sam'),
			member('u9', 'Wren', { kind: 'watcher', hasBound: false })
		]);
		const p = [progress('u1', { watched: 11, furthest: 11 })];
		const rows = memberRows(c, p, 'u9', {
			viewerCopy: { watchedEpisodes: [1, 2, 3] }
		});
		expect(coveredIds(rows)).toEqual(['u1']);
		expect(coverReason(rows)).toBe('past');
		// Caught up, and the same watcher sees it plainly.
		const caughtUp = memberRows(c, p, 'u9', {
			viewerCopy: { watchedEpisodes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }
		});
		expect(open(caughtUp[0]).furthest).toBe(11);
	});

	/**
	 * The one reader the gate genuinely cannot owe anything: no entry in the
	 * comparison, no row on their own playlist, and no place in the story — a
	 * watcher who does not track this title at all. There is nothing of theirs to
	 * protect, so there is no friction to impose.
	 */
	it('leaves a reader with no place in the story ungated', () => {
		const c = comparison([
			member('u1', 'Sam'),
			member('u9', 'Wren', { kind: 'watcher', hasBound: false })
		]);
		const rows = memberRows(c, [progress('u1', { watched: 11, furthest: 11 })], 'u9');
		expect(open(rows[0]).furthest).toBe(11);
		expect(coveredIds(rows)).toEqual([]);
		expect(coverReason(rows)).toBeUndefined();
	});

	/**
	 * The half that used to rest on two templates remembering to compute a
	 * `needsMe` before they rendered. An ACCEPTED PARTICIPANT with `hasBound`
	 * true whom the per-viewer payload happens not to carry has a place in this
	 * story; absence of data about them is not permission to spoil them.
	 */
	it('fails closed for an accepted participant the payload did not carry', () => {
		const c = comparison([member('u1', 'Sam'), member('u2', 'Alex')]);
		const rows = memberRows(c, [progress('u2', { watched: 11, furthest: 11 })], 'u1');
		expect(coveredIds(rows)).toEqual(['u2']);
		expect(coverReason(rows)).toBe('unplaced');
		// And a member who has marked nothing still spoils nobody, so nothing is
		// covered that had nothing to hide.
		const quiet = memberRows(c, [progress('u2', { watched: 0 })], 'u1');
		expect(coveredIds(quiet)).toEqual([]);
	});

	it('does not guard a pending invitee, who has no place yet', () => {
		const c = comparison([
			member('u1', 'Sam'),
			member('u2', 'Alex', { status: 'pending', hasBound: false })
		]);
		const rows = memberRows(c, [progress('u1', { watched: 11, furthest: 11 })], 'u2');
		expect(open(rows[0]).furthest).toBe(11);
	});

	/** The comparison's own answer outranks the local row: the server knows what
	 *  this member is actually showing, and the playlist row is the fallback. */
	it('prefers the comparison’s own answer to the playlist row', () => {
		const c = comparison([member('u1', 'Sam'), member('u2', 'Alex')]);
		const rows = memberRows(
			c,
			[progress('u1', { watched: 11, furthest: 11 }), progress('u2', { watched: 5, furthest: 5 })],
			'u1',
			{ viewerCopy: { watchedEpisodes: [1] } }
		);
		// Placed at 11 by the comparison, so Alex at 5 is not covered — the local
		// row's single episode is ignored.
		expect(open(rows[1]).furthest).toBe(5);
	});

	/**
	 * The reason is a fact about the VIEWER, so it is the same on every covered
	 * row — which is what makes it safe to put on a shape whose whole purpose is
	 * to carry nothing about the member it describes.
	 */
	it('gives every covered row in one rendering the same reason', () => {
		const c = comparison([member('u1', 'Sam'), member('u2', 'Alex'), member('u3', 'Robin')]);
		const rows = memberRows(
			c,
			[progress('u2', { watched: 11, furthest: 11 }), progress('u3', { watched: 4, furthest: 4 })],
			'u1'
		);
		const reasons = rows
			.map((r) => r.position)
			.filter((p) => p?.covered === true)
			.map((p) => (p as { reason: string }).reason);
		expect(reasons).toHaveLength(2);
		expect(new Set(reasons).size).toBe(1);
		expect(coverReason(rows)).toBe('unplaced');
	});

	/**
	 * Which readings need the playlist at all. The gate only reaches for it when
	 * the comparison cannot place the viewer itself — so an outage on an
	 * unrelated request must not blank a surface that already had its answer.
	 */
	it('knows when the comparison can place the viewer without the playlist', () => {
		const p = [progress('u1', { watched: 3, furthest: 3 })];
		expect(progressPlacesViewer(p, 'u1')).toBe(true);
		// A watcher is never in `progress`; nor is a participant this per-viewer
		// payload did not carry. Both need the playlist.
		expect(progressPlacesViewer(p, 'u9')).toBe(false);
		expect(progressPlacesViewer(undefined, 'u1')).toBe(false);
		expect(progressPlacesViewer([], 'u1')).toBe(false);
	});

	/**
	 * The three states, and why they are three.
	 *
	 * `loaded` is set only on success and `unavailable` only for a
	 * `ServerRequiredError` — the local/embedded adapters' own error — so every
	 * other rejection (offline, a 5xx, a blip on any one of three requests
	 * sharing a `Promise.all`) leaves both false. With two states that was
	 * indistinguishable from "still loading" and the surface blanked silently,
	 * for the rest of the session, with nothing to retry from.
	 */
	describe('playlistGate', () => {
		const s = (
			over: Partial<{ loaded: boolean; unavailable: boolean; settled: boolean }> = {}
		) => ({
			loaded: false,
			unavailable: false,
			settled: false,
			...over
		});

		it('is ready without the playlist when the comparison placed the viewer', () => {
			// An outage on an unrelated request must not blank a surface that
			// already had its answer.
			expect(playlistGate(false, s())).toBe('ready');
			expect(playlistGate(false, s({ settled: true }))).toBe('ready');
		});

		it('waits while the playlist is still in flight', () => {
			expect(playlistGate(true, s())).toBe('waiting');
		});

		it('is ready once the playlist answers, either way it can answer', () => {
			expect(playlistGate(true, s({ loaded: true, settled: true }))).toBe('ready');
			// A mode with no playlist backend HAS answered: there is no copy of the
			// viewer's to protect, and never will be.
			expect(playlistGate(true, s({ unavailable: true, settled: true }))).toBe('ready');
		});

		it('reports failure when it settled without an answer', () => {
			// The state that used to be indistinguishable from `waiting`.
			expect(playlistGate(true, s({ settled: true }))).toBe('failed');
		});

		it('never reports ready on a failure, which is the fail-closed direction', () => {
			for (const settled of [false, true]) {
				expect(playlistGate(true, s({ settled }))).not.toBe('ready');
			}
		});
	});

	it('says different words for a reader it could place and one it could not', () => {
		// "Past your spot" cannot be said to somebody who has no spot.
		expect(coverLabel('past')).toBe('Past your spot');
		expect(coverLabel('unplaced')).toBe('Show how far');
		expect(coverLabel('past')).not.toBe(coverLabel('unplaced'));
	});

	/** `furthest: 0` is a real episode — an ep 0, a prologue chapter — so it must
	 *  not read as "marked nothing" on either side of the gate. */
	it('treats a furthest of 0 as a real place in the story', () => {
		const rows = memberRows(
			twoPeople,
			[progress('u1', { watched: 1, furthest: 0 }), progress('u2', { watched: 2, furthest: 1 })],
			'u1'
		);
		expect(rows[1].position!.covered).toBe(true);
		const other = memberRows(
			twoPeople,
			[progress('u1', { watched: 2, furthest: 1 }), progress('u2', { watched: 1, furthest: 0 })],
			'u1'
		);
		expect(open(other[1]).furthest).toBe(0);
	});
});

describe('finishing is never paid out, and never leaked', () => {
	const twoPeople = comparison([member('u1', 'Sam'), member('u2', 'Alex')]);

	/**
	 * "No colour, badge, check, confetti or completed state visible to other
	 * members." The surest way to keep that is for a finished state ABOUT
	 * SOMEBODY ELSE to be unrepresentable, so it is stripped from every row but
	 * the viewer's own — asked for or not.
	 */
	it('strips completedAt from everybody else’s row, covered or asked for', () => {
		const p = [
			progress('u1', { watched: 12, furthest: 12 }),
			progress('u2', { watched: 12, furthest: 12, completedAt: '2026-08-09T00:00:00.000Z' })
		];
		// At rest the whole position is withheld, so the field is not even a key.
		expect('completedAt' in memberRows(twoPeople, p, 'u1')[1].position!).toBe(false);
		// And asking for the position does NOT buy a completed state about
		// somebody else: the reveal is a spoiler courtesy, not a way through the
		// refusal to pay anything out for finishing.
		expect(
			open(memberRows(twoPeople, p, 'u1', { revealed: new Set(['u2']) })[1]).completedAt
		).toBeUndefined();
	});

	/**
	 * It still covers the row, because completion leaks along a DIFFERENT axis
	 * from `furthest`: a member who is done has a `watched` and a `total` that
	 * between them say the run is over and how long it was. Here their frontier
	 * is level with the viewer's, so the numeric clause alone would show it.
	 */
	it('covers a finisher’s numbers from a viewer who has not finished', () => {
		const rows = memberRows(
			twoPeople,
			[
				progress('u1', { watched: 12, furthest: 12 }),
				progress('u2', { watched: 12, furthest: 12, completedAt: '2026-08-09T00:00:00.000Z' })
			],
			'u1'
		);
		expect(rows[1].position!.covered).toBe(true);
	});

	it('shows a finisher’s numbers to a viewer who has also finished', () => {
		const rows = memberRows(
			twoPeople,
			[
				progress('u1', { watched: 12, furthest: 12, completedAt: '2026-08-01T00:00:00.000Z' }),
				progress('u2', { watched: 12, furthest: 12, completedAt: '2026-08-09T00:00:00.000Z' })
			],
			'u1'
		);
		expect(open(rows[1]).watched).toBe(12);
		// Still no completed state about the other person — the refusal is
		// unconditional, and only the disclosure gate depended on the viewer.
		expect(open(rows[1]).completedAt).toBeUndefined();
	});
});

describe('total is a disclosure of its own', () => {
	const twoPeople = comparison([member('u1', 'Sam'), member('u2', 'Alex')]);

	it('withholds a run length the viewer’s own row does not carry', () => {
		// Learning that the thing you are three episodes into runs to exactly
		// twelve is a real disclosure, and it arrives from somebody else's
		// snapshot rather than from the catalog.
		const rows = memberRows(
			twoPeople,
			[
				progress('u1', { watched: 3, furthest: 3 }),
				progress('u2', { watched: 1, furthest: 1, total: 12 })
			],
			'u1'
		);
		expect(open(rows[1]).total).toBeUndefined();
		expect(open(rows[1]).watched).toBe(1);
	});

	it('shows it once the viewer has a run length of their own', () => {
		const rows = memberRows(
			twoPeople,
			[
				progress('u1', { watched: 3, furthest: 3, total: 12 }),
				progress('u2', { watched: 1, furthest: 1, total: 13 })
			],
			'u1'
		);
		// Per member, and two members may honestly disagree — each row snapshotted
		// the catalog when it was added, so a season announced since moves only the
		// newer one. Nothing here picks a winner or calls the difference an error.
		expect(open(rows[0]).total).toBe(12);
		expect(open(rows[1]).total).toBe(13);
	});

	it('shows it on a row the viewer asked to see', () => {
		const rows = memberRows(
			twoPeople,
			[
				progress('u1', { watched: 3, furthest: 3 }),
				progress('u2', { watched: 9, furthest: 9, total: 12 })
			],
			'u1',
			{ revealed: new Set(['u2']) }
		);
		expect(open(rows[1]).total).toBe(12);
	});
});

describe('lastWatchedDay survives the cover, and is never a lapse', () => {
	/**
	 * It is not a position and cannot spoil one — which day somebody last watched
	 * says nothing about WHERE they are — and it is the whole of the warm reading
	 * the field exists for: whether the two of you are both still going.
	 */
	it('is carried on a covered row', () => {
		const rows = memberRows(
			comparison([member('u1', 'Sam'), member('u2', 'Alex')]),
			[
				progress('u1', { watched: 3, furthest: 3 }),
				progress('u2', { watched: 11, furthest: 11, lastWatchedDay: '2026-08-08' })
			],
			'u1'
		);
		const p = rows[1].position!;
		expect(p.covered).toBe(true);
		expect(p.lastWatchedDay).toBe('2026-08-08');
	});

	/** Absolute, and never "12 days ago": nothing built on this field may count
	 *  the days since, chase, or turn "when did you last watch" into something to
	 *  fall behind on. */
	it('reads as a date and mentions no elapsed time', () => {
		// The year is passed rather than read off the clock, so this asserts the
		// same thing on every day it ever runs.
		const label = lastWatchedLabel('2026-08-08', 2026);
		expect(label).toBe('Aug 8');
		expect(label).not.toMatch(/ago|day|week|month|since/i);
	});

	/**
	 * The field has no lower bound in time — a title somebody drifted away from
	 * fourteen months ago is an ordinary row — and a bare "Aug 3" for a day in a
	 * previous year reads as recent, which is the one thing an absolute date was
	 * chosen to avoid. Adding the year keeps it absolute and still counts nothing.
	 */
	it('carries the year outside the current one, and still counts nothing', () => {
		const label = lastWatchedLabel('2025-08-03', 2026);
		expect(label).toBe('Aug 3, 2025');
		expect(label).not.toMatch(/ago|since|month|year(?!$)/i);
	});
});

describe('viewerCopyOf — one reading of a playlist row', () => {
	it('carries the marks, the completion and a known run length', () => {
		expect(
			viewerCopyOf({
				watchedEpisodes: [1, 2, 3],
				completedAt: '2026-08-09T00:00:00.000Z',
				meta: { episodes: 12 }
			})
		).toEqual({
			watchedEpisodes: [1, 2, 3],
			completedAt: '2026-08-09T00:00:00.000Z',
			total: 12
		});
	});

	it('treats an absent or zero episode count as no run length', () => {
		// Absent means "not known", never 0 and never "they are done".
		expect(viewerCopyOf({ watchedEpisodes: [] })?.total).toBeUndefined();
		expect(viewerCopyOf({ watchedEpisodes: [], meta: { episodes: 0 } })?.total).toBeUndefined();
		expect(viewerCopyOf({ watchedEpisodes: [], meta: { episodes: null } })?.total).toBeUndefined();
	});

	it('is undefined for somebody who does not track the title', () => {
		expect(viewerCopyOf(undefined)).toBeUndefined();
	});

	/** A run length the viewer's own row already knows is not a disclosure, so
	 *  it stops being withheld from somebody else's row. */
	it('unlocks other members’ totals once the viewer’s own row knows one', () => {
		const c = comparison([member('u1', 'Sam'), member('u2', 'Alex')]);
		const p = [progress('u2', { watched: 1, furthest: 1, total: 12 })];
		expect(open(memberRows(c, p, 'u1', { viewerCopy: { watchedEpisodes: [1, 2] } })[1]).total).toBe(
			undefined
		);
		expect(
			open(memberRows(c, p, 'u1', { viewerCopy: { watchedEpisodes: [1, 2], total: 12 } })[1]).total
		).toBe(12);
	});

	/** A thousand-chapter manga is an ordinary playlist row; spreading one into
	 *  `Math.max(...)` is how that becomes a stack overflow on someone's library. */
	it('places a viewer with a very long playlist row', () => {
		const c = comparison([member('u1', 'Sam'), member('u2', 'Alex')]);
		const many = Array.from({ length: 200_000 }, (_, i) => i + 1);
		const rows = memberRows(c, [progress('u2', { watched: 3, furthest: 3 })], 'u1', {
			viewerCopy: { watchedEpisodes: many }
		});
		expect(open(rows[1]).furthest).toBe(3);
	});
});

// ── The words ────────────────────────────────────────────────────────────────

describe('the reading of one position', () => {
	it('leads with the frontier, because that is the question', () => {
		expect(positionLine({ covered: false, watched: 6, furthest: 11, total: 12 }, 'anime')).toBe(
			'Ep 11 · 6 of 12'
		);
	});

	it('says the count plainly when no run length is disclosable', () => {
		expect(positionLine({ covered: false, watched: 6, furthest: 11 }, 'anime')).toBe(
			'Ep 11 · 6 marked'
		);
	});

	it('keeps watched and furthest apart, because neither implies the other', () => {
		// Five marked could be parts 1–5 or 1, 2, 3, 4 and 11 — a reading that
		// collapsed them into one number would lose exactly the sparse-set fact the
		// pair exists to carry.
		const gappy = positionLine({ covered: false, watched: 5, furthest: 11 }, 'anime');
		const solid = positionLine({ covered: false, watched: 5, furthest: 5 }, 'anime');
		expect(gappy).not.toBe(solid);
	});

	it('says nothing marked yet rather than zero', () => {
		expect(positionLine({ covered: false, watched: 0 }, 'anime')).toBe('Nothing marked yet');
	});

	it('speaks the medium’s own noun', () => {
		expect(positionLine({ covered: false, watched: 2, furthest: 112 }, 'manga')).toMatch(/^Ch 112/);
		expect(partNoun('manga')).toBe('chapter');
		expect(partNoun('anime')).toBe('episode');
	});

	/** Derived from `unitOf` rather than partitioning `MediaKind` a second time,
	 *  so a kind added to one form cannot be missed by the other. */
	it('agrees with the short form on every kind', () => {
		for (const kind of ['anime', 'tv', 'manga', 'webtoon', 'fiction', 'book', 'game'] as const) {
			expect(partNoun(kind) === 'chapter').toBe(unitOf(kind) === 'Ch');
		}
	});
});

describe('what a row says out loud', () => {
	const rows = (viewerId: string) =>
		memberRows(
			comparison([member('u1', 'Sam'), member('u2', 'Alex')]),
			[progress('u1', { watched: 3, furthest: 3 }), progress('u2', { watched: 11, furthest: 11 })],
			viewerId
		);

	it('never reads a covered number aloud — it names the reason and the way to ask', () => {
		const label = positionAria('Alex', rows('u1')[1], 'anime');
		expect(label).toBe('Show how far Alex has got. It is past where you are.');
		expect(label).not.toMatch(/11/);
	});

	it('says the same numbers a sighted reader gets', () => {
		const label = positionAria('Sam', rows('u2')[0], 'anime');
		expect(label).toBe('Sam: episode 3, 3 marked');
	});

	it('carries the absent reason rather than inventing numbers', () => {
		const c = comparison([member('u2', 'Alex', { kind: 'watcher', hasBound: false })]);
		expect(positionAria('Alex', memberRows(c, [], 'u1')[0], 'anime')).toBe('Alex: Following along');
	});
});

// ── Finding each other ───────────────────────────────────────────────────────

describe('the companions surface', () => {
	const res = (companions: Array<{ user: ReturnType<typeof user>; comparisonId?: string }>) => ({
		provider: 'anilist',
		externalId: '1',
		companions
	});

	/**
	 * ABSENT AND `false` BOTH MEAN NO, and absent is what every row written
	 * before the switch existed says. A privacy switch fails closed.
	 */
	it('asks nothing at all while the viewer’s own switch is off', () => {
		expect(companionsState(undefined, res([])).kind).toBe('closed');
		expect(companionsState(false, res([{ user: user('u2', 'Alex') }])).kind).toBe('closed');
	});

	it('treats an empty answer as ordinary — it is the commonest one', () => {
		// The opt-in is symmetric, so nobody having turned it on for this title is
		// the normal state. A surface meeting it offers the switch, warmly; it does
		// not report a failure.
		expect(companionsState(true, res([])).kind).toBe('none');
	});

	it('reads an unreachable backend as nobody, not as an error', () => {
		expect(companionsState(true, null).kind).toBe('none');
	});

	it('distinguishes loading from empty', () => {
		expect(companionsState(true, undefined).kind).toBe('loading');
	});

	it('hands back the companions when there are some', () => {
		const state = companionsState(true, res([{ user: user('u2', 'Alex'), comparisonId: 'mc1' }]));
		expect(state.kind).toBe('some');
		expect(state.kind === 'some' && state.companions[0].comparisonId).toBe('mc1');
	});
});

// ── Whose row is whose ───────────────────────────────────────────────────────

describe('the viewer-relative readings', () => {
	it('reads stewardship off the viewer’s own row and never off owner', () => {
		// `owner` is the historical CREATOR and is never reassigned, so it happily
		// names somebody with no power over the row at all.
		const c = comparison([member('u1', 'Sam'), member('u2', 'Alex', { role: 'owner' })], {
			owner: 'u1'
		});
		expect(isOwnedBy(c, 'u1')).toBe(false);
		expect(isOwnedBy(c, 'u2')).toBe(true);
	});

	/**
	 * The OTHER question about those same two fields, and it has to answer the
	 * opposite way for the same person.
	 *
	 * The server refuses the exit to the CREATOR alone — the persisted member
	 * row's role, written at create and never reassigned — and tells them to end
	 * it instead. So the page reads `c.owner`, and never `isOwnedBy` above, which
	 * is stewardship and moves. Until this predicate existed the page offered
	 * "Step out" to everybody and the creator got a button that could only fail.
	 */
	it('offers stepping out to a member, and never to the creator', () => {
		const c = comparison([member('u1', 'Sam'), member('u2', 'Alex')], { owner: 'u1' });
		expect(canStepOut(c, 'u1')).toBe(false);
		expect(canStepOut(c, 'u2')).toBe(true);
	});

	/**
	 * **THE HEIR, and the whole reason this is not `isOwnedBy`.** Alex inherited
	 * stewardship when the creator went quiet, so the server projects
	 * `role: 'owner'` onto their row — but the exit is refused by the PERSISTED
	 * creator's role, which is still the ghost's. Gating the door on stewardship
	 * would shut it on the one person who never asked to look after this, and
	 * corner them into "end it or stay forever". The two predicates disagree
	 * here, and that is exactly right.
	 */
	it('lets an HEIR steward step out, whom the server does let leave', () => {
		const c = comparison([member('u2', 'Alex', { role: 'owner' })], { owner: 'ghost' });
		expect(isOwnedBy(c, 'u2')).toBe(true);
		expect(canStepOut(c, 'u2')).toBe(true);
	});

	it('knows what a pending invitee was offered before they answer', () => {
		const c = comparison([
			member('u2', 'Alex', { status: 'pending', kind: 'watcher', hasBound: false })
		]);
		expect(isPendingFor(c, 'u2')).toBe(true);
		expect(invitedAs(c, 'u2')).toBe('watcher');
		// Somebody with no row was never offered anything, and reads as the same
		// answer an absent kind gives.
		expect(invitedAs(c, 'nobody')).toBe('participant');
	});

	it('tells watching-only apart from a dangling binding', () => {
		const watching = comparison([member('u1', 'Sam', { kind: 'watcher', hasBound: false })]);
		expect(isWatchingOnly(watching, 'u1')).toBe(true);
		expect(needsTheirCopy(watching, 'u1')).toBe(false);

		const dangling = comparison([member('u1', 'Sam', { hasBound: false })]);
		expect(isWatchingOnly(dangling, 'u1')).toBe(false);
		expect(needsTheirCopy(dangling, 'u1')).toBe(true);
	});

	it('names the people it is with from membership, never from owner', () => {
		const c = comparison([member('u1', 'Sam'), member('u2', 'Alex Ray')], { owner: 'gone' });
		expect(withWhomLabel(c, 'u1')).toBe('Alex');
		// Nobody else in yet is a real state — a pending offer whose inviter has
		// since stepped out — and not a gap to paper over with "Someone".
		expect(withWhomLabel(comparison([member('u1', 'Sam')]), 'u1')).toBe('');
	});

	it('matches a friend-scope comparison on membership, since it stores no audienceId', () => {
		const c = comparison([member('u1', 'Sam'), member('u2', 'Alex')]);
		expect(withFriend([c], 'u2')).toEqual([c]);
		expect(withFriend([c], 'u3')).toEqual([]);
	});

	it('identifies a title by the pair, never by one half of it', () => {
		// Catalog ids collide freely between catalogs, so neither half is an
		// identity on its own.
		const a = comparison([member('u1', 'Sam')]);
		const b = comparison([member('u1', 'Sam')], { id: 'mc2', provider: 'other', externalId: '1' });
		expect(forTitle([a, b], 'anilist', '1')).toEqual([a]);
		expect(forTitle([a, b], 'anilist', '2')).toEqual([]);
	});
});
