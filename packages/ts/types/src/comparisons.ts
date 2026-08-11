// One metric watched side by side: the comparison, its members, the band
// they are read against, and the DTOs that shape it.

import { z } from "zod";
import { PublicUser } from "./social.js";

// ── Tracker comparisons: one metric, watched side by side ────────────────────
//
// A comparison is a NAMED METRIC — "Water", "Gym visits" — that two friends, or
// the members of a circle, agree to watch together. Each PARTICIPANT binds ONE
// of their OWN trackers to it, which is what keeps this from being a window
// into anybody's tracker list: the only series that ever leaves a person's
// account is the single one they picked, and it only reaches people whose
// invitation they already accepted.
//
// Not everyone in one contributes. A member is either a PARTICIPANT or a
// WATCHER ({@link ComparisonMemberKind}), so sharing does not have to be a
// trade: you can let a friend see how your water is going and ask them to keep
// you honest, without asking them to put a tracker in. One participant and
// several watchers is a whole comparison, not a half-built one.
//
// Four decisions worth stating up front, because every surface downstream
// inherits them:
//
//  1. **The audience is keyed by an enum, never a field per kind.** One
//     `scope` discriminant plus ONE `audienceId` — not `friendUserId` AND
//     `circleId` AND a third one when the next audience arrives. Same shape as
//     {@link AddAvailabilityGrantRequest}, which models this exact
//     circle-or-person axis over one `targetId`; the field is named for the
//     audience here because `target` on this entity is already the shared daily
//     goal, and two fields a letter apart meaning "which circle" and "how many
//     glasses" is a collision waiting for somebody who never read this block.
//     Adding an audience is a new enum value and a service branch; it is not a
//     schema change here, in the row, in the index, or in the purge.
//  2. **Declining or leaving DELETES the member row**, exactly as `friendship`
//     does. There is no `declined` status to keep, because a record of who
//     said no is a thing the product has no use for and the person who said it
//     never asked to leave behind.
//  3. **A friend-scope comparison is readable only while the friendship is
//     live and accepted**, re-checked on EVERY read rather than trusted from
//     the member row — the same consent model open-hours availability already
//     uses. Two people who unfriend each other must stop seeing each other's
//     daily logs at once, and an "accepted" membership row is not evidence
//     that the relationship it was granted under still exists. Enforcement
//     belongs to the API; this is the rule it enforces.
//  4. **Watching is opted into, exactly as contributing is.** A watcher binds
//     nothing and appears in no series, but they got there by ACCEPTING an
//     invitation, not by being handed a link — receiving somebody's daily
//     numbers is a thing the receiver says yes to, and there is no other door
//     in. The status machine below is identical for both kinds; only the
//     binding requirement differs.

/** Who a comparison is shared with. A new audience is a new value here, never
 *  a new column on the comparison. */
export const ComparisonScope = z.enum(["friend", "circle"]);
export type ComparisonScope = z.infer<typeof ComparisonScope>;

/** Where a MEMBER stands — participant and watcher alike, because both accept
 *  the same way (see {@link ComparisonMemberKind}). Only two states,
 *  deliberately: declining or leaving removes the row rather than parking it in
 *  a third. */
export const ComparisonMemberStatus = z.enum(["pending", "accepted"]);
export type ComparisonMemberStatus = z.infer<typeof ComparisonMemberStatus>;

/**
 * What a member DOES in a comparison: contribute a series, or read one.
 *
 * Keyed by an enum so a third arrangement is a VALUE rather than a schema
 * change — the same rule {@link ComparisonScope} follows.
 *
 *  - **participant** — binds one of their OWN trackers, appears in
 *    {@link ComparisonMemberSeries}, and their days are part of
 *    {@link ComparisonBand}. Every member that existed before watchers did is
 *    one of these, which is why an ABSENT kind reads as `participant`
 *    everywhere (see {@link isComparisonParticipant}).
 *  - **watcher** — binds nothing, appears in no series, and contributes nothing
 *    to the band or to any statistic drawn from it. They accepted an invitation
 *    to SEE, and that acceptance is the whole of their consent.
 *
 * **The one direction that moves is watcher → participant**, by binding a
 * tracker ({@link BindComparisonTrackerRequest}), which is always the member's
 * own act and needs no promotion step. The reverse is deliberately not offered:
 * everybody else agreed to a side-by-side arrangement with a known set of
 * people contributing, and quietly stopping while carrying on reading changes
 * that arrangement for all of them without anyone being asked. It is also the
 * exact shape this feature must never take — watching people who are still
 * logging for you. Someone who no longer wants to contribute leaves, which
 * costs nothing and is honest.
 *
 * A participant whose tracker is DELETED has not downgraded: they stay a
 * participant with an empty series, the same as a participant who logged
 * nothing. Absence is absence, here as everywhere else in this block.
 *
 * A watcher never carries a bound tracker, and anything carrying one is a
 * participant — every write path that binds sets the kind in the same
 * statement, so the two cannot drift apart.
 *
 * NOT the same axis as {@link ComparisonRole}. `role` is who may rename,
 * retarget, invite and delete; `kind` is who is in the numbers. They are
 * independent by construction, and neither implies the other.
 */
export const ComparisonMemberKind = z.enum(["participant", "watcher"]);
export type ComparisonMemberKind = z.infer<typeof ComparisonMemberKind>;

/**
 * Read a member's kind where it may be ABSENT — which it is on every row stored
 * before watchers existed, and on anything that has not been through
 * {@link ComparisonMember}'s parse (a stored row, most of all).
 *
 * **Use these rather than comparing the field.** `kind === "participant"` is
 * FALSE for every legacy row, so a series or a band filtered that way silently
 * drops the very people it was built to show, and no type checker can see it.
 * Absent means participant, everywhere, permanently.
 */
export function isComparisonParticipant(
  kind: ComparisonMemberKind | undefined | null,
): boolean {
  return kind !== "watcher";
}

/** The other side of {@link isComparisonParticipant}. Absent is never a
 *  watcher: watching has to have been asked for and agreed to. */
