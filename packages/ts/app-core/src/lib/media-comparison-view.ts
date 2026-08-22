/**
 * Pure, viewer-relative readings of a {@link MediaComparison}, and the spoiler
 * gate every surface in the feature draws its rows through —
 * `docs/WATCHING-TOGETHER.md` is the doc of record. Kept out of
 * `media-comparisons.svelte.ts` because this package's vitest config bypasses
 * the Svelte plugin, so a module built on runes needs `$state` stubbed before a
 * test can import it at all.
 *
 * Two rules the doc states in prose are kept STRUCTURALLY here, in
 * {@link memberRows}, because the wire shape cannot keep either:
 *
 *  1. **Nobody is ahead or behind.** Rows come out in `comparison.members`
 *     order and the array is `readonly`, so `.sort()` is a type error at every
 *     call site rather than a review comment.
 *  2. **A position past the viewer's own is revealed on ask, not at rest.**
 *     {@link MemberPosition} is a union whose covered branch carries no numbers
 *     at all, so a resting surface cannot print a spoiler it does not hold.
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

/** The viewer's OWN member row — the only one carrying a `mediaId` or a
 *  meaningful `role`. */
export function viewerRow(c: MediaComparison, userId: string): MediaComparisonMember | undefined {
	return c.members.find((m) => m.user.id === userId);
}

export function isPendingFor(c: MediaComparison, userId: string): boolean {
	return viewerRow(c, userId)?.status === 'pending';
}

/** What the viewer was invited AS — an accept form needs it before it renders,
 *  since a participant names their own copy of the title and a watcher names
 *  nothing. Somebody with no row was never offered anything and reads as
 *  `participant`, the same answer an absent `kind` gives. */
export function invitedAs(c: MediaComparison, userId: string): ComparisonMemberKind {
	return isComparisonWatcher(viewerRow(c, userId)?.kind) ? 'watcher' : 'participant';
}

export function isWatchingOnly(c: MediaComparison, userId: string): boolean {
	const me = viewerRow(c, userId);
	return !!me && me.status === 'accepted' && isComparisonWatcher(me.kind);
}

/**
 * The viewer accepted as a participant and their row still points at nothing.
 *
 * **Three causes, and repair copy may only name the one it can see.** Mid-join;
 * the copy was untracked and re-added, which mints a new row id there is
 * something to point AT; or it was untracked outright, leaving nothing on the
 * playlist to link and "link the one on your playlist" impossible to follow.
 *
 * The `kind` check is load-bearing: a watcher's `hasBound` is false forever (see
 * `MediaComparisonMember.hasBound`), so `!hasBound` alone puts an "add this to
 * your playlist" prompt in front of somebody who asked for none.
 */
export function needsTheirCopy(c: MediaComparison, userId: string): boolean {
	const me = viewerRow(c, userId);
	return !!me && me.status === 'accepted' && isComparisonParticipant(me.kind) && !me.hasBound;
}

/**
 * Whether this viewer may act on the comparison — refresh the shared title or
 * art, invite, delete.
 *
 * **Not `c.owner === userId`.** `owner` is the historical CREATOR; `role` is
 * STEWARDSHIP, projected onto the viewer's own row alone. The full argument is
 * in `comparison-view.ts`'s `isOwnedBy`, which this mirrors deliberately — one
 * rule, and the two features may not drift on it.
 */
export function isOwnedBy(c: MediaComparison, userId: string): boolean {
	return viewerRow(c, userId)?.role === 'owner';
}

/**
 * What this feature says when the thing an act was aimed at is GONE.
 *
 * Every surface branches on this before reaching for `errorMessage`: the API's
 * 404 detail (`"No such comparison"`) passes every test that reader applies, so
 * nothing about its SHAPE stops the types' vocabulary reaching a person —
 * "comparison" is a word this product never says out loud. One string, so a
 * toast cannot drift from the page it lands on a moment later.
 */
export const NOT_HERE_ANY_MORE = "This one isn't here any more.";

