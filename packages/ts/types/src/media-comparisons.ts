// One title watched together: the comparison, its members, and where each of
// them has got to.

import { z } from "zod";
import {
  ComparisonMemberKind,
  ComparisonMemberStatus,
  ComparisonRole,
  ComparisonScope,
} from "./comparisons.js";
import { MediaKind } from "./media-catalog.js";
import { PublicUser } from "./social.js";

// ── Media comparisons: one title, watched together ───────────────────────────
//
// Two people who turn out to be watching the same show can agree to see how far
// the other has got. A comparison names ONE TITLE — identified the way the
// playlist identifies it, by `(provider, externalId)` — and each PARTICIPANT
// binds their OWN `tracked_media` row for that title. WATCHERS bind nothing and
// only read. The design is argued in docs/WATCHING-TOGETHER.md.
//
// **The consent machinery is not a parallel copy of the tracker comparison's —
// it IS the tracker comparison's**, imported above rather than restated:
// {@link ComparisonScope}, {@link ComparisonMemberStatus},
// {@link ComparisonMemberKind} and {@link ComparisonRole} are the same four
// axes with the same four meanings, and `isComparisonParticipant` /
// `isComparisonWatcher` (comparisons.ts) are the mandatory readers of the third
// here exactly as they are there. A second enum spelling "participant | watcher"
// for media would be the pollution AI.md warns about, and would let the two
// features drift apart on a question they must always answer identically.
//
// **The four rules those types carry hold here word for word, and are NOT
// restated below.** They are in comparisons.ts's own header, directly above the
// enums this file imports, and copying them here would be the same duplication
// the enums themselves refuse — three copies of one rule is three places for it
// to drift, and the import list above already names where it lives. Read that
// header, then this file for what differs.
//
// What is genuinely DIFFERENT from a tracker comparison, and why the rest of
// this file exists: two members' trackers are unrelated records that merely
// share a name, so a tracker comparison can only hold a name and let each
// participant point at whatever they like. Here the two members' rows are two
// rows for the SAME title, and the playlist already guarantees it —
// `tracked_media_unique` is UNIQUE on `(user, provider, externalId)`, so each
// person has at most one. The identity can therefore live on the COMPARISON,
// and a member's binding is a pointer into their own library rather than a
// choice of subject.

/**
 * One member, as the VIEWER is allowed to see them — a per-viewer projection,
 * not the stored row, and the same projection rules as
 * {@link import("./comparisons.js").ComparisonMember}: `mediaId` and `role` are
 * confined to the viewer's own row, `kind` is expressly NOT and must not become
 * so, and WHICH ROWS appear is per-viewer too (a member hidden by a block, or
 * whose own consent has lapsed, is absent entirely, and nobody is told which of
 * the two it was).
 */
export const MediaComparisonMember = z.object({
  user: PublicUser,
  status: ComparisonMemberStatus,
  /**
   * Whether this member shows their progress or only reads others' — see
   * {@link ComparisonMemberKind}, which is the SAME enum the tracker comparison
   * uses.
   *
   * **Unlike `mediaId` and `role`, this is NOT confined to the viewer's own row,
   * and it must not be:** anyone whose progress is in this comparison is owed
   * the knowledge of who receives it.
   *
   * DEFAULTED rather than optional, so a payload from an API that predates a
   * kind parses to `participant` and no reader is left with an absent case. On
   * the STORED row the same field is optional, since nothing parses it on the
   * way out of the database — that is what `isComparisonParticipant` is for, and
   * `kind === "participant"` is the wrong test there.
   */
  kind: ComparisonMemberKind.default("participant"),
  /**
   * Whether the VIEWER may act — see {@link ComparisonRole}. `owner` appears
   * **only on the viewer's own row**, and only when they are the current
   * steward, so this is never a fact about the person this row describes.
   */
  role: ComparisonRole,
  /** When they were invited (pending) or accepted — the row's own age. */
  joinedAt: z.iso.datetime(),
  /**
   * Which of the viewer's OWN `tracked_media` rows is bound — **populated ONLY
   * on the viewer's own row**, and absent on everybody else's. Another member's
   * media id addresses a record in their private playlist, and handing it out
   * would turn a shared title into a handle on the library behind it.
   *
   * The viewer needs their own to render "this is your copy" and to repair a
   * binding they broke by untracking and re-adding the title; nobody needs
   * anyone else's, and the identity everybody legitimately shares is on the
   * comparison.
   */
  mediaId: z.string().optional(),
  /**
   * Whether this member has bound their copy at all — here the difference
   * between "Sam has not started" and "Sam does not have this on their playlist
   * yet", which is the part other members legitimately need.
   *
   * **Read `kind` first.** For a WATCHER this is always false and means neither:
   * they bound nothing because there was never anything for them to bind, and
   * "hasn't added this yet" invents a wait nobody is in.
   */
  hasBound: z.boolean(),
});
export type MediaComparisonMember = z.infer<typeof MediaComparisonMember>;