export function isComparisonWatcher(
  kind: ComparisonMemberKind | undefined | null,
): boolean {
  return kind === "watcher";
}

/**
 * Whether the VIEWER may act on the comparison — rename it, move or clear its
 * goal line, invite, delete. Everyone's power over their OWN row (bind, rebind,
 * leave) is total regardless, and needs no role.
 *
 * **`owner` here is STEWARDSHIP, not authorship, and the two are not the same
 * person forever.** Who STARTED the comparison is {@link
 * TrackerComparison.owner}, which is historical and never reassigned.
 * Stewardship is DERIVED on every read: normally the creator, but once they
 * stop being a live member (they left the circle, or the friendship lapsed) it
 * falls to the earliest-joined live accepted member, ties broken by user id.
 * Deriving rather than persisting keeps it reversible — a creator who rejoins is
 * steward again — and stops a comparison outliving its creator as a fixture
 * nobody can rename or delete.
 *
 * **The server projects `owner` ONLY onto the requesting user's own member row**,
 * and only when that user is the current steward; every other row says `member`.
 * So searching the member list for "the one whose role is owner" finds either
 * you or nobody, and "may I act?" is exactly: does MY OWN row say `owner`.
 *
 * That confinement is a privacy decision. If the flag rode on whichever member
 * is steward, a viewer who is accepted and live and can see no steward anywhere
 * would learn one exists and is hidden from them — and only a block hides a live
 * accepted member. Confined to the viewer's own row, its absence says the same
 * thing to everybody: you are not the steward. The cost is that no surface can
 * render "Sam looks after this", which a product that refuses to rank its
 * members can afford.
 */
export const ComparisonRole = z.enum(["owner", "member"]);
export type ComparisonRole = z.infer<typeof ComparisonRole>;

/**
 * One member, as the VIEWER is allowed to see them.
 *
 * This is a per-viewer projection, not the stored row: the server fills it in
 * differently depending on who is asking, and TWO fields differ — `trackerId`
 * and `role`. Both are confined to the viewer's own row, for reasons stated on
 * each; neither can be read as a fact about anybody else. `kind` is expressly
 * NOT one of them, and says why on itself.
 *
 * WHICH ROWS are here is per-viewer too. A member the viewer may not see —
 * because a block stands between them, or because that member's own consent has
 * lapsed — is absent entirely, and nobody is told which of the two it was.
 */
export const ComparisonMember = z.object({
  user: PublicUser,
  status: ComparisonMemberStatus,
  /**
   * Whether this member contributes a series or only reads one — see
   * {@link ComparisonMemberKind}.
   *
   * **Unlike `trackerId` and `role`, this is NOT confined to the viewer's own
   * row, and it must not be.** Anyone whose days are in this chart is owed the
   * knowledge of who receives them; a watcher the participants cannot see is
   * precisely the shape this feature exists to avoid. So every member the
   * viewer may see at all carries their real kind.
   *
   * DEFAULTED rather than optional, alone among the fields added to this block
   * after it shipped. Every stored row that predates watchers is a participant,
   * so a payload from an API that predates them parses to exactly that, and
   * every reader gets a value — there is no absent case for two surfaces to
   * interpret differently. On the STORED row the same field is optional, since
   * nothing parses it on the way out of the database; that is what
   * {@link isComparisonParticipant} is for.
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
   * Which of the viewer's trackers is bound — **populated ONLY on the viewer's
   * own row**, and absent on everybody else's.
   *
   * Another member's tracker id is not the viewer's business: it addresses a
   * record in that person's private tracker list, and handing it out would turn
   * a shared metric into a handle on the account behind it. The viewer needs
   * their own id to render "you are comparing your Water tracker" and to
   * pre-select the rebind picker; nobody needs anyone else's.
   */
  trackerId: z.string().optional(),
  /**
   * Whether this member has bound a tracker at all. This IS the part other
   * members legitimately need — it is the difference between "Sam logs nothing"
   * and "Sam hasn't picked a tracker yet", and a chart that cannot tell those
   * apart quietly accuses somebody.
   *
   * **Read `kind` first.** For a WATCHER this is always false and carries no
   * such meaning: they bound nothing because there was never anything for them
   * to bind, and rendering "hasn't picked a tracker yet" at them invents a wait
   * nobody is in. The "not yet" reading belongs to an accepted PARTICIPANT
   * alone.
   */
  hasBound: z.boolean(),
});
export type ComparisonMember = z.infer<typeof ComparisonMember>;

/**
 * A comparison from the viewer's side, members embedded — the same shape
 * {@link Circle} uses, so the list and the detail view are one payload.
 *
 * `unit`, `emoji` and `target` describe the SHARED metric, not any one
 * person's tracker: participants may each have named their own tracker
 * something different, and this is the name everyone sees.
 *
 * `members` carries EVERYBODY in it, watchers included — a watcher is a member
 * who contributes nothing (see {@link ComparisonMemberKind}), not a separate
 * list. It is therefore never SHORTER than
 * {@link ComparisonSeriesResponse.series}, which is participants alone, and the
 * two come out exactly as long whenever every member the viewer can see is an
 * accepted, BOUND participant and there are no more than fifty of them. That is
 * the settled state of an established comparison rather than a rule, and three
 * ordinary things break it with no watcher anywhere in sight: a pending
 * invitee, an accepted participant who has not picked a tracker yet, and the
 * fifty-first participant, whom the series cap drops. A comparison is BORN in
 * two of those states — the creator accepted and bound, everybody else pending.
 * Equal length is never permission to zip the two: see that field for why.
 */