/**
 * Whether stepping out is a thing this viewer may actually do — the one place on
 * the client where `c.owner` is the RIGHT field to read, because the server
 * refuses the exit to the CREATOR alone.
 *
 * **Not {@link isOwnedBy}.** That reads the PROJECTED role, which moves to an
 * heir once a creator goes quiet, so gating the exit on it hides the door from
 * exactly the person the server does let leave. `comparison-view.ts`'s
 * `canStepOut` carries the full argument and this mirrors it deliberately.
 */
export function canStepOut(c: MediaComparison, userId: string): boolean {
	return c.owner !== userId;
}

/** Who the viewer would be watching this with, named from the ACCEPTED members.
 *  '' when nobody else is in yet — a real state, not a gap to paper over. */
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

export function firstName(name: string): string {
	return name.trim().split(/\s+/)[0] || name;
}

/** Members who are in, watchers included. Never sorted: the server's order is
 *  the only order, because any order chosen here would be a ranking. */
export function joinedMembers(c: MediaComparison): MediaComparisonMember[] {
	return c.members.filter((m) => m.status === 'accepted');
}

export function notInYet(c: MediaComparison): MediaComparisonMember[] {
	return c.members.filter((m) => m.status === 'pending');
}

/** Every title shared with one friend. Matched on MEMBERSHIP, not `audienceId`:
 *  a friend-scope comparison carries none, because its audience IS its member
 *  rows. */
export function withFriend(list: MediaComparison[], friendUserId: string): MediaComparison[] {
	return list.filter(
		(c) => c.scope === 'friend' && c.members.some((m) => m.user.id === friendUserId)
	);
}

export function inCircle(list: MediaComparison[], circleId: string): MediaComparison[] {
	return list.filter((c) => c.scope === 'circle' && c.audienceId === circleId);
}

export function pendingFor(list: MediaComparison[], userId: string): MediaComparison[] {
	return list.filter((c) => isPendingFor(c, userId));
}

/** Every comparison over ONE title — the pair `(provider, externalId)` and never
 *  one half of it, because catalog ids collide freely between catalogs. */
export function forTitle(
	list: MediaComparison[],
	provider: string,
	externalId: string
): MediaComparison[] {
	return list.filter((c) => c.provider === provider && c.externalId === externalId);
}

/** A position the viewer may read, with the numbers on it. */
export interface OpenPosition {
	covered: false;
	/** How many parts they have marked — the SIZE of their set, not its largest
	 *  entry. `0` is a real value: bound, and has marked nothing yet. */
	watched: number;
	/** The highest part they have marked — the spoiler frontier. ABSENT when they
	 *  have marked nothing, deliberately not 0. */
	furthest?: number;
	/**
	 * The run's length from THIS member's own row. Carried only when the viewer
	 * has a total of their own to read it beside, or has asked for this row:
	 * learning that the thing you are four chapters into runs to exactly twelve
	 * is a real disclosure.
	 *
	 * Two members may honestly disagree here — each row snapshotted the catalog
	 * when it was added — so a renderer must not treat a difference as an error
	 * or pick a winner.
	 */
	total?: number;
	/** Only ever the viewer's own: a finished state about somebody else is
	 *  unrepresentable, because its mere PRESENCE tells a viewer three episodes
	 *  in that the story has an ending. */
	completedAt?: string;
	/** The last local day they marked anything. Absent means no capture rows,
	 *  which is NOT "never watched". Nothing may count the days since. */
	lastWatchedDay?: string;
}

/**
 * Why a position is covered.
 *
 * **A fact about the VIEWER, not about the member whose row it sits on**, so it
 * is identical on every covered row in one rendering and discloses nothing.
 *
 *  - **`past`** — the viewer's own point is known and this member is beyond it.
 *  - **`unplaced`** — the viewer has a place in this story but nothing says
 *    where, so the gate assumes the very start and covers everything.
 */
export type CoverReason = 'past' | 'unplaced';