/**
 * A title two people (or a circle) agreed to watch together, members embedded —
 * the same shape {@link import("./comparisons.js").TrackerComparison} uses, so
 * the list and the detail view are one payload.
 *
 * **The subject is the TITLE, and `provider` + `externalId` are the whole of its
 * identity** — the same pair the playlist keys on. `title`, `imageUrl` and `url`
 * are a DISPLAY SNAPSHOT taken from the creator's own row at creation, not part
 * of the identity: two members' rows can legitimately disagree about a title's
 * wording and will usually disagree about its art, so the comparison carries one
 * neutral answer that everybody sees, exactly as `TrackerComparison.name` does.
 *
 * `members` carries EVERYBODY, watchers included, so it is never SHORTER than
 * {@link MediaComparisonProgressResponse.progress} — and equal length is never
 * permission to zip the two. See that field.
 */
export const MediaComparison = z.object({
  id: z.string(),
  scope: ComparisonScope,
  /**
   * The audience this comparison is scoped to, read through `scope`: a CIRCLE
   * id when `scope` is "circle", and ABSENT for "friend", whose audience is
   * exactly its member rows. One field for every kind.
   */
  audienceId: z.string().optional(),
  /**
   * User id of whoever CREATED it. Historical, never reassigned, and identical
   * whoever is asking.
   *
   * **It is NOT who may act on the comparison, so never gate Edit, Invite or
   * Delete on `owner === signedInUser`** — those are the viewer's own member
   * row's `role === 'owner'` (see {@link ComparisonRole}). **LEAVE is the lone
   * exception and inverts it:** the creator is refused (they delete instead), so
   * that button reads this field and not `role`. Same rule, same reasons, and
   * the same exception, as the tracker comparison's `owner`, which argues both.
   */
  owner: z.string(),
  /**
   * What MEDIUM the title is — anime, book, game… Named `mediaKind` rather than
   * `kind` on purpose, and this is the one place this file departs from its
   * source shapes' spelling.
   *
   * `TrackedMedia.kind` is this field, and {@link MediaComparisonMember}'s
   * `kind` is participant-or-watcher; both are correct in their own file, and
   * putting them a dot apart in ONE feature is how a service that spreads a
   * comparison row and a member row into one object silently turns an anime into
   * a watcher, with nothing for a type checker to catch (both are strings, and
   * `"manga"` is a perfectly good unknown enum value until something filters on
   * it). Naming the axis costs one word and removes the collision entirely.
   */
  mediaKind: MediaKind,
  /**
   * Which catalog answered for this title, and its id there — TOGETHER the
   * identity, never separately. A `provider` is a free string here because that
   * is what it is everywhere in media-catalog.ts (`TrackedMedia`,
   * `MediaSearchResult`, `MediaRelease`); narrowing it to an enum in this one
   * file would let a comparison reject an id the row it was copied from accepts.
   * Provider-agnostic in the sense AI.md means: a new catalog is a new VALUE,
   * and nothing here or in the row branches on which one it is.
   */
  provider: z.string(),
  externalId: z.string(),
  /**
   * The shared display title, snapshotted from the creator's bound row. Not the
   * identity — `(provider, externalId)` is — so a member whose own row says
   * something slightly different is not in a different comparison, and a steward
   * refreshing this ({@link UpdateMediaComparisonRequest}) changes what everyone
   * READS and nothing about what is being compared.
   *
   * Unbounded like `TrackedMedia.title`, deliberately: a max here that the row
   * does not have would reject a legitimate provider title at the moment
   * somebody tried to correct a stale one.
   */
  title: z.string().min(1),
  /**
   * Shared cover art, snapshotted at creation. ABSENT means the comparison has
   * none and a client should fall back to whatever the VIEWER'S OWN row shows.
   *
   * **This is provider art only, and the write path must keep it that way.** A
   * member's custom cover is a `library_item` they own, linked through
   * `TrackedMedia.coverItemId` and resolved into `imageUrl` at the wire layer —
   * so copying a RESOLVED wire row's `imageUrl` in here would publish one
   * person's private library asset to everybody in the comparison. Snapshot the
   * STORED `tracked_media.imageUrl` column, never the resolved one.
   */
  imageUrl: z.string().optional(),
  /** The catalog page for the title, snapshotted the same way — the door for a
   *  member who was invited and does not track this yet. Absent when the
   *  creator's row had none. */
  url: z.string().optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime().optional(),
  members: z.array(MediaComparisonMember),
});
export type MediaComparison = z.infer<typeof MediaComparison>;