export const TrackerComparison = z.object({
  id: z.string(),
  scope: ComparisonScope,
  /**
   * The audience this comparison is scoped to, read through `scope`: a CIRCLE
   * id when `scope` is "circle", and absent for "friend", whose audience is
   * exactly its member rows. One field for every kind, so a third audience is
   * a new `scope` value rather than a fourth column.
   *
   * NOT `target` below, which is the shared daily goal. This one identifies WHO
   * is comparing; that one is the number they compare against.
   */
  audienceId: z.string().optional(),
  /**
   * User id of whoever CREATED it. Historical, never reassigned, and constant
   * whoever is asking — which is exactly why it is safe to ship to everyone,
   * and why it supports no inference about who is currently present.
   *
   * **It is NOT who may act, so never gate an affordance on
   * `owner === signedInUser`.** Who may rename, retarget, invite or delete is
   * the current STEWARD, and the only thing that answers that is the viewer's
   * own member row: `role === 'owner'` (see {@link ComparisonRole}). Reading
   * this field instead strips Edit, Invite and Delete from the very person the
   * server would let use them, the moment a creator walks away — and grants them
   * to a departed creator the server will 403.
   *
   * Nor is it ATTRIBUTION: "started by" or "invited you" off this field can
   * credit somebody who left long ago. Name people from the member rows.
   */
  owner: z.string(),
  name: z.string().min(1).max(80),
  /**
   * "glasses", "visits", "min" — the SHARED DEFAULT unit, and the label on a
   * VALUE-mode axis. Matches `Tracker.unit`'s budget so a tracker's own unit
   * can be offered as the default.
   *
   * **It labels the shared metric, not anybody's numbers.** A participant whose
   * own bound tracker names a unit speaks in THAT one
   * ({@link ComparisonMemberSeries.unit}); this is what a participant whose
   * tracker names none falls back to. It is also the compatibility test for the
   * shared `target` below — see {@link sameUnit} and {@link memberCriterion}.
   *
   * On a FRACTION-mode axis it labels nothing at all, because there is no
   * shared metric there to name: every number is a multiple of its own owner's
   * day (see {@link ComparisonAxis}).
   */
  unit: z.string().max(24).optional(),
  emoji: z.string().max(16).optional(),
  /**
   * An optional SHARED daily goal — the number, not the audience (that is
   * `audienceId` above). Absent means the group is simply watching, with
   * nothing to fall short of.
   *
   * **It is the DEFAULT, not the override.** A participant who has set a target
   * on their own bound tracker is measured against THAT, because a completion
   * criterion has to be true in the unit its owner counts in: "8 of 12 cups"
   * and "3 of 8 litres" are both real days and neither is the other. This
   * number is what a participant whose own tracker sets no target is measured
   * against — and only where the two units are compatible, because a tracker
   * that explicitly names a different unit taking this 12 would print "3 of 12
   * litres" from a 12 that meant cups. {@link memberCriterion} is the whole
   * rule and {@link ComparisonMemberSeries.goal} is its answer.
   *
   * The separation runs BOTH ways, and neither direction writes anything. This
   * never overwrites the private goal anybody set for themselves — it is the
   * number the group agreed to look at, not an edit to anyone's tracker — and a
   * member's private goal never becomes anybody else's either: it resolves
   * their own criterion and nobody's row but theirs.
   */
  target: z.number().nonnegative().optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime().optional(),
  members: z.array(ComparisonMember),
});
export type TrackerComparison = z.infer<typeof TrackerComparison>;

/**
 * Start a comparison, binding your own tracker in the same act — there is no
 * such thing as a comparison whose creator has not picked a series, so the two
 * are one request.
 *
 * **What `audienceId` means is decided by `scope`, and the SERVICE checks it
 * with a `BadRequestException` — not a `.refine()` here.** A refinement on this
 * schema would make `.omit()`/`.partial()` throw at module evaluation, which
 * takes the API down at import time and is invisible to `tsc` (see AI.md). So
 * the rule is written down instead of typed:
 *
 *  - `scope: "circle"` → `audienceId` is a circle id, and the caller must be a
 *    member of it. Every accepted member of that circle is invited EXCEPT
 *    anyone on either side of a block with the caller: suppressing the push
 *    alone would still land the invitation ROW, leaving a blocked person a
 *    pending arrangement about the blocker's daily numbers. The skip is
 *    symmetric and silent — an id that does not qualify is never reported, so
 *    nothing here answers "do these two people have a block".
 *  - `scope: "friend"` → `audienceId` is the invited person's user id, and they
 *    must be an ACCEPTED friend. Only they are invited.
 *
 * This is also the shape a manual form and an LLM tool both fill, field for
 * field, so the two paths cannot drift.
 */
export const CreateComparisonRequest = z.object({
  scope: ComparisonScope,
  /** Who this is with — a circle id or a friend's user id, read through
   *  `scope`. Never both, and never a second field: see the audience rule at
   *  the top of this block. Not `target` below, which is the daily goal. */
  audienceId: z.string(),
  name: z.string().min(1).max(80),
  unit: z.string().max(24).optional(),
  emoji: z.string().max(16).optional(),
  target: z.number().nonnegative().optional(),
  /**
   * The creator's OWN tracker id. Rejected if it belongs to anybody else.
   *
   * **Naming it here shares that tracker's UNIT and TARGET with everybody
   * invited, not only its daily numbers** — see
   * {@link BindComparisonTrackerRequest}, where the widening is argued in full.
   * A create form is the first place anybody meets it, so it is the first place
   * that should say so.
   */
  trackerId: z.string(),
  /**
   * What the people being INVITED join as — participants who will bind a
   * tracker of their own, or watchers who will only read (see
   * {@link ComparisonMemberKind}). Absent means participant, which is what
   * every comparison meant before watchers existed.
   *
   * One kind for the whole invitation, because an invitation is one act. To mix
   * them, invite again with {@link InviteToComparisonRequest}.
   *
   * It does NOT apply to the CREATOR, who is always a participant: `trackerId`
   * above stays required, and binding it is half of what starting a comparison
   * means. That keeps one from ever existing with nobody having agreed to be
   * seen — and it makes `inviteAs: "watcher"` exactly the accountability
   * arrangement, one person logging and everybody else keeping them honest.
   *
   * OPTIONAL rather than defaulted, unlike {@link ComparisonMember.kind}: the
   * service is the only thing that ever reads it, at the moment it writes the
   * invited rows, so there is one place for the absent case to be handled and
   * no filter anywhere that a missing value could silently fall out of.
   */
  inviteAs: ComparisonMemberKind.optional(),
});
export type CreateComparisonRequest = z.infer<typeof CreateComparisonRequest>;

