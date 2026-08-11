/**
 * Pure, viewer-relative readings of a {@link MediaComparison}: whose row is
 * whose, who is in, which comparisons belong to a relationship or a title —
 * and, the part this module exists for, **what the viewer is allowed to be
 * shown of everybody else's position**.
 *
 * Kept OUT of `media-comparisons.svelte.ts` for the same reason
 * `comparison-view.ts` is kept out of `comparisons.svelte.ts`: this package's
 * vitest config deliberately bypasses the Svelte plugin because its unit tests
 * cover PURE modules, so a helper living beside `$state` cannot be imported by
 * a test at all. Splitting them is what makes the two rules below testable
 * rather than merely written down — see media-comparison-view.test.ts.
 *
 * ## The two rules this module enforces STRUCTURALLY
 *
 * `docs/WATCHING-TOGETHER.md` states both in prose and says plainly that the
 * wire shape cannot keep either. So they are kept here, in the one function
 * every surface builds its rows from ({@link memberRows}), by making the wrong
 * rendering unwritable rather than merely discouraged:
 *
 *  1. **Nobody is ahead or behind.** Rows come out in `comparison.members`
 *     order — the server's — and the array is `readonly`, so `.sort()` and
 *     `.reverse()` are type errors at every call site rather than a review
 *     comment. Nothing here returns a comparator, a rank, a leader or a
 *     difference, and no exported name is comparative.
 *  2. **A position past the viewer's own is revealed on ask, not at rest.**
 *     {@link MemberPosition} is a UNION whose covered branch carries no numbers
 *     **at all**, so a resting surface cannot print a spoiler it does not hold.
 *     The numbers arrive only when the viewer's own act adds that member to
 *     `revealed` and the rows are rebuilt — the ask, in code, mirroring the ask
 *     on screen.
 *
 * Those two reinforce each other, which is the point: you cannot sort members
 * by a `furthest` that is absent from most of the rows, and narrowing the union
 * to reach one forces the covered case to be handled in the same breath.
 */
import {
	isComparisonParticipant,
	isComparisonWatcher,
	type ComparisonMemberKind,
	type MediaCompanion,
	type MediaCompanionsResponse,
	type MediaComparison,
	type MediaComparisonMember,
	type MediaComparisonMemberProgress,
	type MediaKind
} from '@pendi/types';
import { DateFormatter, getLocalTimeZone, parseDate } from '@internationalized/date';
import { unitOf } from './components/goals/media-backlog.js';

// ── Whose row is whose ───────────────────────────────────────────────────────

/** The viewer's OWN member row — the only one carrying a `mediaId` or a
 *  meaningful `role`. */
export function viewerRow(c: MediaComparison, userId: string): MediaComparisonMember | undefined {
	return c.members.find((m) => m.user.id === userId);
}

/** The viewer has been offered this and has not answered yet. */
export function isPendingFor(c: MediaComparison, userId: string): boolean {
	return viewerRow(c, userId)?.status === 'pending';
}

/**
 * What the viewer was invited AS — the thing an accept form has to know BEFORE
 * it renders, because the two kinds accept differently: a participant names
 * their own copy of the title, a watcher names nothing.
 *
 * Read off the viewer's own member row, which a PENDING row already carries.
 * Somebody with no row at all was never offered anything and reads as
 * `participant`, the same answer an absent `kind` gives.
 */
export function invitedAs(c: MediaComparison, userId: string): ComparisonMemberKind {
	return isComparisonWatcher(viewerRow(c, userId)?.kind) ? 'watcher' : 'participant';
}

/**
 * The viewer is IN this and reading it without showing any of their own —
 * the one state from which binding their copy is an upgrade rather than a
 * repair.
 *
 * Not the same question as "has the viewer bound anything": an accepted
 * PARTICIPANT whose binding dangles has none either, and the two want opposite
 * surfaces. See {@link needsTheirCopy}.
 */