/**
 * Start watching a title with somebody, binding your own copy in the same act —
 * a comparison whose creator is not tracking the title does not exist, so the
 * two are one request. Also the shape a manual form and any future LLM tool both
 * fill, field for field.
 *
 * **The subject is DERIVED from `mediaId`, and deliberately not restated
 * here.** The server reads `mediaKind`, `provider`, `externalId`, `title`,
 * `imageUrl` and `url` off the caller's own bound row. A request that carried
 * both the row id and the identity would have two sources for one fact and no
 * way to be right when they disagreed — and the row is the authoritative one,
 * since it is what the caller is actually offering to share.
 *
 * **What `audienceId` means is decided by `scope`, and the SERVICE checks it
 * with a `BadRequestException` — not a `.refine()` here**, which would make
 * `.omit()`/`.partial()` throw at module evaluation, take the API down at
 * import, and stay invisible to `tsc` (see AI.md). The rule:
 *
 *  - `scope: "circle"` → a circle id the caller belongs to. Every accepted
 *    member is invited EXCEPT anyone on either side of a block with the caller
 *    (suppressing the push alone would still land the invitation ROW). The skip
 *    is symmetric and silent, so nothing here answers "do these two have a
 *    block".
 *  - `scope: "friend"` → the invited person's user id; they must be an ACCEPTED
 *    friend, and only they are invited.
 */
export const CreateMediaComparisonRequest = z.object({
  scope: ComparisonScope,
  /** Who this is with — a circle id or a friend's user id, read through
   *  `scope`. Never both, and never a second field. */
  audienceId: z.string(),
  /**
   * The creator's OWN `tracked_media` id, and the whole of what says which title
   * this is about. Rejected if it belongs to anybody else.
   *
   * **Naming it here shares how far through the title you are** — the count, the
   * furthest point you have marked, whether you finished and when you last
   * watched (see {@link MediaComparisonMemberProgress}) — with everybody
   * invited, for as long as the comparison lives. A create form is the first
   * place anybody meets that, so it is the first place that should say so. What
   * never crosses is the rest of the playlist: this one row, and nothing else in
   * the library it sits in.
   */
  mediaId: z.string(),
  /**
   * What the people being INVITED join as — see {@link ComparisonMemberKind}.
   * ABSENT means participant. One kind per invitation, since an invitation is
   * one act; invite again with
   * {@link import("./comparisons.js").InviteToComparisonRequest} to mix them.
   *
   * It does NOT apply to the CREATOR, who is always a participant, so no
   * comparison can exist with nobody having agreed to be seen — and
   * `inviteAs: "watcher"` is exactly the "let me follow along behind you" case.
   *
   * OPTIONAL rather than defaulted, like the tracker comparison's: the service
   * is its only reader, at the one moment it writes the invited rows, so there is
   * no filter anywhere a missing value could silently fall out of.
   */
  inviteAs: ComparisonMemberKind.optional(),
});
export type CreateMediaComparisonRequest = z.infer<
  typeof CreateMediaComparisonRequest
>;