/**
 * Edit the shared metric — the current STEWARD only, enforced server-side.
 *
 * Not "the owner": stewardship is derived and can have moved off the creator
 * (see {@link ComparisonRole}), so gating on {@link TrackerComparison.owner} is
 * wrong in both directions — a creator who left the circle cannot edit, and an
 * heir who never created it can. A client decides whether to offer this form
 * from its OWN member row's `role`, which is computed from the same steward the
 * server enforces, so an affordance can never disagree with the server.
 *
 * Picked from {@link CreateComparisonRequest} rather than re-declared, so the
 * two can never disagree about what a name or a target is. `scope`,
 * `audienceId`, `trackerId` and `inviteAs` are all excluded on purpose: moving
 * a comparison to a
 * different audience is a different comparison, changing whose tracker is
 * bound is {@link BindComparisonTrackerRequest}'s job on the caller's own row,
 * and what somebody joined AS is settled by their own invitation and their own
 * accept — never edited on their behalf from here.
 *
 * **Absent leaves the stored value alone; `null` CLEARS it.** Nullable for the
 * reason every clearable field in this file is (see
 * {@link UpdateProjectRequest}): the update is a merge, so an omitted key keeps
 * what is stored and there would otherwise be no way back.
 *
 * `target` matters most here. A group that decides to stop measuring itself
 * against a number is making the healthiest move available to it, and a shared
 * goal that can be set but never removed turns a thing they chose into a thing
 * they are stuck with. `target: null` clears it; `target: 0` is a goal of zero,
 * which is a different statement and not the eraser.
 *
 * **What clearing it actually removes is the DEFAULT, and a steward's form must
 * not promise more.** Since a member's own tracker target wins for that member
 * (see {@link TrackerComparison.target}), clearing the shared one only affects
 * people who had none of their own: they lose their criterion and their row
 * goes back to a bare number. Everybody with a personal target keeps their "8
 * of 12", and in a group where every contributor has one, clearing this changes
 * nothing anybody can see — the chart stays in fraction mode and the 1.0 line
 * does not move. "Stop measuring ourselves against a number" is no longer in
 * the steward's power to do on anybody's behalf, which is the right way round:
 * a goal somebody set for themselves is not a thing another member gets to
 * delete.
 */
export const UpdateComparisonRequest = CreateComparisonRequest.pick({
  name: true,
  unit: true,
  emoji: true,
  target: true,
})
  .partial()
  .extend({
    // Nullability layered onto the SAME field schemas, so the length and sign
    // limits can never drift from the create form's.
    unit: CreateComparisonRequest.shape.unit.nullable(),
    emoji: CreateComparisonRequest.shape.emoji.nullable(),
    target: CreateComparisonRequest.shape.target.nullable(),
  });
export type UpdateComparisonRequest = z.infer<typeof UpdateComparisonRequest>;

/**
 * Bind one of your own trackers to a comparison — and, if you were only
 * watching, become a PARTICIPANT in the same act.
 *
 * This was once one shape for two moments, accepting and rebinding. Accepting
 * has its own now ({@link AcceptComparisonRequest}), because a watcher accepts
 * with no tracker at all and a required `trackerId` cannot say that. What is
 * left here is the single act it always described: "this tracker of mine is the
 * one that counts here."
 *
 * **What that act shares GREW, and a form built from the old sentence
 * understates it.** Binding once sent only the tracker's daily numbers. It now
 * also sends its UNIT and its TARGET, resolved into this member's completion
 * criterion ({@link memberCriterion}) and delivered to everybody in the
 * comparison as {@link ComparisonMemberSeries.unit} and `.goal` — so the
 * audience reads "8 of 12 cups", not a bare 8. That widening is deliberate and
 * argued on {@link ComparisonMemberSeries.unit}: a number already being shared
 * is worse without its unit than with it. But it is a widening, and a person
 * choosing a tracker should be able to see it in the form rather than discover
 * it in the chart. The tracker's NAME and its id still never leave the account.
 *
 * The same is true of {@link AcceptComparisonRequest} and of
 * {@link CreateComparisonRequest.trackerId} — every door into contributing is
 * the same door.
 *
 * **And it does not stop at this form.** The bound tracker's `unit` and
 * `target` are editable from the ordinary tracker form, which has no comparison
 * context in it at all, so changing a goal there changes what a group sees. See
 * {@link Tracker.target}.
 *
 * `trackerId` stays REQUIRED, and that is the shape doing real work. There is
 * deliberately no way to spell "unbind": a participant may not quietly stop
 * contributing while carrying on watching — see {@link ComparisonMemberKind}
 * for why that direction is closed — and the exit for someone who is done is to
 * leave. Binding is also the whole of the upgrade path, so a watcher who calls
 * this is a participant from that moment, with no separate promotion step and
 * no state in which a bound tracker and a watching kind are both true.
 */
export const BindComparisonTrackerRequest = z.object({
  trackerId: z.string(),
});
export type BindComparisonTrackerRequest = z.infer<
  typeof BindComparisonTrackerRequest
>;

/**
 * Accept an invitation to a comparison.
 *
 * `trackerId` is optional because the two kinds of member accept differently,
 * and this is the one place in this block where its absence MEANS something:
 *
 *  - **present** — you are joining as a participant, and this is the tracker of
 *    yours that counts. Somebody invited to WATCH who sends one is joining as a
 *    participant instead; that is the upgrade, and it is theirs to make.
 *  - **absent** — you are joining as a watcher: you will see the participants'
 *    days and contribute none of your own.
 *
 * **Sending one shares that tracker's UNIT and TARGET, not only its daily
 * numbers** — {@link BindComparisonTrackerRequest} argues the widening in full,
 * and this is the moment somebody first agrees to it. An accept form that
 * describes the old, narrower share is describing a consent nobody actually
 * gave.
 *
 * **Which of the two a form should offer is on the viewer's OWN member row:
 * `kind` (see {@link ComparisonMember}), which a PENDING row already carries —
 * the invitation records what was offered before it is answered.** Read it to
 * decide whether to put a tracker picker in front of somebody or a plain "start
 * watching", instead of guessing and building a form that can only be refused.
 *

 * **The pairing is checked by the SERVICE with a `BadRequestException`, not by
 * a `.refine()` here.** A refinement makes the derived `.omit()`/`.partial()`
 * shapes throw at module evaluation, which takes the API down at import time
 * and is invisible to `tsc` (see AI.md); this block's other conditional rule,
 * {@link CreateComparisonRequest}'s `audienceId`, is written down for exactly
 * the same reason. The rule: somebody invited as a PARTICIPANT must send a
 * `trackerId` and is refused without one. Nobody is turned into a watcher by
 * omitting a field — the arrangement the inviter offered does not change
 * because a body was empty.
 */