export function isWatchingOnly(c: MediaComparison, userId: string): boolean {
	const me = viewerRow(c, userId);
	return !!me && me.status === 'accepted' && isComparisonWatcher(me.kind);
}

/**
 * The viewer accepted as a participant and their row still points at nothing —
 * either mid-join, or a binding they broke by untracking the title and adding
 * it back, which mints a new row id and leaves the membership pointing at a
 * record that no longer exists.
 *
 * **The `kind` check is the whole point, and `!hasBound` alone is the bug it
 * exists to prevent.** A watcher's `hasBound` is false forever and means
 * nothing at all (see `MediaComparisonMember.hasBound`): reading it bare puts
 * an "add this to your playlist" prompt in front of somebody who asked for
 * none, on every surface, permanently.
 */
export function needsTheirCopy(c: MediaComparison, userId: string): boolean {
	const me = viewerRow(c, userId);
	return !!me && me.status === 'accepted' && isComparisonParticipant(me.kind) && !me.hasBound;
}

/**
 * Whether this viewer may act on the comparison — refresh the shared title or
 * art, invite, delete.
 *
 * **This is NOT `c.owner === userId`.** `c.owner` is the historical CREATOR and
 * is never reassigned, so it happily names somebody with no power over the row
 * at all; stewardship is `members[].role === 'owner'`, which the server
 * projects **only onto the requesting user's own row** and only while they are
 * the current steward. Gating on the creator field is wrong in both directions.
 * The full argument is in `comparison-view.ts`'s `isOwnedBy`, which this
 * mirrors deliberately — one rule, and the two features may not drift on it.
 */
export function isOwnedBy(c: MediaComparison, userId: string): boolean {
	return viewerRow(c, userId)?.role === 'owner';
}

/**
 * Who the viewer would be watching this with, named from the ACCEPTED members
 * rather than from `owner` — see the attribution warning above. Returns '' when
 * nobody else is in yet, which is a real state and not a gap to paper over.
 */
export function withWhomLabel(c: MediaComparison, currentUserId: string): string {
	const others = c.members
		.filter((m) => m.status === 'accepted' && m.user.id !== currentUserId)
		.map((m) => firstName(m.user.name));
	if (others.length === 0) return '';
	if (others.length === 1) return others[0];
	if (others.length === 2) return `${others[0]} and ${others[1]}`;
	return `${others[0]}, ${others[1]} and ${others.length - 2} other${
		others.length - 2 === 1 ? '' : 's'
	}`;
}

/** A person's first name, for the warm register the rest of the product uses. */
export function firstName(name: string): string {
	return name.trim().split(/\s+/)[0] || name;
}

/** Members who are in — watchers included, because a watcher who accepted is
 *  in. Never sorted: the server's order is the only order, because any order we
 *  chose here would be a ranking. */
export function joinedMembers(c: MediaComparison): MediaComparisonMember[] {
	return c.members.filter((m) => m.status === 'accepted');
}

/** Members invited who have not answered. They are not in yet; they are not
 *  late, and nobody is waiting on them. */
export function notInYet(c: MediaComparison): MediaComparisonMember[] {
	return c.members.filter((m) => m.status === 'pending');
}

// ── Which comparisons belong where ───────────────────────────────────────────

/** Every title shared with one friend — a friend-scope comparison carries no
 *  `audienceId` (its audience IS its member rows), so match on membership. */
export function withFriend(list: MediaComparison[], friendUserId: string): MediaComparison[] {
	return list.filter(
		(c) => c.scope === 'friend' && c.members.some((m) => m.user.id === friendUserId)
	);
}

/** Every title scoped to one circle. */
export function inCircle(list: MediaComparison[], circleId: string): MediaComparison[] {
	return list.filter((c) => c.scope === 'circle' && c.audienceId === circleId);
}

/** The offers waiting on the viewer. */
export function pendingFor(list: MediaComparison[], userId: string): MediaComparison[] {
	return list.filter((c) => isPendingFor(c, userId));
}