/**
 * Refresh the shared DISPLAY of the title — the current STEWARD only, enforced
 * server-side. A client offers the form from its OWN member row's `role`, never
 * from {@link MediaComparison.owner}.
 *
 * **This is a much narrower form than the tracker comparison's, and the reason
 * is the point of the whole entity.** There, the shared metric is a name
 * somebody invented and everything about it is editable. Here the subject is a
 * catalog title, so `mediaKind`, `provider` and `externalId` are excluded
 * permanently: a different title is a DIFFERENT comparison, in exactly the way a
 * different audience is, and letting a steward swap it would retarget everyone
 * else's consent to something they never agreed to watch. What is left is the
 * snapshot — a title that was wrong or has since been better romanised, and art
 * the creator's row did not have.
 *
 * **Absent leaves the stored value alone; `null` CLEARS it.** The update is a
 * merge, so an omitted key keeps what is stored and there would otherwise be no
 * way back (the reason every clearable field in these types is nullable).
 * `imageUrl: null` drops the shared art, and every client falls back to whatever
 * the viewer's own row shows. `title` is NOT nullable, because a comparison with
 * no title is not a comparison.
 */
export const UpdateMediaComparisonRequest = z.object({
  title: MediaComparison.shape.title.optional(),
  imageUrl: MediaComparison.shape.imageUrl.nullable(),
});
export type UpdateMediaComparisonRequest = z.infer<
  typeof UpdateMediaComparisonRequest
>;

/**
 * Point your member row at your own copy of the title — and become a
 * PARTICIPANT if you were only watching, with no separate promotion step.
 * Accepting has its own shape ({@link AcceptMediaComparisonRequest}), since a
 * watcher accepts with nothing bound at all.
 *
 * **This is something a MEMBER does: an unanswered invitation is REFUSED here**,
 * with a `BadRequestException` from the service. Binding sets `kind` to
 * participant in the same statement as the media row, which would overwrite what
 * a PENDING row is still recording — the watcher door somebody was offered — and
 * it would not let them in either, because binding never touches `status`. So
 * read the viewer's own member row's `status` first and send
 * {@link AcceptMediaComparisonRequest} instead, which carries the same `mediaId`
 * and settles both at once; the sibling warning on that type is the other half
 * of the same rule.
 *
 * **There is nothing to CHOOSE here, and that is the difference from the tracker
 * comparison's bind.** `tracked_media_unique` is UNIQUE on
 * `(user, provider, externalId)`, so a person has at most one row for a title
 * and the picker this mirrors collapses to a confirmation. The field is still
 * explicit rather than resolved server-side from the identity, for two reasons
 * that outlive the convenience: it is the member NAMING the record they are
 * offering, which is what the server validates (yours, and the same title), and
 * untracking a title and adding it back mints a NEW row id — so a binding can
 * genuinely dangle, and re-binding is the repair.
 *
 * Somebody who does not track the title yet has no id to send and needs no new
 * door: they add it to their playlist the ordinary way (`TrackMediaRequest`).
 * WHICH call then carries the id is the distinction above — still holding an
 * invitation, they accept with it; already accepted, they bind with it. The
 * two-step route (accept as a watcher now, bind once the title is on the
 * playlist) is open only to somebody invited to WATCH: an empty body from a
 * PARTICIPANT invitee is refused, so tracking the title first is not optional
 * for them (see {@link AcceptMediaComparisonRequest}). Nothing about this
 * feature is reachable only through this call.
 *
 * `mediaId` stays REQUIRED: there is deliberately no way to spell "unbind" — a
 * participant may not quietly stop showing their progress while carrying on
 * reading everyone else's (see {@link ComparisonMemberKind}) — so the exit for
 * someone who is done is to leave.
 */
export const BindMediaComparisonRequest = z.object({
  mediaId: z.string(),
});
export type BindMediaComparisonRequest = z.infer<
  typeof BindMediaComparisonRequest
>;