export const AcceptComparisonRequest = z.object({
  trackerId: z.string().optional(),
});
export type AcceptComparisonRequest = z.infer<typeof AcceptComparisonRequest>;

/** Invite more people. Ids, not emails: a comparison is only ever offered to
 *  someone the inviter already shares a friendship or a circle with, so there
 *  is nobody to reach who does not already have an account. */
export const InviteToComparisonRequest = z.object({
  userIds: z.array(z.string()).min(1).max(50),
  /** What everybody named here joins as — the same field, the same meaning and
   *  the same absent case as {@link CreateComparisonRequest.inviteAs}. One kind
   *  per call; invite twice to add some of each. */
  inviteAs: ComparisonMemberKind.optional(),
});
export type InviteToComparisonRequest = z.infer<
  typeof InviteToComparisonRequest
>;

/**
 * One PARTICIPANT's numbers over the requested window.
 *
 * Only accepted PARTICIPANTS appear here, and only those the REQUESTING VIEWER
 * may see. A WATCHER never does, and has no entry of any kind: they bound
 * nothing, so they have no days, and they contribute nothing to this array, to
 * {@link ComparisonBand}, or to any statistic drawn from either. They are in
 * the comparison's `members` and nowhere in its numbers — see
 * {@link ComparisonMemberKind}. A pending invitee has consented to nothing yet;
 * a participant who accepted but has not bound a tracker has no series to send;
 * and a member whose consent has lapsed, or who is on either side of a block
 * with the viewer, is absent entirely — which is the point of the block, not a
 * gap to explain away.
 *
 * Among the participants that survive that filter, one who has bound a tracker
 * but logged NOTHING in the window still appears, with empty `counts`,
 * `typical: 0` and `total: 0` — they are part of the comparison, and leaving
 * them out would read as having left it. What they are never part of is a
 * verdict: absence is not a low score (see `aboveAxis`).
 *
 * **A single entry is a complete answer, not a half-loaded one.** One
 * participant and any number of watchers is a first-class arrangement — the
 * person logging, with people keeping them honest — so nothing may treat a
 * one-line chart as an error, an empty state, or a comparison waiting to
 * become real.
 *
 * So this array is PER-VIEWER, exactly as {@link ComparisonBand} is. Two people
 * looking at the same comparison over the same window can honestly receive
 * different participant sets, and neither is stale.
 *
 * **Each entry carries its OWN completion criterion — `unit` and `goal`.** The
 * comparison's shared pair is a default, not an imposition: one person counts
 * cups against twelve while another counts litres against eight, and a row that
 * printed both against one shared label would be stating something false about
 * one of them. {@link memberCriterion} resolves each member's pair server-side
 * from their own bound tracker, so no client re-derives it differently.
 */
export const ComparisonMemberSeries = z.object({
  userId: z.string(),
  /**
   * Local `YYYY-MM-DD` → that day's value, mirroring {@link TrackerData}.
   *
   * An ABSENT day is an UN-LOGGED day, never a measured zero. Nothing may
   * back-fill the gaps with zeros: that turns "I did not record this" into "I
   * did none of this", which is both false and unkind, and it drags every
   * centre in {@link ComparisonBand} toward the floor.
   */
  counts: z.record(z.string(), z.number()),
  /** The MEDIAN of this member's POSITIVE days in the window — their ordinary
   *  day, not their average day. `median` from ./robust-stats.ts computes it,
   *  over the positive days ONLY; 0 when they logged nothing, which means
   *  "nothing to say" rather than "a typical day of zero". */
  typical: z.number(),
  /** Sum over the window. Absent days contribute nothing, which is the same
   *  arithmetic either way and stated here so nobody re-derives it. */
  total: z.number(),
  /**
   * Whether this member's `typical` sits ABOVE {@link ComparisonBand.axisMax},
   * so their summary must be drawn CLAMPED at the ceiling with a marker rather
   * than to scale — the same treatment {@link ComparisonOutlierPoint} gets.
   *
   * A drawing instruction, and deliberately not a verdict about a person.
   * `outlierFlags` is symmetric and correctly so, but the low tail is NOT
   * surfaced here: there is nothing to clamp at the bottom of a chart, so the
   * only thing a renderer could do with a low flag is characterise somebody,
   * and the only characterisation that fits is "behind". Pendi shows progress
   * with warmth rather than scorekeeping, and it does not nag or shame — so a
   * member logging less than everyone else gets a shorter bar, which is the
   * whole of what the data says, and no badge.
   *
   * FALSE by construction for a member who logged nothing: `typical` is 0 and 0
   * is never above the axis. Absence is absence.
   *
   * In FRACTION mode the comparison is against the same `axisMax` in the band's
   * own units, and the authoritative computation is `typical / goal` — this
   * member's own summary divided by their own criterion. No second statistic is
   * needed, and none should be taken: re-deriving a median over normalised
   * values answers the same question a second way and can disagree in the last
   * bit. See `fractionBand` in ./robust-stats.ts.
   */
  aboveAxis: z.boolean(),
  /**
   * The unit THIS member's numbers speak — their own bound tracker's, falling
   * back to the comparison's shared one. Resolved by {@link memberCriterion};
   * ABSENT when neither names one, and the numbers are then simply numbers.
   *
   * Per member rather than per comparison because they genuinely differ, and
   * nothing anywhere converts between them: a criterion is a PAIR, and three is
   * only three in litres.
   *
   * **This is a member's own tracker's unit crossing to the comparison's
   * audience, and the widening is deliberate.** It is the key that makes numbers
   * ALREADY being shared legible — an audience receiving "3" every day and
   * unable to be told it is litres has been handed something worse than the
   * unit, not something smaller. What still never leaves its owner's account is
   * the tracker's NAME, and its id (see {@link ComparisonMember.trackerId}):
   * what crosses is what the numbers MEAN, never which private record produced
   * them.
   *
   * OPTIONAL, never defaulted — a payload written before criteria were resolved
   * per member carries no unit, and "the shared one" is a guess a reader must
   * not make on the server's behalf.
   */
  unit: z.string().max(24).optional(),
  /**
   * This member's resolved daily criterion — the denominator behind a row that
   * reads "8 of 12", stated in `unit` above. {@link memberCriterion} decides it:
   * their own `Tracker.target` when they set one, otherwise the shared
   * {@link TrackerComparison.target}, and that fallback only where the units
   * agree.
   *
   * **Named `goal`, not `target`, on purpose.** The stored fields on both sides
   * are targets; this is the ANSWER those two produced for this one member, and
   * a third `target` in the same payload would read as a fourth place somebody
   * could set one.
   *
   * ABSENT means there is nothing here to be a fraction OF, and that includes an
   * explicit goal of ZERO: `target: 0` is a real thing to have set — an
   * abstinence or reduction goal — but it cannot be a denominator, which is the
   * stance `todayReference` in app-core already takes on the shared one.
   *
   * **A drawing input, never a verdict, and never printed as a percentage.** The
   * fraction lives in the geometry — how tall a bar is, where a line sits — and
   * every number a person reads stays raw and in its owner's own unit. See
   * {@link ComparisonAxis}, which is where that refusal is argued.
   */
  goal: z.number().positive().optional(),
});
export type ComparisonMemberSeries = z.infer<typeof ComparisonMemberSeries>;

