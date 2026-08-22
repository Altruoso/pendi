// One title watched together: the comparison, its members, and where each of
// them has got to. The design is argued in docs/WATCHING-TOGETHER.md; the
// consent machinery is imported from comparisons.ts rather than restated, so
// docs/COMPARISONS.md's four decisions hold here word for word.

import { z } from "zod";
import {
  ComparisonMemberKind,
  ComparisonMemberStatus,
  ComparisonRole,
  ComparisonScope,
} from "./comparisons.js";
import { MediaKind } from "./media-catalog.js";
import { PublicUser } from "./social.js";

/** One member, as the VIEWER is allowed to see them — a per-viewer projection,
 *  not the stored row, with the same rules as
 *  {@link import("./comparisons.js").ComparisonMember}. WHICH ROWS appear is
 *  per-viewer too: a member hidden by a block, or whose own consent has lapsed,
 *  is absent entirely, and nobody is told which of the two it was. */
export const MediaComparisonMember = z.object({
  user: PublicUser,
  status: ComparisonMemberStatus,
  /** **Unlike `mediaId` and `role`, NOT confined to the viewer's own row, and it
   *  must not become so:** anyone whose progress is in this comparison is owed
   *  the knowledge of who receives it. DEFAULTED, so a payload from an API
   *  predating watchers parses to `participant`; the STORED row's own field is
   *  optional, which is what `isComparisonParticipant` (comparisons.ts) is
   *  for. */
  kind: ComparisonMemberKind.default("participant"),
  /** Whether the VIEWER may act — see {@link ComparisonRole}. `owner` appears
   *  **only on the viewer's own row**, so it is never a fact about the person
   *  this row describes. */
  role: ComparisonRole,
  /** When they were invited (pending) or accepted — the row's own age. */
  joinedAt: z.iso.datetime(),
  /** Which of the viewer's own `tracked_media` rows is bound — **populated ONLY
   *  on the viewer's own row**. Another member's media id addresses a record in
   *  their private playlist, and handing it out would turn a shared title into a
   *  handle on the library behind it. */
  mediaId: z.string().optional(),
  /** Whether this member has bound their copy at all — the difference between
   *  "Sam has not started" and "Sam does not have this on their playlist yet".
   *  **Read `kind` first:** for a WATCHER this is false forever and means
   *  neither. */
  hasBound: z.boolean(),
});
export type MediaComparisonMember = z.infer<typeof MediaComparisonMember>;

/**
 * A title two people (or a circle) agreed to watch together, members embedded.
 *
 * **The subject is the TITLE, and `provider` + `externalId` are the whole of its
 * identity** — the same pair the playlist keys on. `title`, `imageUrl` and `url`
 * are a display snapshot, not part of it. docs/WATCHING-TOGETHER.md §"The
 * identity of a title".
 *
 * `members` carries EVERYBODY, watchers included, so it is never SHORTER than
 * {@link MediaComparisonProgressResponse.progress} — and equal length is never
 * permission to zip the two. See that field.
 */