/**
 * Accept an invitation to watch a title together. `mediaId` is the one field in
 * this file whose ABSENCE means something:
 *
 *  - **present** — joining as a participant, and this is your copy. Somebody
 *    invited to WATCH who sends one is joining as a participant instead; that is
 *    the upgrade, and it is theirs to make.
 *  - **absent** — joining as a watcher: you will see how far the participants
 *    have got and show none of your own.
 *
 * **Sending one shares your progress on this title** — see
 * {@link CreateMediaComparisonRequest.mediaId} — and this is the moment somebody
 * first agrees to that.
 *
 * **Which form to offer is on the viewer's OWN member row's `kind`**, which a
 * PENDING row already carries — read it rather than building a form that can only
 * be refused.
 *
 * **This is the only door into a PENDING row, whichever kind it carries.**
 * {@link BindMediaComparisonRequest} refuses one — it is a member's call — so a
 * `mediaId` belongs here while the invitation is unanswered, and the service
 * writes the acceptance and the binding in one statement rather than leaving a
 * window where somebody counts as in with nothing to show. On a row that has
 * already accepted, sending one is exactly a rebind — so a client that always
 * sends the id HERE is never wrong, and one that always binds is wrong for
 * every pending invitee.
 *
 * **The pairing is checked by the SERVICE with a `BadRequestException`, not a
 * `.refine()`** — the same reason as {@link CreateMediaComparisonRequest}.
 * Somebody invited as a PARTICIPANT is refused without a `mediaId`: nobody is
 * turned into a watcher because a body was empty.
 */
export const AcceptMediaComparisonRequest = z.object({
  mediaId: z.string().optional(),
});
export type AcceptMediaComparisonRequest = z.infer<
  typeof AcceptMediaComparisonRequest
>;

// Inviting more people REUSES `InviteToComparisonRequest` from comparisons.ts
// rather than declaring an identical twin here: it carries `userIds` plus the
// same `inviteAs` with the same absent case, and nothing about naming people and
// the kind they join as differs between a metric and a title. A second type
// spelled the same way is the clone AI.md's reuse rule exists to prevent — and
// the one thing it would guarantee is that a fix to one invitation form silently
// misses the other.

/**
 * Where ONE PARTICIPANT has got to — accepted participants only, and only those
 * the REQUESTING VIEWER may see, so this array is PER-VIEWER. A WATCHER never
 * appears (see {@link ComparisonMemberKind}); nor does a pending invitee, a
 * participant who has not bound their copy, or a member hidden by a block or a
 * lapsed consent.
 *
 * A participant who bound their copy and has marked NOTHING still appears, with
 * `watched: 0` and no `furthest` — leaving them out would read as having left.
 * Absence is never a low score.
 *
 * **A single entry is a complete answer, not a half-loaded one.** One participant
 * with any number of watchers is a first-class arrangement, so nothing may treat
 * it as an error or an empty state.
 *
 * **This is a POSITION, not a series, and that is a deliberate v1 decision
 * argued in docs/WATCHING-TOGETHER.md §"Position, not pace".** Nothing here is
 * per-day, because nothing stored can honestly answer per-day at this grain and
 * the pace question already has a home: marking episodes writes the shared
 * `activity_counter` under `kind: "media"` keyed by the media id, which is what
 * the ordinary tracker system reads — so "episodes a day, side by side" is a
 * TRACKER comparison and does not want a second implementation here.
 *
 * **NOBODY HERE IS AHEAD OR BEHIND, and this shape is the most rankable one
 * this family has ever shipped.** A tracker comparison makes cross-member
 * numbers unpairable on purpose — `memberCriterion` refuses to convert between
 * units, `aboveAxis` has no low-side flag because the only thing a renderer
 * could do with one is characterise somebody as "behind", and a percentage is
 * never printed. None of those defences apply here: the subject is identical by
 * construction, so `furthest` and `watched` sort cleanly across members and the
 * leaderboard writes itself unless it is refused in words. So, explicitly:
 *
 *  - **`progress` is ordered by `joinedAt`, exactly as `members` is, and must
 *    NEVER be ordered by position.** Sorting this array by `furthest` or
 *    `watched` is a ranking whichever direction it runs, and re-sorting it
 *    client-side is the same act one layer up.
 *  - **No "first to finish", no "ahead of you by N", no place numbers, no
 *    podium, no fastest-reader.** Two people at different points in a story is
 *    the ordinary state of watching something together, not a result.
 *  - **Nothing is paid out for `completedAt`** — no colour, badge, check,
 *    confetti or completed state visible to other members. This is exactly the
 *    refusal COMPARISONS.md makes at the tracker goal line, for the same reason:
 *    pay something out for arriving first and the group is now racing, and the
 *    warm thing the feature was built for is gone.
 *
 * What a surface MAY do is show where each person is, plainly, and let a reader
 * see for themselves — the same latitude the tracker chart has when it draws
 * bars of different heights and calls none of them a verdict.
 */