/**
 * Whether two unit labels name the same thing — asked only to decide whether
 * one side's NUMBER may be used as the other side's denominator.
 *
 * Case-insensitive and trimmed, because "Cups", "cups" and " cups " are one
 * unit typed three ways and stranding somebody over a capital letter would be a
 * refusal with nothing behind it. Only exact-after-normalisation counts as the
 * same: nothing here knows that "l" is "litres" or that a cup is 240ml, and
 * guessing at either would be worse than admitting it does not know.
 *
 * **ABSENT on either side is COMPATIBLE, and a blank label is absent** — it
 * names nothing. Somebody who never named a unit has not contradicted the
 * group's; they have simply not said. The refusal this exists for is much
 * narrower than "not identical": it is a tracker that explicitly names a
 * DIFFERENT unit from the comparison's.
 */
export function sameUnit(
  a: string | undefined,
  b: string | undefined,
): boolean {
  const x = namedUnit(a);
  const y = namedUnit(b);
  if (x === undefined || y === undefined) return true;
  return x.trim().toLowerCase() === y.trim().toLowerCase();
}

/** A unit label that actually names something, or nothing at all. Whitespace
 *  names nothing, and every reader of a unit in this block agrees about that —
 *  {@link sameUnit} would otherwise call a blank compatible while
 *  {@link memberCriterion} handed it out as a label. Never normalises the value
 *  it keeps: the label belongs to whoever typed it, and only the COMPARISON is
 *  case-insensitive. */
function namedUnit(u: string | undefined): string | undefined {
  return u !== undefined && u.trim().length > 0 ? u : undefined;
}

/**
 * One member's completion criterion: the unit their numbers speak, and the
 * daily goal those numbers are a fraction of. The single answer that fills both
 * {@link ComparisonMemberSeries.unit} and `.goal`, resolved server-side so that
 * no two clients derive it differently.
 *
 * **Unit and goal travel together, always, and that pairing is the whole shape
 * of the thing.** A number is only meaningful in the unit it was stated in: 12
 * is not a goal, 12 cups is. Returning the two as one value is what makes it
 * unrepresentable to pair one person's litres with another person's twelve.
 *
 * Four rules, in order:
 *
 *  1. **The unit is the member's own, falling back to the shared one.** Absent
 *     when neither names one. A blank label counts as absent here exactly as it
 *     does in {@link sameUnit} — otherwise a tracker with an empty unit would
 *     take the shared target while displaying no unit at all.
 *  2. **A member who set a target on their own tracker is measured against it**,
 *     and the shared default is not consulted at all. A target of ZERO resolves
 *     to NO goal: an abstinence goal is a real thing to have set and cannot be a
 *     denominator.
 *  3. **Otherwise the shared default applies, IF the units are compatible.** A
 *     tracker that explicitly names a different unit gets no fallback, because
 *     "3 of 12 litres" built from a 12 that meant cups is a lie told in the
 *     product's own voice.
 *  4. **A DELETED tracker (`null`) is a member with nothing of their own**, and
 *     falls through rules 1–3 with vacuous compatibility: they get the shared
 *     default, which is exactly what every member got before criteria were
 *     resolved per person.
 *
 * Pure, total, and it never throws: every branch has a defined answer, and an
 * absent goal is a first-class one rather than a failure. A member with no goal
 * is not left out of the drawing for it — the whole chart drops back to value
 * mode instead (see {@link ComparisonAxis}).
 */
export function memberCriterion(
  tracker: { unit?: string; target?: number } | null,
  comparison: { unit?: string; target?: number },
): { unit?: string; goal?: number } {
  const own = namedUnit(tracker?.unit);
  const shared = namedUnit(comparison.unit);
  const unit = own ?? shared;

  // Rule 2 — a target of their own decides alone, zero included. `> 0` is also
  // what rules out a NaN that reached a stored row somehow.
  const ownTarget = tracker?.target;
  if (ownTarget !== undefined) {
    return Number.isFinite(ownTarget) && ownTarget > 0
      ? { unit, goal: ownTarget }
      : { unit };
  }

  // Rule 3 — the shared default, only where it can honestly be applied.
  const sharedTarget = comparison.target;
  if (
    sharedTarget !== undefined &&
    Number.isFinite(sharedTarget) &&
    sharedTarget > 0 &&
    sameUnit(own, shared)
  ) {
    return { unit, goal: sharedTarget };
  }
  return { unit };
}