/**
 * A position the viewer has not asked to see, and therefore carrying **no
 * numbers at all**. That emptiness is the enforcement: a surface holding one
 * cannot print a spoiler, order by it, or leak it into an aria-label.
 */
export interface CoveredPosition {
	covered: true;
	reason: CoverReason;
	/** Kept even here, because which day somebody last watched says nothing about
	 *  WHERE they are — covering it would cost the warm reading the field exists
	 *  for and gain no privacy. */
	lastWatchedDay?: string;
}

export type MemberPosition = OpenPosition | CoveredPosition;

/** One member of a comparison joined to their position — the only shape any
 *  surface in this feature draws a row from. */
export interface MediaMemberRow {
	member: MediaComparisonMember;
	isViewer: boolean;
	/**
	 * ABSENT is a third state and not an empty second one: a watcher, a pending
	 * invitee, a participant whose binding dangles, and a member the response did
	 * not carry all have no position, and a row with none must say nothing about
	 * numbers rather than say zero. {@link absentReason} tells them apart.
	 */
	position?: MemberPosition;
}

/**
 * The viewer's own playlist row, reduced to what the spoiler gate needs.
 *
 * The gate protects the READER, and a reader can be somewhere in a story without
 * the COMPARISON knowing it: a watcher binds nothing, so no `progress` entry is
 * ever sent for them, and yet they may be three episodes in.
 */
export interface ViewerCopy {
	watchedEpisodes: number[];
	completedAt?: string;
	/** The run length their own row already knows, so a total they HAVE is not
	 *  withheld from them on somebody else's row. */
	total?: number;
}

/** Reduce a playlist row to {@link ViewerCopy} — one place that does it, so no
 *  two surfaces can feed the gate differently. */
export function viewerCopyOf(
	row:
		| { watchedEpisodes: number[]; completedAt?: string; meta?: { episodes?: number | null } }
		| undefined
): ViewerCopy | undefined {
	if (!row) return undefined;
	const eps = row.meta?.episodes;
	return {
		watchedEpisodes: row.watchedEpisodes,
		completedAt: row.completedAt,
		total: typeof eps === 'number' && eps > 0 ? eps : undefined
	};
}

/**
 * The viewer's own row read as a position, so the gate can measure against it.
 *
 * `furthest` is folded rather than `Math.max(...eps)`: a thousand-chapter manga
 * is a real playlist row, and spreading one into an argument list is how that
 * becomes a stack overflow on somebody's library.
 */
function localPoint(
	userId: string,
	copy: ViewerCopy | undefined
): MediaComparisonMemberProgress | undefined {
	if (!copy) return undefined;
	let furthest: number | undefined;
	for (const n of copy.watchedEpisodes) if (furthest === undefined || n > furthest) furthest = n;
	return {
		userId,
		watched: copy.watchedEpisodes.length,
		furthest,
		total: copy.total,
		completedAt: copy.completedAt
	};
}

/**
 * Whether the viewer has a place in this story at all — somebody the gate owes
 * protection even when nothing says where they are.
 *
 * An accepted participant is exactly that, so a per-viewer `progress` payload
 * that happens not to carry them must not become permission to spoil them.
 */
function viewerIsPlaced(c: MediaComparison, userId: string): boolean {
	const me = viewerRow(c, userId);
	return !!me && me.status === 'accepted' && isComparisonParticipant(me.kind);
}

/**
 * Whether ONE member's position sits past the viewer's own.
 *
 * **Deliberately not exported, and it takes a point rather than a membership.**
 * A two-sided reading loose in the module is the seed of every "who is ahead": a
 * component could feed it two members instead of a member and the viewer. It
 * runs against the viewer's own point exactly once, below.
 *
 * The clauses, in order:
 *
 *  - **Finishing is covered independently**, because it leaks along a different
 *    axis: `watched` and `total` between them say the run is over and how long
 *    it was, whatever `furthest` is.
 *  - **A member who has marked nothing spoils nobody**, and a viewer who has
 *    marked nothing is spoiled by everybody — `furthest` is absent in both cases
 *    and the two absences mean opposite things, which is why they are two
 *    clauses and not one comparison of possibly-undefined numbers.
 */