export const MediaComparisonMemberProgress = z.object({
  userId: z.string(),
  /**
   * HOW MANY episodes/chapters they have marked — the length of their own row's
   * `watchedEpisodes`, not its largest entry. The set is genuinely sparse (people
   * skip, and people mark a rewatch), so counting is the honest reading: a
   * largest-entry count would claim every episode below it had been watched.
   *
   * 0 is a REAL value here, unlike an absent day in a tracker series: it means a
   * member who bound their copy and has marked nothing yet, which is a state a
   * reader may see and be gentle about. A member with nothing bound is not in
   * this array at all.
   */
  watched: z.number().int().nonnegative(),
  /**
   * The HIGHEST number they have marked — the spoiler frontier, and the actual
   * question two people watching together ask each other.
   *
   * It is here and `watchedEpisodes` itself is NOT, on purpose. `watched` alone
   * cannot answer it (five marked could be episodes 1–5 or 1, 2, 3, 4 and 11),
   * and the full set answers far more than was asked — exactly which episodes
   * somebody skipped or went back to is a read of their habits that "how far are
   * you" does not need. Two scalars, both load-bearing, and the finer material
   * stays in the library it belongs to.
   *
   * ABSENT when they have marked nothing — deliberately not 0, because 0 is a
   * real episode number in some numbering (an ep 0, a prologue chapter) and
   * "furthest: 0" would be indistinguishable from having watched it.
   */
  furthest: z.number().int().optional(),
  /**
   * How many parts the run has, from THIS member's own row's captured metadata —
   * the denominator behind "6 of 12".
   *
   * **Per member, and two members may honestly disagree**, because each row
   * snapshotted the catalog when it was added and a season announced since moves
   * only the newer one. A renderer must not treat a difference as an error or
   * pick a winner: it is one run seen at two moments, and the same refusal to
   * convert between members' own criteria that `memberCriterion` makes in a
   * tracker comparison. Nothing stores a third, comparison-level total, because
   * it would go stale independently of both rows with nobody who owns refreshing
   * it.
   *
   * ABSENT means the run's length is not known — an open-ended serial, a kind
   * with no episode dimension, a row added before the catalog said. Absent is
   * NEVER 0 and never "they are done".
   */
  total: z.number().int().positive().optional(),
  /** When they finished, from their own row. ABSENT means not finished — which
   *  for an ongoing run is the ordinary state and not a shortfall. */
  completedAt: z.iso.datetime().optional(),
  /**
   * The last LOCAL DAY on which they marked anything, from the shared
   * `activity_counter` capture (`kind: "media"`, `ref`: their bound media id).
   *
   * **A DAY and not a timestamp, because a day is all that is stored.** The
   * capture table buckets by the marking user's own local day; typing this as a
   * datetime would invent a precision the data does not have and imply a timezone
   * it has no opinion about.
   *
   * ABSENT means no capture rows — a member who marked their episodes before the
   * capture existed, or through a path that did not write it. **Absent is not
   * "never watched", and no surface may render it as a lapse.** Nothing built on
   * this field may count days since, chase, or otherwise turn "when did you last
   * watch" into something to fall behind on; it is here so a companion can see
   * whether the two of them are still going, which is the warm reading and the
   * only sanctioned one (DESIGN.md: no streaks-as-pressure).
   */
  lastWatchedDay: z.iso.date().optional(),
});
export type MediaComparisonMemberProgress = z.infer<
  typeof MediaComparisonMemberProgress
>;