/**
 * Every comparison over ONE title — the pair `(provider, externalId)` and never
 * one half of it, because catalog ids collide freely between catalogs and
 * neither half is an identity on its own.
 */
export function forTitle(
	list: MediaComparison[],
	provider: string,
	externalId: string
): MediaComparison[] {
	return list.filter((c) => c.provider === provider && c.externalId === externalId);
}

// ── Where each person has got to ─────────────────────────────────────────────

/**
 * A position the viewer may read, with the numbers on it.
 *
 * `completedAt` is present **only on the viewer's own row**, and that is a
 * refusal rather than an omission: `docs/WATCHING-TOGETHER.md` forbids paying
 * anything out for finishing — "no colour, badge, check, confetti or completed
 * state visible to other members" — and the surest way to keep that is for a
 * finished state about somebody else to be unrepresentable. It also closes the
 * disclosure the doc names, since the mere PRESENCE of the field tells a viewer
 * three episodes in that this story is over and has an ending.
 */
export interface OpenPosition {
	covered: false;
	/**
	 * How many parts they have marked — the SIZE of their set, not its largest
	 * entry. `0` is a real value: bound, and has marked nothing yet.
	 */
	watched: number;
	/** The highest part they have marked — the spoiler frontier, and the actual
	 *  question two people watching together ask each other. ABSENT when they
	 *  have marked nothing, deliberately not 0. */
	furthest?: number;
	/**
	 * The run's length from THIS member's own row. Carried only when the viewer
	 * has a total of their own to read it beside, or has asked for this row:
	 * learning that the thing you are four chapters into runs to exactly twelve
	 * is a real disclosure, and it arrives from somebody else's snapshot.
	 *
	 * Two members may honestly disagree here — each row snapshotted the catalog
	 * when it was added — so a renderer must not treat a difference as an error
	 * or pick a winner.
	 */
	total?: number;
	/** Only ever the viewer's own. See the note on this interface. */
	completedAt?: string;
	/** The last local day they marked anything. Absent means no capture rows,
	 *  which is NOT "never watched". Nothing may count the days since. */
	lastWatchedDay?: string;
}

/**
 * A position the viewer has not asked to see — past where they are in the
 * story, and therefore carrying **no numbers at all**.
 *
 * That emptiness is the enforcement. A surface holding one of these cannot
 * print a spoiler, cannot order by it, and cannot leak it into an aria-label,
 * because the value is not in the object it was handed.
 */
export interface CoveredPosition {
	covered: true;
	/**
	 * Kept even here, because it is not a position and cannot spoil one: which
	 * day somebody last watched says nothing about WHERE they are. It is the
	 * whole of the warm reading the field exists for — whether the two of you
	 * are both still going — and covering it would take that away for no
	 * privacy gained.
	 */
	lastWatchedDay?: string;
}

export type MemberPosition = OpenPosition | CoveredPosition;

/**
 * One member of a comparison, joined to their position — the only shape any
 * surface in this feature draws a row from.
 */
export interface MediaMemberRow {
	member: MediaComparisonMember;
	/** The signed-in viewer's own row. */
	isViewer: boolean;
	/**
	 * Where they are, when there is anything at all to say.
	 *
	 * ABSENT is a third state and not an empty second one: a watcher, a pending
	 * invitee, a participant whose binding dangles, and a member the response
	 * simply did not carry all have no position, and a row with none must say
	 * nothing about numbers rather than say zero. Read `member.kind` and
	 * `member.status` for which of those it is — {@link absentReason} does it.
	 */
	position?: MemberPosition;
}