function pastViewer(
	theirs: MediaComparisonMemberProgress,
	mine: MediaComparisonMemberProgress
): boolean {
	if (theirs.completedAt !== undefined && mine.completedAt === undefined) return true;
	if (theirs.furthest === undefined) return false;
	if (mine.furthest === undefined) return true;
	return theirs.furthest > mine.furthest;
}

/**
 * Every member of a comparison as a drawable row, in the server's own order,
 * with each position gated for spoilers.
 *
 * **The join is on `userId` and never by index.** `members` carries everybody
 * while `progress` carries the bound accepted participants alone, and the two
 * are sorted by `joinedAt` with DIFFERENT tiebreakers (members by display name,
 * progress by user id) — so two people who joined in the same instant sit in
 * opposite orders in arrays of identical length, and an index zip prints one
 * person's name over another person's position.
 *
 * A progress entry for somebody absent from `members` is dropped rather than
 * appended: there is no name to put on the row.
 *
 * **BOTH halves of the spoiler gate are decided here** — a guard that two
 * components have to remember before they render is not a guard.
 *
 * @param opts.revealed User ids the viewer has ASKED to see.
 * @param opts.viewerCopy The viewer's own playlist row ({@link viewerCopyOf}).
 *   Pass it wherever it is available: it is what protects a WATCHER, who is
 *   never in `progress` and may still be three episodes in.
 */
export function memberRows(
	c: MediaComparison,
	progress: readonly MediaComparisonMemberProgress[] | undefined,
	viewerUserId: string,
	opts?: { revealed?: ReadonlySet<string>; viewerCopy?: ViewerCopy }
): readonly MediaMemberRow[] {
	const byUser = new Map((progress ?? []).map((p) => [p.userId, p]));

	// Where the viewer is, in falling order of authority: what the comparison
	// says, then their own playlist row, then — for somebody with a place nothing
	// can locate — the very start, which covers everything. Only a reader with no
	// place at all is ungated.
	const known = byUser.get(viewerUserId) ?? localPoint(viewerUserId, opts?.viewerCopy);
	const placed = viewerIsPlaced(c, viewerUserId);
	const mine = known ?? (placed ? { userId: viewerUserId, watched: 0 } : undefined);
	const reason: CoverReason = known ? 'past' : 'unplaced';

	// Read off the SAME point the frontier is, because two rules in one function
	// reading one absence in opposite directions is a defect waiting to happen.
	const knowsTotal = mine?.total !== undefined;

	return c.members.map((member): MediaMemberRow => {
		const isViewer = member.user.id === viewerUserId;
		const p = byUser.get(member.user.id);
		if (!p) return { member, isViewer };

		const asked = isViewer || (opts?.revealed?.has(member.user.id) ?? false);
		if (!asked && mine && pastViewer(p, mine)) {
			return {
				member,
				isViewer,
				position: { covered: true, reason, lastWatchedDay: p.lastWatchedDay }
			};
		}
		return {
			member,
			isViewer,
			position: {
				covered: false,
				watched: p.watched,
				furthest: p.furthest,
				completedAt: isViewer ? p.completedAt : undefined,
				total: asked || knowsTotal ? p.total : undefined,
				lastWatchedDay: p.lastWatchedDay
			}
		};
	});
}

/**
 * Whether the comparison's OWN answer already places the viewer — when it does,
 * a playlist that failed to load changes none of the gate's verdicts.
 *
 * Deliberately a reading over `progress` rather than over `members`: being IN
 * the comparison is not the same as being locatable in it.
 */
export function progressPlacesViewer(
	progress: readonly MediaComparisonMemberProgress[] | undefined,
	viewerUserId: string
): boolean {
	return (progress ?? []).some((p) => p.userId === viewerUserId);
}