/**
 * Everything one "watching together" view needs in one response: who is in it,
 * and where each participant has got to.
 *
 * **`comparison.members` and `progress` can differ in LENGTH and in ORDER, so
 * join them on `userId` and never by index.** The first is everybody, watchers
 * and pending invitees included; the second is the bound accepted participants
 * alone, so expect members with no progress entry at all. Equal length proves
 * nothing, and a comparison is BORN in a state where the two differ (one
 * accepted creator, one pending invitee).
 *
 * **Both arrays are ordered by `joinedAt`** — with different tiebreakers, which
 * is the trap: `members` breaks ties by display NAME and `progress` by USER ID,
 * so two people who joined in the same instant sit in opposite orders in arrays
 * of identical length, and an index zip then prints one person's name over
 * another person's position.
 *
 * **`progress` is ordered by `joinedAt` and never by position** — see
 * {@link MediaComparisonMemberProgress}, where the refusal to rank is argued.
 * That is a contract, not an implementation detail: a client that re-sorts by
 * `furthest` has built the leaderboard the server declined to.
 *
 * There is no window here, and no `from`/`to` to echo back: a position is not a
 * series (see {@link MediaComparisonMemberProgress}).
 */
export const MediaComparisonProgressResponse = z.object({
  comparison: MediaComparison,
  progress: z.array(MediaComparisonMemberProgress),
});
export type MediaComparisonProgressResponse = z.infer<
  typeof MediaComparisonProgressResponse
>;

// ── Finding out you are watching the same thing ──────────────────────────────

/**
 * One friend who also has a title on their playlist and has said they are open
 * to company on it — the answer to "who else is watching this", and the step
 * BEFORE any comparison exists.
 *
 * **It carries no progress, and must never grow any.** Where somebody has got to
 * is what a comparison is for, and a comparison is accepted before it is read; a
 * discovery answer that leaked a chapter number would hand out the whole feature
 * without anybody agreeing to it. All this says is: this person is up for
 * watching this with someone.
 */
export const MediaCompanion = z.object({
  user: PublicUser,
  /**
   * An EXISTING comparison between the viewer and this person for this title,
   * when there is one — so the surface offers "open" rather than inviting
   * somebody twice. ABSENT means there is none the viewer can see, which
   * includes a comparison they were invited to and have not accepted.
   */
  comparisonId: z.string().optional(),
});
export type MediaCompanion = z.infer<typeof MediaCompanion>;

/**
 * Who among the viewer's friends is open to watching one title with them.
 *
 * **The consent rule is the whole of this shape's contract, and the API must
 * enforce every clause of it** (docs/WATCHING-TOGETHER.md §"Finding each other"
 * argues them):
 *
 *  1. **The candidate set is the viewer's ACCEPTED friendships, and nothing
 *     wider.** Not "everyone tracking this" filtered down — the query starts
 *     from the friend list, so there is no page size, offset or title that can
 *     walk it into strangers. `TrackedMediaRepository.openCompanions` takes the
 *     candidate ids as an argument for exactly this reason: it cannot answer
 *     without being handed an already-consented set.
 *  2. **Blocks are excluded in both directions, and the read fails CLOSED** —
 *     the same `blockedEitherWayIds` treatment `visibleMemberIds` gives a
 *     comparison. If the block list cannot be read, the answer is empty.
 *  3. **Both sides must have opted in, per title** — `TrackedMedia.openToCompany`
 *     on the FRIEND's row and on the VIEWER'S OWN. Absent is off, on both sides.
 *     Symmetric because the disclosure is: nobody learns what is on somebody's
 *     playlist without being findable on it themselves, and "we are both
 *     watching this" is not a fact either person owns alone.
 *  4. **The viewer must track the title**, which clause 3 already implies (there
 *     is no row of theirs to opt in on otherwise) and which is stated separately
 *     because it is what anchors the question to something they did.
 *
 * **Clauses 3 and 4 are enforced by `openCompanions` itself** — it takes the
 * viewer's id, looks their own row up in the same query, and answers with an
 * empty list unless it comes back open. They are not a checklist for a service
 * to remember. Clauses 1 and 2 are the API's, because no repository over this
 * table can see a friendship or a block; they decide what goes into
 * `candidateUserIds`.
 *
 * `provider` and `externalId` are echoed back so a late answer can be matched to
 * the title that asked for it.
 */
export const MediaCompanionsResponse = z.object({
  provider: z.string(),
  externalId: z.string(),
  /** Empty is an ordinary answer, and the commonest one — nobody is watching
   *  this, or nobody has opted in. Never an error state. */
  companions: z.array(MediaCompanion).default([]),
});
export type MediaCompanionsResponse = z.infer<typeof MediaCompanionsResponse>;