/**
 * What a comparison's numbers are being MEASURED IN — the one axis question,
 * keyed by an enum so a third reading is a value rather than a second flag.
 *
 *  - **value** — the raw metric, everybody on one axis. Honest only when
 *    everybody is counting the same thing, which is the case the comparison's
 *    own `unit` and `target` were written for.
 *  - **fraction** — each contributor's days divided by their OWN daily goal, so
 *    1.0 is a finished day whatever it is measured in, and eight of twelve cups
 *    sits at exactly the height three of eight litres does.
 *
 * **Fraction mode is all-or-nothing, and value mode is the fallback.** It
 * applies only when the drawn set is non-empty AND every drawable member has a
 * resolved goal ({@link memberCriterion}). Somebody who has set none is not
 * dropped from the picture so that the others can have a tidier axis — the
 * whole chart falls back to values instead, and nobody is exiled for not
 * having a goal.
 *
 * **Whichever is in force, a PERCENTAGE IS NEVER PRINTED — not in a row, a
 * tooltip, an axis rail, a band label, a marker or a text alternative.** The
 * fraction is geometry and only geometry: how tall a bar is, where a line sits.
 * Every number a person reads stays raw and in its owner's own unit. This is the
 * load-bearing refusal of the whole shape — mixed units are exactly what makes
 * ranking impossible, and a printed "120%" is precisely what would put "Sam's at
 * 120%, you're at 40%" back on the screen. Pendi shows progress with warmth
 * rather than scorekeeping; a percentage is the scoreboard sneaking in through
 * the axis.
 */
export const ComparisonAxis = z.enum(["value", "fraction"]);
export type ComparisonAxis = z.infer<typeof ComparisonAxis>;

/**
 * The shape of the chart itself, computed by `robustBand` in ./robust-stats.ts
 * over the per-(participant, day) CLOUD of positive values — every logged day
 * in the window belonging to the PARTICIPANTS in
 * {@link ComparisonMemberSeries}, in one flat sample. Stated because it is not
 * the only readable choice: banding the participants' typicals instead draws a
 * materially different chart, and three surfaces guessing separately would draw
 * three of them.
 *
 * **Watchers contribute nothing to it, because they have no days.** Adding one
 * to a comparison cannot move the centre, the band edges or `axisMax`: the
 * chart's shape is a function of who LOGS, never of who is looking at it.
 *
 * **The cloud is exactly the series the viewer receives, so THE BAND IS
 * PER-VIEWER.** Participants hidden from the requesting viewer contribute
 * nothing to it — a block has to stop the numbers, and letting a blocked
 * person's days scale the axis would leak them through the axis. Two people can
 * therefore see different centres, different band edges and a different
 * `axisMax` for the same comparison and window, and both are correct. Nothing
 * may cache a band per (comparison, window) as though it were canonical, or
 * hand one viewer's band to another; a cache key that omits the viewer is a
 * leak.
 *
 * Days with no log are ABSENT from that cloud (and a stored 0 means un-logged,
 * so it is filtered out too — `robust-stats.ts` cannot tell absence from zero
 * and will happily flag a zero as unusual).
 *
 * The whole point is that ONE enormous value does not get to rescale everyone
 * else's ordinary one into the floor of the chart: the axis is fitted to the
 * data most people logged, and anything past it is drawn clamped with a marker
 * rather than by stretching the axis to meet it.
 *
 * **`axis` says what every number below is measured in, and in FRACTION mode
 * the cloud was normalised first**: each contributor's days divided by their
 * OWN goal ({@link memberCriterion}), so `center`, `low`, `high` and `axisMax`
 * are all multiples of a finished day and `axisMax` never falls below
 * `GOAL_HEADROOM_SCALE`. `fractionBand` in ./robust-stats.ts computes that one.
 *
 * **In FRACTION mode the shaded band and the centre line are NOT DRAWN.** This
 * is the one thing about this shape that a renderer cannot infer, so it is
 * settled here. In raw space the band says "what most people log" — an amount,
 * with no virtue attached to being inside it. Normalised, the same shading says
 * "how far through their own day most people get", which is a follow-through
 * distribution, and "my days land below the band" is exactly the
 * characterisation the no-low-side-flag rule (see
 * {@link ComparisonMemberSeries.aboveAxis}) exists to prevent. The 1.0 goal
 * line does the band's reference job there. The band is still COMPUTED, because
 * the trimming is what stops one wild day setting `axisMax` — computed, and not
 * rendered.
 *
 * **AND NOTHING IS PAID OUT FOR REACHING THAT LINE.** Crossing 1.0 changes no
 * colour, adds no marker, sets no completed state, and unlocks no check, tick
 * or flourish — a reached goal is drawn exactly as an approached one, and the
 * line is a reference the eye uses, never a threshold the interface rewards.
 *
 * This is what makes a shared axis of goal-fractions safe at all, and the
 * argument is worth having in front of you before somebody adds the tick.
 * Fractions equalise people whose goals are wildly different sizes: somebody
 * whose goal is two glasses draws a bar as tall for two glasses as somebody
 * whose eight-glass day draws for eight. (As tall, never FULL — at their goal
 * a bar reaches the 1.0 line, which is 80% of the axis or lower, and the
 * headroom above it is the whole of `GOAL_HEADROOM_SCALE`.) That is only
 * harmless because
 * the height buys nothing and every printed number stays raw and in its owner's
 * own unit ({@link ComparisonAxis}) — "2 cups" next to "8 cups" is legible, and
 * a reader can see for themselves what each person's day was. Pay something out
 * at the line and the small goal becomes the winning move: the group is now
 * ranked by who set the most reachable target, which is both a leaderboard and
 * an incentive to aim lower.
 *
 * A finished/unfinished visual state is the same thing wearing a friendlier
 * face. It is a per-person verdict rendered to everybody else in the
 * comparison, and it is precisely what `aboveAxis` refuses to be. DESIGN.md
 * sanctions "a gentle check on completion" elsewhere in the product, and that
 * is right where a person is looking at their OWN day alone — it does not carry
 * into a surface where other people are reading it.
 */