/**
 * Whether the gate has what it needs to draw, as one value.
 *
 *  - **`ready`** — draw.
 *  - **`waiting`** — the playlist has not come back. Draw no positions: showing
 *    them now would flash every frontier and then hide them, which is the one
 *    failure a spoiler gate cannot recover from.
 *  - **`failed`** — it came back unable to say. Also draw no positions, but SAY
 *    so; a silent blank is indistinguishable from an empty comparison and leaves
 *    nothing to retry from.
 *
 * `settled` is why the store cannot answer this alone: `loaded` is set only on
 * success and `unavailable` only for a `ServerRequiredError`, so any other
 * rejection leaves both false and looks like still loading.
 */
export type PlaylistGate = 'ready' | 'waiting' | 'failed';

export function playlistGate(
	needsPlaylist: boolean,
	playlist: { loaded: boolean; unavailable: boolean; settled: boolean }
): PlaylistGate {
	// A mode with no playlist backend has answered: there is no copy of the
	// viewer's to protect, and never will be.
	if (!needsPlaylist || playlist.loaded || playlist.unavailable) return 'ready';
	return playlist.settled ? 'failed' : 'waiting';
}

/** Which rows the viewer could ask to see — the ids a "show everyone" control
 *  passes back to {@link memberRows}. In row order, because nothing here
 *  re-sorts anything. */
export function coveredIds(rows: readonly MediaMemberRow[]): string[] {
	return rows.filter((r) => r.position?.covered === true).map((r) => r.member.user.id);
}

/**
 * Why this rendering's covered rows are covered — undefined when none are.
 *
 * Single-valued because {@link CoverReason} is a fact about the VIEWER, so
 * reading the first covered row reads all of them. It decides the words on the
 * lid and whether to offer the one-tap reveal — which is for `unplaced` alone,
 * since for a reader whose own point IS known, per-row is the courtesy and a
 * "show me everything" beside it would just be the lid with an extra step.
 */
export function coverReason(rows: readonly MediaMemberRow[]): CoverReason | undefined {
	for (const r of rows) if (r.position?.covered === true) return r.position.reason;
	return undefined;
}

/**
 * Why a member has no position at all, as the phrase to render — or undefined
 * when the honest answer is to say nothing.
 *
 * **`kind` is read before `hasBound`, and that order is the whole function.** A
 * watcher's `hasBound` is false forever, so "not on their playlist yet" at them
 * invents a wait nobody is in.
 *
 * The last case — accepted, a participant, bound, and still absent from
 * `progress` — is real (the payload is per-viewer) and gets no words: anything
 * said there would be a claim about numbers nobody sent.
 */
export function absentReason(row: MediaMemberRow): string | undefined {
	const m = row.member;
	if (m.status === 'pending') return 'Not in yet';
	// "Following along", not "watching along": every button in this feature says
	// follow, and inside a section already titled "Watching together" a second
	// watching-word carries no distinguishing information.
	if (isComparisonWatcher(m.kind)) return 'Following along';
	if (!m.hasBound) return row.isViewer ? 'Your copy isn’t linked' : 'Not on their playlist yet';
	return undefined;
}

/**
 * What the "who else is watching this" surface has to do, as one value.
 *
 * The one worth naming is `closed`. When the viewer's own switch is off the
 * answer is empty **by construction** — the opt-in is symmetric — so asking at
 * all would be a request whose answer is known, and "nobody yet" over it would
 * blame the emptiness on the viewer's friends instead of on the switch beside
 * it.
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
 * before the switch existed says — hence `=== true` rather than a truthiness
 * test, which is the same answer today and the wrong one the first time this is
 * handed a string.
 *
 * **An unreachable server reads as `none`, not as an error.** Empty is the
 * ordinary answer here, so the surface that meets it offers the switch warmly
 * rather than reporting a failure.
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

/**
 * What naming your own copy of a title actually shares — the consent sentence of
 * the whole feature.
 *
 * **One constant, because there are two doors into showing your progress and
 * they must not drift**: creating a comparison names a row, and so does
 * accepting one or binding a copy later. It describes what leaves the ACCOUNT,
 * not what any one client draws — the server sends `completedAt` to everybody in
 * the comparison even though this client renders a finished state for nobody but
 * its owner, so a sentence written to this rendering would be a promise the wire
 * does not keep.
 */