export const MediaComparison = z.object({
  id: z.string(),
  scope: ComparisonScope,
  /** The audience, read through `scope`: a CIRCLE id when `scope` is "circle",
   *  ABSENT for "friend", whose audience is exactly its member rows. */
  audienceId: z.string().optional(),
  /** User id of whoever CREATED it. Historical, never reassigned, and **not who
   *  may act** — Edit, Invite and Delete gate on the viewer's own member row's
   *  `role`. **LEAVE is the lone exception and inverts it:** the creator is
   *  refused the exit (they delete instead), so that affordance reads this field
   *  and gating it on `role` hides the door from an heir. */
  owner: z.string(),
  /** What MEDIUM the title is. Named `mediaKind`, not `kind`, because
   *  {@link MediaComparisonMember.kind} is participant-or-watcher: a service
   *  that spreads a comparison row and a member row into one object would
   *  otherwise turn an anime into a watcher, and both are strings. */
  mediaKind: MediaKind,
  /** Which catalog answered for this title, and its id there — TOGETHER the
   *  identity, never separately. A free string, as in media-catalog.ts:
   *  narrowing it to an enum here would let a comparison reject an id the row it
   *  was copied from accepts. */
  provider: z.string(),
  externalId: z.string(),
  /** The shared display title, snapshotted from the creator's bound row —
   *  changing it changes what everyone READS and nothing about what is being
   *  compared. Unbounded like `TrackedMedia.title`, so correcting a stale one
   *  can never be rejected for length. */
  title: z.string().min(1),
  /** Shared cover art, snapshotted at creation. ABSENT means a client falls back
   *  to whatever the VIEWER'S OWN row shows.
   *
   *  **Provider art only, and the write path must keep it that way.** A member's
   *  custom cover is a `library_item` they own, resolved into `imageUrl` at the
   *  wire layer — so copying a RESOLVED wire row's `imageUrl` in here publishes
   *  one person's private library asset to the whole comparison. Snapshot the
   *  STORED `tracked_media.imageUrl` column, never the resolved one. */
  imageUrl: z.string().optional(),
  /** The catalog page, snapshotted the same way — the door for a member who does
   *  not track this yet. Absent when the creator's row had none. */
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
 * **The subject is DERIVED from `mediaId` and deliberately not restated here:**
 * the server reads `mediaKind`, `provider`, `externalId`, `title`, `imageUrl`
 * and `url` off the caller's own bound row, so there are never two sources for
 * one fact.
 *
 * **The SERVICE checks the `scope`/`audienceId` pairing with a
 * `BadRequestException`, not a `.refine()` here**, which would make
 * `.omit()`/`.partial()` throw at module evaluation and take the API down at
 * import, invisibly to `tsc` (see AI.md). On a circle it invites every accepted
 * member except anyone on either side of a block with the caller —
 * symmetrically and silently, so nothing here answers "do these two have a
 * block".
 */
export const CreateMediaComparisonRequest = z.object({
  scope: ComparisonScope,
  /** A circle id or a friend's user id, read through `scope`. Never both, and
   *  never a second field. */
  audienceId: z.string(),
  /** The creator's OWN `tracked_media` id, rejected if it belongs to anybody
   *  else. **Naming it here shares how far through the title you are** — see
   *  {@link MediaComparisonMemberProgress} for exactly what — with everybody
   *  invited, for as long as the comparison lives. What never crosses is the
   *  rest of the playlist: this one row, and nothing else in the library. */
  mediaId: z.string(),
  /** What the people being INVITED join as; ABSENT means participant. One kind
   *  per invitation — invite again with
   *  {@link import("./comparisons.js").InviteToComparisonRequest} to mix them.
   *  It does NOT apply to the CREATOR, who is always a participant, so no
   *  comparison can exist with nobody having agreed to be seen. */
  inviteAs: ComparisonMemberKind.optional(),
});
export type CreateMediaComparisonRequest = z.infer<
  typeof CreateMediaComparisonRequest
>;

/**
 * Refresh the shared DISPLAY of the title — the current STEWARD only, enforced
 * server-side, and a client offers the form from its OWN member row's `role`,
 * never from {@link MediaComparison.owner}.
 *
 * `mediaKind`, `provider` and `externalId` are excluded permanently: a different
 * title is a DIFFERENT comparison, and letting a steward swap it would retarget
 * everyone else's consent to something they never agreed to watch.
 *
 * **Absent leaves the stored value alone; `null` CLEARS it.** The update is a
 * merge, so an omitted key keeps what is stored and there would otherwise be no
 * way back. `title` is NOT nullable — a comparison with no title is not a
 * comparison.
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
 *
 * **An unanswered invitation is REFUSED here**, with a `BadRequestException`
 * from the service: binding sets `kind` in the same statement as the media row,
 * which would overwrite the watcher door a PENDING row is still recording, and
 * would not let them in either, because binding never touches `status`. Send
 * {@link AcceptMediaComparisonRequest} instead — it carries the same `mediaId`
 * and settles both at once.
 *
 * The id is sent rather than resolved server-side from the title because
 * untracking and re-adding mints a NEW row id: a binding can genuinely dangle,
 * and re-binding is the repair.
 *
 * `mediaId` stays REQUIRED: there is deliberately no way to spell "unbind" — a
 * participant may not quietly stop showing their progress while carrying on
 * reading everyone else's — so the exit for someone who is done is to leave.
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
 *    invited to WATCH who sends one is upgrading, which is theirs to do.
 *  - **absent** — joining as a watcher: you will see how far the participants
 *    have got and show none of your own.
 *
 * **This is the only door into a PENDING row, whichever kind it carries** —
 * {@link BindMediaComparisonRequest} refuses one, and on an already-accepted row
 * this is exactly a rebind — so a client that always sends the id HERE is never
 * wrong, and one that always binds is wrong for every pending invitee. Which
 * form to OFFER is on the viewer's own row's `kind`.
 *
 * The pairing is checked by the SERVICE, not a `.refine()`, for the same reason
 * as {@link CreateMediaComparisonRequest}: somebody invited as a PARTICIPANT is
 * refused without a `mediaId`, so nobody is turned into a watcher because a body
 * was empty.
 */
export const AcceptMediaComparisonRequest = z.object({
  mediaId: z.string().optional(),
});
export type AcceptMediaComparisonRequest = z.infer<
  typeof AcceptMediaComparisonRequest
>;

// Inviting more people REUSES `InviteToComparisonRequest` from comparisons.ts,
// so a change there reaches both features.

/**
 * Where ONE PARTICIPANT has got to — accepted, bound participants only, and only
 * those the REQUESTING VIEWER may see, so this array is PER-VIEWER. A watcher
 * never appears, nor does a pending invitee, a participant who has not bound
 * their copy, or a member hidden by a block or a lapsed consent.
 *
 * A participant who bound their copy and has marked NOTHING still appears, with
 * `watched: 0` and no `furthest` — leaving them out would read as having left.
 * **A single entry is a complete answer, not a half-loaded one:** one
 * participant with any number of watchers is a first-class arrangement.
 *
 * **This is a POSITION, not a series.** Nothing here is per-day; "episodes a day,
 * side by side" is a TRACKER comparison over the shared `activity_counter`.
 * docs/WATCHING-TOGETHER.md §"Position, not pace".
 *
 * **NOBODY HERE IS AHEAD OR BEHIND**, and because the subject is identical by
 * construction these fields sort cleanly, so the refusal has to be a contract:
 *
 *  - **`progress` is ordered by `joinedAt`, exactly as `members` is, and must
 *    NEVER be ordered by position.** Re-sorting it client-side is the same act
 *    one layer up.
 *  - **No "first to finish", no "ahead of you by N", no place numbers, no
 *    podium, no fastest-reader.**
 *  - **Nothing is paid out for `completedAt`** — no colour, badge, check,
 *    confetti or completed state visible to other members.
 *
 * A surface MAY show where each person is, plainly. docs/WATCHING-TOGETHER.md
 * §"Nobody is ahead or behind" argues all three, and §"What each field
 * discloses" carries the spoiler rule a wire shape cannot enforce.
 */
export const MediaComparisonMemberProgress = z.object({
  userId: z.string(),
  /** HOW MANY episodes/chapters they have marked — the SIZE of their own row's
   *  `watchedEpisodes`, not its largest entry. The set is genuinely sparse, so a
   *  largest-entry count would claim every episode below it had been watched.
   *  0 is a REAL value: bound, and marked nothing yet. */
  watched: z.number().int().nonnegative(),
  /** The HIGHEST number they have marked — the spoiler frontier. ABSENT when
   *  they have marked nothing, deliberately not 0, because 0 is a real episode
   *  number in some numbering (an ep 0, a prologue chapter). */
  furthest: z.number().int().optional(),
  /** How many parts the run has, from THIS member's own row's captured metadata.
   *  **Per member, and two members may honestly disagree** — each row
   *  snapshotted the catalog at a different moment, so a difference is not an
   *  error and a renderer must not pick a winner. ABSENT means the length is not
   *  known; never 0, and never "they are done". */
  total: z.number().int().positive().optional(),
  /** When they finished, from their own row. ABSENT means not finished — for an
   *  ongoing run the ordinary state, and not a shortfall. */
  completedAt: z.iso.datetime().optional(),
  /** The last LOCAL DAY on which they marked anything, from the shared
   *  `activity_counter` capture. **A day and not a timestamp, because a day is
   *  all that is stored.** ABSENT means no capture rows — a member who marked
   *  before the capture existed, or through a path that did not write it —
   *  **never "never watched", and no surface may render it as a lapse or count
   *  the days since** (DESIGN.md: no streaks-as-pressure). */
  lastWatchedDay: z.iso.date().optional(),
});
export type MediaComparisonMemberProgress = z.infer<
  typeof MediaComparisonMemberProgress
>;

/**
 * Everything one "watching together" view needs in one response.
 *
 * **`comparison.members` and `progress` can differ in LENGTH and in ORDER, so
 * join them on `userId` and never by index.** The first is everybody, watchers
 * and pending invitees included; the second is the bound accepted participants
 * alone. Equal length proves nothing: both are sorted by `joinedAt` with
 * DIFFERENT tiebreakers — members by display NAME, progress by USER ID — so two
 * people who joined in the same instant sit in opposite orders, and an index zip
 * prints one person's name over another person's position.
 *
 * There is no window and no `from`/`to` to echo back: a position is not a series
 * (see {@link MediaComparisonMemberProgress}).
 */
export const MediaComparisonProgressResponse = z.object({
  comparison: MediaComparison,
  progress: z.array(MediaComparisonMemberProgress),
});
export type MediaComparisonProgressResponse = z.infer<
  typeof MediaComparisonProgressResponse
>;

/**
 * One friend who also has a title on their playlist and has said they are open
 * to company on it — the step BEFORE any comparison exists.
 *
 * **It carries no progress, and must never grow any.** A comparison is accepted
 * before it is read; a discovery answer that leaked a chapter number would hand
 * out the whole feature without anybody agreeing to it.
 */
export const MediaCompanion = z.object({
  user: PublicUser,
  /** An EXISTING comparison between the viewer and this person for this title,
   *  so the surface offers "open" rather than inviting somebody twice. ABSENT
   *  means there is none the viewer can see, which includes one they were
   *  invited to and have not accepted. */
  comparisonId: z.string().optional(),
});
export type MediaCompanion = z.infer<typeof MediaCompanion>;

/**
 * Who among the viewer's friends is open to watching one title with them.
 * `provider` and `externalId` are echoed back so a late answer can be matched to
 * the title that asked for it.
 *
 * **The consent rule is this shape's whole contract, and it is enforced in two
 * places that must both hold** (docs/WATCHING-TOGETHER.md §"Finding each
 * other"):
 *
 *  - **The API decides the candidate set.** It starts from the viewer's ACCEPTED
 *    friendships — never "everyone tracking this" filtered down, so no page size
 *    or title can walk it into strangers — and excludes blocks in both
 *    directions, failing CLOSED to an empty answer if the block list cannot be
 *    read. `TrackedMediaRepository.openCompanions` takes the candidate ids as an
 *    argument precisely so it cannot answer without an already-consented set.
 *  - **`openCompanions` itself enforces the per-title opt-in, symmetrically.**
 *    `TrackedMedia.openToCompany` must be set on the FRIEND's row and on the
 *    VIEWER'S OWN — absent is off on both sides — and it looks the viewer's own
 *    row up in the same query, so this is not a checklist for a service to
 *    remember.
 */
export const MediaCompanionsResponse = z.object({
  provider: z.string(),
  externalId: z.string(),
  /** Empty is an ordinary answer, and the commonest one. Never an error
   *  state. */
  companions: z.array(MediaCompanion).default([]),
});
export type MediaCompanionsResponse = z.infer<typeof MediaCompanionsResponse>;