export const ComparisonBand = z.object({
  /** The median the chart centres on — the whole sample's, so it is the same
   *  reference the outlier verdicts were judged against. Not drawn in fraction
   *  mode; see the note above. */
  center: z.number(),
  /** Smallest ordinary value — the bottom of "what most people log". */
  low: z.number(),
  /** Largest ordinary value — the top of it. Both are real observations, not a
   *  computed interval around the centre. */
  high: z.number(),
  /** Suggested y-axis top: covers every NON-outlier value plus a little
   *  headroom, and is never 0. In VALUE mode it never falls below the shared
   *  `target`; in FRACTION mode there is no shared target to clear and it never
   *  falls below `GOAL_HEADROOM_SCALE` instead, so the 1.0 goal line sits at
   *  80% of the height for a group logging at or under their goals and LOWER
   *  as they routinely overshoot (45% at 2×, 30% at 3×). That descent is
   *  intended — see `GOAL_HEADROOM_SCALE` in ./robust-stats.ts, which has the
   *  function and the argument. Read `1/axisMax`; never assume 80%. */
  axisMax: z.number(),
  /** At least one value sits ABOVE `axisMax` and must be drawn clamped with a
   *  marker. An unusually LOW value does not set this — it is inside the axis
   *  already and needs no special drawing. */
  hasOutliers: z.boolean(),
  /**
   * What the four numbers above are measured in — see {@link ComparisonAxis}.
   *
   * **It rides on the BAND because it disambiguates the band's own numbers.**
   * `axisMax: 1.25` is a quarter past everybody's own goal in one reading and
   * one and a quarter glasses of water in the other, and the band is already
   * what travels into the chart.
   *
   * DEFAULTED to `value`, so every payload written before fraction mode existed
   * parses to exactly what it always meant and no reader is left with an absent
   * case to interpret. On the wire it is optional; off the parse it is not.
   */
  axis: ComparisonAxis.default("value"),
});
export type ComparisonBand = z.infer<typeof ComparisonBand>;

/**
 * A single day's value sitting ABOVE `band.axisMax` — enough to draw it and say
 * whose day it is, without the renderer re-deriving anything. High side only,
 * for the same reason `aboveAxis` is: a low day has nothing to clamp.
 *
 * **ONE MARKER PER POINT IS THE WRONG READING, and it is the reading this array
 * invites.** Where a member's {@link ComparisonMemberSeries.aboveAxis} is true,
 * their points are not a scatter of separate exceptions — they are THAT
 * MEMBER'S OFF-SCALE SERIES, and must be drawn once, as one series, labelled
 * with their real number. Draw them individually and the person the feature was
 * built to show separately gets about thirty "beyond the chart" badges a month,
 * which is scorekeeping about one member dressed up as chart furniture. Someone
 * who logs twenty glasses a day among people logging twelve is not having
 * thirty exceptional days; they are having their ordinary days, higher up.
 *
 * Points belonging to a member whose `aboveAxis` is FALSE are the other case,
 * and there the per-day marker is right: a genuinely unusual day for someone
 * whose typical day fits on the axis.
 */
export const ComparisonOutlierPoint = z.object({
  userId: z.string(),
  day: z.iso.date(),
  /**
   * The RAW value logged that day, in this member's own
   * {@link ComparisonMemberSeries.unit} — never a fraction, in either mode.
   *
   * **So the verdict and the label live in different spaces, deliberately.**
   * Whether this point cleared `band.axisMax` was decided in the band's own
   * units, which is fraction space when {@link ComparisonBand.axis} says so —
   * the renderer positions it by dividing by that member's own `goal`. What a
   * person READS is this number: the amount they actually logged, never a
   * percentage (see {@link ComparisonAxis}).
   */
  value: z.number(),
});
export type ComparisonOutlierPoint = z.infer<typeof ComparisonOutlierPoint>;

/**
 * Everything one chart needs in one response: who is in it, what they logged,
 * and how to scale it. `from`/`to` are inclusive local days, echoed back so a
 * late response can be matched to the window that asked for it.
 *
 * **`comparison.members` and `series` can differ in LENGTH and in ORDER, so
 * join them on `userId` and never by index.** The first is everybody in the
 * comparison, watchers included; the second is the participants alone, because
 * a watcher has no days (see {@link ComparisonMemberKind}). Expect members with
 * no series at all.
 *
 * Equal length proves nothing, and that is the trap worth spelling out. The two
 * arrays are sorted by `joinedAt` with DIFFERENT tiebreakers — members by
 * display NAME, series by USER ID — and the series is additionally capped at
 * fifty while the member list is not. So two people who joined in the same
 * instant can sit in opposite orders in arrays of identical length, and an
 * index zip then prints one person's name over another person's numbers. That
 * is the harm this paragraph exists to prevent, and it long predates watchers:
 * it is reachable in any comparison at all.
 *
 * `outlierPoints` is grouped BY MEMBER before it is drawn, never iterated flat:
 * a member with `aboveAxis` renders as a single off-scale series carrying their
 * real number, and only the remaining points — days that stand out for someone
 * whose typical day fits on the axis — become individual markers. See
 * {@link ComparisonOutlierPoint}; drawing the array flat is the one mistake
 * this payload makes easy and should not.
 */
export const ComparisonSeriesResponse = z.object({
  comparison: TrackerComparison,
  from: z.iso.date(),
  to: z.iso.date(),
  series: z.array(ComparisonMemberSeries),
  band: ComparisonBand,
  outlierPoints: z.array(ComparisonOutlierPoint),
});
export type ComparisonSeriesResponse = z.infer<typeof ComparisonSeriesResponse>;