/**
 * Whether ONE member's position sits past the viewer's own — the spoiler
 * question, and the only thing that decides whether a row is covered.
 *
 * Deliberately NOT exported. It is a two-sided reading, and a two-sided reading
 * loose in the module is the seed of every "who is ahead" a reviewer would
 * later have to find: the moment it is callable from a component, it can be fed
 * two members instead of a member and the viewer. It is used here exactly once,
 * against `mine`, and never against another member.
 *
 * The clauses, in order:
 *
 *  - **No position of the viewer's own means the gate does not apply.** "Is
 *    this past where you are" is unanswerable without a where-you-are, and an
 *    unanswerable question does not default to yes. A WATCHER is the case that
 *    matters: their whole membership is the ask — they agreed to see how far
 *    the participants have got and put nothing of their own in — so covering
 *    every row would leave them a surface of lids and nothing else. The gate
 *    switches itself on the moment they bind their own copy and mark something,
 *    which is exactly when there is something of theirs to protect.
 *  - **Finishing is covered independently**, because it leaks along a different
 *    axis: a member who is done has a `watched` and a `total` that between them
 *    say the run is over and how long it was, whatever their `furthest` is.
 *  - **A member who has marked nothing spoils nobody**, and a viewer who has
 *    marked nothing is spoiled by everybody — `furthest` is absent in both
 *    cases and the two absences mean opposite things, which is why they are
 *    two clauses and not one comparison of possibly-undefined numbers.
 */
function pastViewer(
	theirs: MediaComparisonMemberProgress,
	mine: MediaComparisonMemberProgress | undefined
): boolean {
	if (!mine) return false;
	if (theirs.completedAt !== undefined && mine.completedAt === undefined) return true;
	if (theirs.furthest === undefined) return false;
	if (mine.furthest === undefined) return true;
	return theirs.furthest > mine.furthest;
}

/**
 * Every member of a comparison as a drawable row, in the server's own order,
 * with each position gated for spoilers.
 *
 * **The join is on `userId` and never by index.** `comparison.members` carries
 * everybody — watchers and pending invitees included — while `progress` carries
 * the bound accepted participants alone, so the two differ in length and in
 * order, and they are sorted by `joinedAt` with DIFFERENT tiebreakers (members
 * by display name, progress by user id). Two people who joined in the same
 * instant therefore sit in opposite orders in arrays of identical length, and
 * an index zip prints one person's name over another person's position. A
 * comparison is BORN in a state where the two differ.
 *
 * **The order out is `members`' order in, always.** Not sorted, not stably
 * re-sorted, not "grouped by whether they have started" — every one of those is
 * a ranking whichever direction it runs, and doing it here would be the same
 * act one layer up from the server declining to do it. The return type is
 * `readonly` so a caller cannot quietly finish the job with `.sort()`.
 *
 * A progress entry for somebody who is not in `members` is dropped rather than
 * appended: the viewer cannot see that member, so there is no name to put on
 * the row, and a row of numbers with nobody attached is worse than no row.
 *
 * @param revealed User ids the viewer has ASKED to see. Everything else past
 *   their own point comes back {@link CoveredPosition} — carrying no numbers,
 *   which is what makes the rule structural instead of remembered. Omit it for
 *   a resting surface.
 */
export function memberRows(
	c: MediaComparison,
	progress: readonly MediaComparisonMemberProgress[] | undefined,
	viewerUserId: string,
	revealed?: ReadonlySet<string>
): readonly MediaMemberRow[] {
	const byUser = new Map((progress ?? []).map((p) => [p.userId, p]));
	const mine = byUser.get(viewerUserId);
	// The viewer's own row is the only thing another row's `total` is read
	// beside, so it is what decides whether a run length is a disclosure at all.
	const knowsTotal = mine?.total !== undefined;

	return c.members.map((member): MediaMemberRow => {
		const isViewer = member.user.id === viewerUserId;
		const p = byUser.get(member.user.id);
		if (!p) return { member, isViewer };

		// Asked for, or their own — either way the whole of it.
		const asked = isViewer || (revealed?.has(member.user.id) ?? false);
		if (!asked && pastViewer(p, mine)) {
			return { member, isViewer, position: { covered: true, lastWatchedDay: p.lastWatchedDay } };
		}
		return {
			member,
			isViewer,
			position: {
				covered: false,
				watched: p.watched,
				furthest: p.furthest,
				// Never anybody else's: a completed state about another member is the
				// one thing this feature refuses to render at all.
				completedAt: isViewer ? p.completedAt : undefined,
				total: asked || knowsTotal ? p.total : undefined,
				lastWatchedDay: p.lastWatchedDay
			}
		};
	});
}