export const SHARES_ON_BINDING =
	"They'll see how far you've got in this one — how much you've marked, the furthest you've reached, whether you've finished, and the day you last watched. Nothing else from your playlist comes with it.";

/**
 * The long noun for one part of a run, for prose where the dense "Ep" reads as
 * an abbreviation dropped into a sentence.
 *
 * DERIVED from `unitOf` rather than partitioning `MediaKind` a second time, so a
 * kind added to one form cannot be missed by the other.
 */
export function partNoun(kind: MediaKind): 'episode' | 'chapter' {
	return unitOf(kind) === 'Ch' ? 'chapter' : 'episode';
}

/**
 * One open position, read out compactly: **the frontier first**, because "how
 * far are you" is the question this feature was asked for.
 *
 * Neither half implies the other — five marked could be parts 1–5 or 1, 2, 3, 4
 * and 11 — and nothing here is relative to anybody, because the function is
 * given one position and can therefore only describe one person.
 */
export function positionLine(p: OpenPosition, kind: MediaKind): string {
	if (p.furthest === undefined) return 'Nothing marked yet';
	const count = p.total === undefined ? `${p.watched} marked` : `${p.watched} of ${p.total}`;
	return `${unitOf(kind)} ${p.furthest} · ${count}`;
}

/**
 * The day somebody last marked something, as an ABSOLUTE date.
 *
 * **Absolute, and never "12 days ago".** `docs/WATCHING-TOGETHER.md` forbids
 * counting the days since, and a relative phrase is that count wearing a
 * friendlier face: "3 weeks ago" is a verdict about somebody else's month.
 */
export function lastWatchedLabel(
	day: string,
	currentYear: number = new Date().getFullYear()
): string {
	const d = parseDate(day);
	const fmt = d.year === currentYear ? LAST_WATCHED_FMT : LAST_WATCHED_FMT_YEAR;
	return fmt.format(d.toDate(getLocalTimeZone()));
}

const LAST_WATCHED_FMT = new DateFormatter('en', { month: 'short', day: 'numeric' });
/** The field has no lower bound in time, and "Aug 3" for a day in a previous
 *  year reads as recent — the one thing an absolute date was chosen to avoid. */
const LAST_WATCHED_FMT_YEAR = new DateFormatter('en', {
	month: 'short',
	day: 'numeric',
	year: 'numeric'
});

/** The words on a lid. Two, because a reader with no point of their own has no
 *  "spot" for anything to be past. */
export function coverLabel(reason: CoverReason): string {
	return reason === 'past' ? 'Past your spot' : 'Show how far';
}

/** The same row said out loud — one function with {@link positionLine}'s terms,
 *  so the label and the text on screen cannot drift. The covered case names the
 *  reason rather than the number: a screen-reader user is told there is
 *  something there and how to ask for it, not read the withheld spoiler. */
export function positionAria(name: string, row: MediaMemberRow, kind: MediaKind): string {
	const absent = absentReason(row);
	if (absent) return `${name}: ${absent}`;
	const p = row.position;
	if (!p) return name;
	if (p.covered) {
		return p.reason === 'past'
			? `Show how far ${name} has got. It is past where you are.`
			: `Show how far ${name} has got. It is hidden so nothing gets spoiled.`;
	}
	if (p.furthest === undefined) return `${name}: nothing marked yet`;
	const noun = partNoun(kind);
	const count = p.total === undefined ? `${p.watched} marked` : `${p.watched} of ${p.total} marked`;
	return `${name}: ${noun} ${p.furthest}, ${count}`;
}