/**
 * Which rows the viewer could ask to see — the ids a "show everything" control
 * would pass to {@link memberRows}, and the answer to whether to offer one.
 *
 * Returns them in row order for the same reason the rows are in row order: it
 * is `members`' order, and nothing here re-sorts anything.
 */
export function coveredIds(rows: readonly MediaMemberRow[]): string[] {
	return rows.filter((r) => r.position?.covered === true).map((r) => r.member.user.id);
}

/**
 * Why a member has no position at all, as the phrase to render — or undefined
 * when the honest answer is to say nothing.
 *
 * **`kind` is read before `hasBound`, and that order is the whole function.**
 * A watcher's `hasBound` is false forever and carries no meaning: rendering
 * "not on their playlist yet" at them invents a wait nobody is in, and they are
 * doing something generous rather than something unfinished.
 *
 * The last case — accepted, a participant, bound, and still absent from
 * `progress` — is a real one (the payload is per-viewer) and gets no words.
 * Anything said there would be a claim about numbers nobody sent.
 */
export function absentReason(row: MediaMemberRow): string | undefined {
	const m = row.member;
	if (m.status === 'pending') return 'Not in yet';
	if (isComparisonWatcher(m.kind)) return 'Watching along';
	if (!m.hasBound) return row.isViewer ? 'Your copy isn’t linked' : 'Not on their playlist yet';
	return undefined;
}

// ── Finding out you are watching the same thing ──────────────────────────────

/**
 * What the "who else is watching this" surface has to do, as one value — so the
 * three states that are easy to confuse cannot be told apart differently by two
 * surfaces.
 *
 * The one worth naming is `closed`. When the viewer's own switch is off the
 * answer is empty **by construction** — the opt-in is symmetric and the server
 * looks the viewer's own row up in the same query — so asking at all would be a
 * request whose answer is known, and rendering "nobody yet" over it would blame
 * the emptiness on the viewer's friends instead of on the switch beside it.
 */
export type CompanionsState =
	| { kind: 'closed' }
	| { kind: 'loading' }
	| { kind: 'none' }
	| { kind: 'some'; companions: readonly MediaCompanion[] };

/**
 * Read the discovery answer, given the viewer's own consent for this title.
 *
 * **ABSENT AND `false` BOTH MEAN NO**, and absent is what every row written
 * before the switch existed says. A privacy switch fails closed; nothing
 * back-fills it, and nothing may read a missing value as consent — hence the
 * explicit `=== true` rather than a truthiness test, which would be the same
 * answer today and the wrong one the first time this is handed a string.
 *
 * **An unreachable server reads as `none`, not as an error.** Empty is the
 * ordinary answer here and the commonest one, so the surface that meets it
 * offers the switch warmly rather than reporting a failure — and in a mode with
 * no comparison backend there is genuinely nobody to find, which is the same
 * warm sentence for a different reason.
 */
export function companionsState(
	openToCompany: boolean | undefined,
	res: MediaCompanionsResponse | null | undefined
): CompanionsState {
	if (openToCompany !== true) return { kind: 'closed' };
	if (res === undefined) return { kind: 'loading' };
	if (res === null || res.companions.length === 0) return { kind: 'none' };
	return { kind: 'some', companions: res.companions };
}

// ── The words ────────────────────────────────────────────────────────────────

/**
 * What naming your own copy of a title actually shares — the consent sentence
 * of the whole feature.
 *
 * **One constant, because there are two doors into showing your progress and
 * they must not drift.** Creating a comparison names a row
 * (`CreateMediaComparisonRequest.mediaId`), and so does accepting one or
 * putting a copy in later (`AcceptMediaComparisonRequest` /
 * `BindMediaComparisonRequest`) — different surfaces, one disclosure. The
 * tracker comparison learned this the hard way and says so in
 * `tracker-pick-list.svelte`: a consent line that lives in four `description`
 * strings is a consent line that will one day be true in three of them.
 *
 * It describes what leaves the ACCOUNT, not what any one client draws. The
 * server sends `completedAt` to everybody in the comparison even though this
 * client renders a finished state for nobody but its owner, and a chat client
 * reads the same payload — so a sentence written to one rendering would be a
 * promise the wire does not keep.
 */
export const SHARES_ON_BINDING =
	"They'll see how far you've got in this one — how much you've marked, the furthest you've reached, whether you've finished, and the day you last watched. Nothing else from your playlist comes with it.";

/**
 * The long noun for one part of a run, for prose where the dense "Ep" reads as
 * an abbreviation dropped into a sentence.
 *
 * DERIVED from `unitOf` rather than partitioning `MediaKind` a second time, so
 * a kind added to one form cannot be missed by the other — two lists of kinds
 * agreeing on the day they are written is exactly how a manga ends up with
 * episodes in its screen-reader label and chapters on screen.
 */
export function partNoun(kind: MediaKind): 'episode' | 'chapter' {
	return unitOf(kind) === 'Ch' ? 'chapter' : 'episode';
}

/**
 * One open position, read out compactly: **the frontier first**, because "how
 * far are you" is the question this feature was asked for, then how much they
 * have marked.
 *
 * Both halves are load-bearing and neither implies the other — five marked
 * could be parts 1–5 or 1, 2, 3, 4 and 11, and the pair is what tells those
 * apart. The count takes a denominator only where one is on the row, which is
 * the viewer's own or one they asked for.
 *
 * Nothing here is relative to anybody. There is no other member in scope, and
 * that is on purpose: this function is given one position and can therefore
 * only describe one person.
 */
export function positionLine(p: OpenPosition, kind: MediaKind): string {
	if (p.furthest === undefined) return 'Nothing marked yet';
	const count = p.total === undefined ? `${p.watched} marked` : `${p.watched} of ${p.total}`;
	return `${unitOf(kind)} ${p.furthest} · ${count}`;
}

/**
 * The same row said out loud, in the same terms a sighted reader gets — one
 * function so the label and the text on screen cannot drift into two answers.
 *
 * The covered case names the reason rather than the number, which is the
 * courtesy in words: a screen-reader user is told there is something there and
 * how to ask for it, and is not read the spoiler the screen is deliberately
 * withholding.
 */
/**
 * The day somebody last marked something, as an ABSOLUTE date.
 *
 * **Absolute, and never "12 days ago".** `docs/WATCHING-TOGETHER.md` forbids
 * counting the days since — no chasing, no falling behind, no lapse — and a
 * relative phrase is that count wearing a friendlier face: "3 weeks ago" is a
 * verdict about somebody else's month, and it is a verdict this surface has no
 * business rendering about a person who is not even reading it. A date is the
 * warm reading the field exists for: whether the two of you are both still
 * going.
 *
 * `@internationalized/date` rather than `Date` arithmetic, per DESIGN.md, and
 * the same `'en'` formatter the rest of the app builds its short days with.
 */
export function lastWatchedLabel(day: string): string {
	return LAST_WATCHED_FMT.format(parseDate(day).toDate(getLocalTimeZone()));
}

const LAST_WATCHED_FMT = new DateFormatter('en', { month: 'short', day: 'numeric' });

export function positionAria(name: string, row: MediaMemberRow, kind: MediaKind): string {
	const absent = absentReason(row);
	if (absent) return `${name}: ${absent}`;
	const p = row.position;
	if (!p) return name;
	if (p.covered) return `Show how far ${name} has got. It is past where you are.`;
	if (p.furthest === undefined) return `${name}: nothing marked yet`;
	const noun = partNoun(kind);
	const count = p.total === undefined ? `${p.watched} marked` : `${p.watched} of ${p.total} marked`;
	return `${name}: ${noun} ${p.furthest}, ${count}`;
}
