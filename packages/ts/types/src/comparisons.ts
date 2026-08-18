// One metric watched side by side: the comparison, its members, the band
// they are read against, and the DTOs that shape it.

import { z } from "zod";
import { PublicUser } from "./social.js";

// ── Tracker comparisons: one metric, watched side by side ────────────────────
//
// A comparison is a NAMED METRIC — "Water", "Gym visits" — that friends or a
// circle agree to watch together. Each PARTICIPANT binds ONE of their OWN
// trackers to it, so the only series that ever leaves an account is the single
// one its owner picked, reaching only people whose invitation they accepted.
// WATCHERS bind nothing and only read. The design is argued in
// docs/COMPARISONS.md; four rules every surface below inherits:
//
//  1. The audience is one `scope` enum plus ONE `audienceId` — a new audience
//     is a new value, never a new column (`AddAvailabilityGrantRequest` in
//     availability.ts models the same circle-or-person axis).
//  2. Declining or leaving DELETES the member row. There is no `declined`
//     status to keep.
//  3. A friend-scope comparison is readable only while the friendship is live
//     and accepted, re-checked by the API on EVERY read — an "accepted" member
//     row is not evidence that the relationship still exists.
//  4. Watching is opted into exactly as contributing is: a watcher ACCEPTED an
//     invitation, and there is no other door in. The status machine is
//     identical for both kinds; only the binding requirement differs.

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
 * What a member DOES: contribute a series, or read one. A **participant** binds
 * one of their OWN trackers and appears in {@link ComparisonMemberSeries} and
 * {@link ComparisonBand}; a **watcher** binds nothing, appears in no series, and
 * moves no statistic drawn from either.
 *
 * ABSENT reads as `participant` everywhere — every row predating watchers is one
 * (see {@link isComparisonParticipant}). The only direction that moves is
 * watcher → participant, by binding ({@link BindComparisonTrackerRequest}); the
 * reverse is deliberately closed, and a participant whose tracker is DELETED
 * stays a participant with an empty series. NOT the same axis as
 * {@link ComparisonRole}: `role` is who may act, `kind` is who is in the
 * numbers. See docs/COMPARISONS.md §"Participants and watchers".
 */
export const ComparisonMemberKind = z.enum(["participant", "watcher"]);
export type ComparisonMemberKind = z.infer<typeof ComparisonMemberKind>;

/**
 * Read a member's kind where it may be ABSENT — every row stored before watchers
 * existed, and anything that has not been through {@link ComparisonMember}'s
 * parse (a stored row, most of all).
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
 * goal line, invite, delete. Power over one's OWN row (bind, rebind, leave) is
 * total regardless and needs no role.
 *
 * `owner` is DERIVED stewardship, not authorship: {@link TrackerComparison.owner}
 * is the historical creator, while the steward is recomputed on every read and
 * falls to the earliest-joined live accepted member once the creator stops being
 * one. The server projects `owner` **only onto the requesting user's own member
 * row** — every other row says `member`, so its absence tells everybody the same
 * thing rather than revealing that a steward is hidden behind a block. "May I
 * act?" is exactly: does MY OWN row say `owner`. See docs/COMPARISONS.md §"Who
 * may act".
 */
export const ComparisonRole = z.enum(["owner", "member"]);
export type ComparisonRole = z.infer<typeof ComparisonRole>;

/**
 * One member, as the VIEWER is allowed to see them — a per-viewer projection,
 * not the stored row. `trackerId` and `role` are confined to the viewer's own
 * row (each says why); `kind` is expressly NOT, and must not become so. WHICH
 * ROWS appear is per-viewer too: a member hidden by a block, or whose own
 * consent has lapsed, is absent entirely, and nobody is told which of the two it
 * was. See docs/COMPARISONS.md §"Everything here is per-viewer".
 */
export const ComparisonMember = z.object({
  user: PublicUser,
  status: ComparisonMemberStatus,
  /**
   * Whether this member contributes a series or only reads one — see
   * {@link ComparisonMemberKind}.
   *
   * **Unlike `trackerId` and `role`, this is NOT confined to the viewer's own
   * row, and it must not be:** anyone whose days are in this chart is owed the
   * knowledge of who receives them.
   *
   * DEFAULTED rather than optional, so a payload from an API predating watchers
   * parses to `participant` and no reader is left with an absent case. On the
   * STORED row the same field is optional, since nothing parses it on the way
   * out of the database; that is what {@link isComparisonParticipant} is for.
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
   * own row**, and absent on everybody else's. Another member's tracker id
   * addresses a record in their private tracker list, and handing it out would
   * turn a shared metric into a handle on the account behind it.
   */
  trackerId: z.string().optional(),
  /**
   * Whether this member has bound a tracker at all — the difference between "Sam
   * logs nothing" and "Sam hasn't picked a tracker yet", which is the part other
   * members legitimately need.
   *
   * **Read `kind` first.** For a WATCHER this is always false and means neither:
   * they bound nothing because there was never anything for them to bind, and
   * "hasn't picked a tracker yet" invents a wait nobody is in.
   */
  hasBound: z.boolean(),
});
export type ComparisonMember = z.infer<typeof ComparisonMember>;

/**
 * A comparison from the viewer's side, members embedded — the same shape
 * `Circle` uses (see circles.ts), so the list and the detail view are one
 * payload. `unit`, `emoji` and `target` describe the SHARED metric, not any one
 * person's tracker: this is the name everyone sees.
 *
 * `members` carries EVERYBODY, watchers included (see
 * {@link ComparisonMemberKind}), so it is never SHORTER than
 * {@link ComparisonSeriesResponse.series} — and equal length is never permission
 * to zip the two. See that field.
 */
export const TrackerComparison = z.object({
  id: z.string(),
  scope: ComparisonScope,
  /**
   * The audience this comparison is scoped to, read through `scope`: a CIRCLE
   * id when `scope` is "circle", and ABSENT for "friend", whose audience is
   * exactly its member rows. One field for every kind. NOT `target` below —
   * this identifies WHO is comparing, that is the number they compare against.
   */
  audienceId: z.string().optional(),
  /**
   * User id of whoever CREATED it. Historical, never reassigned, and identical
   * whoever is asking.
   *
   * **It is NOT who may act on the comparison, so never gate Edit, Invite or
   * Delete on `owner === signedInUser`.** Those are the viewer's own member
   * row's `role === 'owner'` (see {@link ComparisonRole}); reading this instead
   * strips all three from the very person the server would let use them the
   * moment a creator walks away. Nor is it ATTRIBUTION: "started by" off this
   * field can credit somebody who left long ago.
   *
   * **LEAVE is the exception, and the only one** — the server refuses it to
   * whoever created the comparison (they delete instead), so THAT affordance is
   * gated on this field and reading `role` for it is the mistake. `role` says
   * `owner` for whichever member is currently steward, so a Leave button hidden
   * on `role` disappears for an heir, who is exactly the person allowed to
   * leave. See docs/COMPARISONS.md §"Who may act".
   */
  owner: z.string(),
  name: z.string().min(1).max(80),
  /**
   * "glasses", "visits", "min" — the SHARED DEFAULT unit, and the label on a
   * VALUE-mode axis. Matches `Tracker.unit`'s budget (see trackers.ts) so a
   * tracker's own unit can be offered as the default.
   *
   * **It labels the shared metric, not anybody's numbers.** A participant whose
   * own bound tracker names a unit speaks in THAT one
   * ({@link ComparisonMemberSeries.unit}); this is the fallback, and the
   * compatibility test for the shared `target` below (see {@link sameUnit},
   * {@link memberCriterion}). On a FRACTION-mode axis it labels nothing at all —
   * every number there is a multiple of its own owner's day.
   */
  unit: z.string().max(24).optional(),
  emoji: z.string().max(16).optional(),
  /**
   * An optional SHARED daily goal — the number, not the audience (that is
   * `audienceId` above). ABSENT means the group is simply watching, with
   * nothing to fall short of.
   *
   * **It is the DEFAULT, not the override.** A participant who set a target on
   * their own bound tracker is measured against THAT, and this applies only
   * where the two units are compatible: {@link memberCriterion} is the whole
   * rule, {@link ComparisonMemberSeries.goal} its answer.
   *
   * Neither direction writes anything. It never overwrites the private goal
   * anybody set for themselves, and a member's private goal never becomes
   * anybody else's either.
   */
  target: z.number().nonnegative().optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime().optional(),
  members: z.array(ComparisonMember),
});
export type TrackerComparison = z.infer<typeof TrackerComparison>;

/**
 * Start a comparison, binding your own tracker in the same act — a comparison
 * whose creator picked no series does not exist, so the two are one request.
 * Also the shape a manual form and an LLM tool both fill, field for field.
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
export const CreateComparisonRequest = z.object({
  scope: ComparisonScope,
  /** Who this is with — a circle id or a friend's user id, read through
   *  `scope`. Never both, and never a second field. Not `target` below, which
   *  is the daily goal. */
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
   * {@link BindComparisonTrackerRequest}. A create form is the first place
   * anybody meets that, so it is the first place that should say so.
   */
  trackerId: z.string(),
  /**
   * What the people being INVITED join as — see {@link ComparisonMemberKind}.
   * ABSENT means participant. One kind per invitation, since an invitation is
   * one act; invite again with {@link InviteToComparisonRequest} to mix them.
   *
   * It does NOT apply to the CREATOR, who is always a participant, so no
   * comparison can exist with nobody having agreed to be seen — and
   * `inviteAs: "watcher"` is exactly the accountability arrangement.
   *
   * OPTIONAL rather than defaulted, unlike {@link ComparisonMember.kind}: the
   * service is its only reader, at the one moment it writes the invited rows, so
   * there is no filter anywhere a missing value could silently fall out of.
   */
  inviteAs: ComparisonMemberKind.optional(),
});
export type CreateComparisonRequest = z.infer<typeof CreateComparisonRequest>;

/**
 * Edit the shared metric — the current STEWARD only, enforced server-side. A
 * client offers the form from its OWN member row's `role`, never from
 * {@link TrackerComparison.owner}, which is wrong in both directions (see
 * {@link ComparisonRole}).
 *
 * Picked from {@link CreateComparisonRequest} rather than re-declared, so the
 * two can never disagree about what a name or a target is. `scope`,
 * `audienceId`, `trackerId` and `inviteAs` are excluded on purpose: a different
 * audience is a different comparison, rebinding is
 * {@link BindComparisonTrackerRequest}'s job on the caller's own row, and what
 * somebody joined AS is settled by their own accept.
 *
 * **Absent leaves the stored value alone; `null` CLEARS it.** The update is a
 * merge, so an omitted key keeps what is stored and there would otherwise be no
 * way back — the reason every clearable field in these types is nullable (see
 * `UpdateProjectRequest` in projects.ts). `target: null` clears the shared goal;
 * `target: 0` is a goal of zero, a different statement and not the eraser.
 *
 * **Clearing removes only the DEFAULT, and a steward's form must not promise
 * more:** a member with a target on their own tracker keeps their "8 of 12" (see
 * {@link TrackerComparison.target}). See docs/COMPARISONS.md §"Clearing the
 * shared target".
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
 * watching, become a PARTICIPANT in the same act, with no separate promotion
 * step. Accepting has its own shape ({@link AcceptComparisonRequest}), since a
 * watcher accepts with no tracker at all.
 *
 * **This is something a MEMBER does: an unanswered invitation is REFUSED here**,
 * with a `BadRequestException` from the service. Binding sets `kind` to
 * participant in the same statement as the tracker, which would overwrite what a
 * PENDING row is still recording — the watcher door somebody was offered — and
 * it would not let them in either, because binding never touches `status`. So
 * read the viewer's own member row's `status` first and send
 * {@link AcceptComparisonRequest} instead, which carries the same `trackerId`
 * and settles both at once; the sibling warning on that type is the other half
 * of the same rule.
 *
 * **Binding shares the tracker's UNIT and TARGET, not only its daily numbers.**
 * They resolve into this member's criterion ({@link memberCriterion}) and reach
 * everybody as {@link ComparisonMemberSeries.unit} and `.goal`, so a form
 * describing the older, narrower share describes a consent nobody gave. The
 * tracker's NAME and its id still never leave the account. Every door into
 * contributing shares the same thing, and it does not stop at these forms: the
 * bound tracker's unit and target stay editable from the ordinary tracker form,
 * which carries no comparison context at all (`Tracker.target` in trackers.ts).
 * docs/COMPARISONS.md §"Binding a tracker" argues the widening.
 *
 * `trackerId` stays REQUIRED: there is deliberately no way to spell "unbind" — a
 * participant may not quietly stop contributing while carrying on watching (see
 * {@link ComparisonMemberKind}) — so the exit for someone who is done is to
 * leave.
 */
export const BindComparisonTrackerRequest = z.object({
  trackerId: z.string(),
});
export type BindComparisonTrackerRequest = z.infer<
  typeof BindComparisonTrackerRequest
>;

/**
 * Accept an invitation to a comparison. `trackerId` is the one field in this
 * file whose ABSENCE means something:
 *
 *  - **present** — joining as a participant, and this is the tracker of yours
 *    that counts. Somebody invited to WATCH who sends one is joining as a
 *    participant instead; that is the upgrade, and it is theirs to make.
 *  - **absent** — joining as a watcher: you will see the participants' days and
 *    contribute none of your own.
 *
 * **Sending one shares that tracker's UNIT and TARGET, not only its daily
 * numbers** ({@link BindComparisonTrackerRequest} argues it), and this is the
 * moment somebody first agrees to that.
 *
 * **Which form to offer is on the viewer's OWN member row's `kind`** (see
 * {@link ComparisonMember}), which a PENDING row already carries — read it
 * rather than building a form that can only be refused.
 *
 * **This is the only door into a PENDING row, whichever kind it carries.**
 * {@link BindComparisonTrackerRequest} refuses one — it is a member's call — so
 * a `trackerId` belongs here while the invitation is unanswered, and the service
 * writes the acceptance and the binding in one statement rather than leaving a
 * window where somebody counts as in with no series. On a row that has already
 * accepted, sending one is exactly a rebind — so a client that always sends the
 * id HERE is never wrong, and one that always binds is wrong for every pending
 * invitee.
 *
 * **The pairing is checked by the SERVICE with a `BadRequestException`, not a
 * `.refine()`** — the same reason as {@link CreateComparisonRequest}. Somebody
 * invited as a PARTICIPANT is refused without a `trackerId`: nobody is turned
 * into a watcher because a body was empty.
 */
export const AcceptComparisonRequest = z.object({
  trackerId: z.string().optional(),
});
export type AcceptComparisonRequest = z.infer<typeof AcceptComparisonRequest>;

/**
 * Invite more people. Ids, not emails: a comparison is only ever offered to
 * someone the inviter already shares a friendship or a circle with, so there is
 * nobody to reach who does not already have an account.
 *
 * **Shared with the MEDIA comparison** (media-comparisons.ts), which declares no
 * invitation type of its own: naming people and the kind they join as is one
 * question with one answer, and a second identical type is the clone AI.md's
 * reuse rule exists to prevent. So a change here reaches both features — which
 * is the point, and worth knowing before making one.
 */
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
 * One PARTICIPANT's numbers over the requested window — accepted participants
 * only, and only those the REQUESTING VIEWER may see, so this array is
 * PER-VIEWER exactly as {@link ComparisonBand} is. A WATCHER never appears (see
 * {@link ComparisonMemberKind}); nor does a pending invitee, a participant who
 * has not bound a tracker, or a member hidden by a block or a lapsed consent.
 *
 * A participant who bound a tracker but logged NOTHING still appears, with empty
 * `counts`, `typical: 0` and `total: 0` — leaving them out would read as having
 * left the comparison. Absence is never a low score (see `aboveAxis`).
 *
 * **A single entry is a complete answer, not a half-loaded one.** One
 * participant with any number of watchers is a first-class arrangement, so
 * nothing may treat a one-line chart as an error or an empty state.
 *
 * **Each entry carries its OWN completion criterion — `unit` and `goal`** —
 * because one person counts cups against twelve while another counts litres
 * against eight. {@link memberCriterion} resolves each pair server-side, so no
 * client re-derives it differently.
 */
export const ComparisonMemberSeries = z.object({
  userId: z.string(),
  /**
   * Local `YYYY-MM-DD` → that day's value, mirroring `TrackerData` (see
   * trackers.ts).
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
   * so their summary is drawn CLAMPED at the ceiling with a marker rather than
   * to scale — a drawing instruction, deliberately not a verdict about a person.
   *
   * There is no low-side flag, and there must not be: nothing needs clamping at
   * the bottom of a chart, so the only thing a renderer could do with one is
   * characterise somebody as "behind". FALSE by construction for a member who
   * logged nothing — `typical` is 0 and 0 is never above the axis.
   *
   * In FRACTION mode the authoritative computation is `typical / goal`: this
   * member's own summary over their own criterion. Never re-median normalised
   * values — see `fractionBand` in ./robust-stats.ts.
   */
  aboveAxis: z.boolean(),
  /**
   * The unit THIS member's numbers speak — their own bound tracker's, falling
   * back to the comparison's shared one, resolved by {@link memberCriterion};
   * ABSENT when neither names one, and the numbers are then simply numbers.
   *
   * Per member rather than per comparison because they genuinely differ, and
   * nothing anywhere converts between them: a criterion is a PAIR, and three is
   * only three in litres. It is a member's own tracker's unit crossing to the
   * audience, and that widening is deliberate (see
   * {@link BindComparisonTrackerRequest}); the tracker's NAME and id still never
   * leave the account.
   *
   * OPTIONAL, never defaulted — a payload written before criteria were resolved
   * per member carries no unit, and "the shared one" is a guess a reader must
   * not make on the server's behalf.
   */
  unit: z.string().max(24).optional(),
  /**
   * This member's resolved daily criterion — the denominator behind a row that
   * reads "8 of 12", stated in `unit` above. {@link memberCriterion} decides it:
   * their own tracker's target when they set one, otherwise the shared
   * {@link TrackerComparison.target}, and that fallback only where the units
   * agree.
   *
   * **Named `goal`, not `target`, on purpose** — it is the ANSWER those two
   * stored targets produced for this one member, not a third place to set one.
   *
   * ABSENT means there is nothing here to be a fraction OF, and that includes an
   * explicit target of ZERO: an abstinence or reduction goal is a real thing to
   * have set, and still not a denominator.
   *
   * **A drawing input, never printed as a percentage** — see
   * {@link ComparisonAxis}, where that refusal is argued.
   */
  goal: z.number().positive().optional(),
});
export type ComparisonMemberSeries = z.infer<typeof ComparisonMemberSeries>;

/**
 * Whether two unit labels name the same thing — asked only to decide whether
 * one side's NUMBER may be used as the other side's denominator.
 *
 * Case-insensitive and trimmed ("Cups", "cups" and " cups " are one unit typed
 * three ways), but only exact-after-normalisation counts: nothing here knows
 * that "l" is "litres" or that a cup is 240ml.
 *
 * **ABSENT on either side is COMPATIBLE, and a blank label is absent** —
 * somebody who never named a unit has not contradicted the group's. The refusal
 * this exists for is narrow: a tracker that explicitly names a DIFFERENT unit
 * from the comparison's.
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
 *  names nothing, and {@link sameUnit} and {@link memberCriterion} must agree
 *  about that. Never normalises the value it keeps: the label belongs to
 *  whoever typed it, and only the COMPARISON is case-insensitive. */
function namedUnit(u: string | undefined): string | undefined {
  return u !== undefined && u.trim().length > 0 ? u : undefined;
}

/**
 * One member's completion criterion: the unit their numbers speak, and the
 * daily goal those numbers are a fraction of. The single answer that fills both
 * {@link ComparisonMemberSeries.unit} and `.goal`, resolved server-side so that
 * no two clients derive it differently.
 *
 * **Unit and goal travel together, always.** A number is only meaningful in the
 * unit it was stated in — 12 is not a goal, 12 cups is — so returning the two as
 * one value is what makes one person's litres and another's twelve unpairable.
 * Four rules, in order:
 *
 *  1. **The unit is the member's own, falling back to the shared one**; absent
 *     when neither names one, a blank label counting as absent exactly as in
 *     {@link sameUnit}.
 *  2. **A member who set a target on their own tracker is measured against it**,
 *     and the shared default is not consulted at all. A target of ZERO resolves
 *     to NO goal — an abstinence goal cannot be a denominator.
 *  3. **Otherwise the shared default applies, IF the units are compatible.** A
 *     tracker naming a different unit gets no fallback: "3 of 12 litres" from a
 *     12 that meant cups is a lie told in the product's own voice.
 *  4. **A DELETED tracker (`null`) has nothing of their own**, so it falls
 *     through rules 1–3 with vacuous compatibility and takes the shared default.
 *
 * Pure, total, never throws: an absent goal is a first-class answer, and a
 * member without one is not dropped from the drawing — the whole chart falls
 * back to value mode instead (see {@link ComparisonAxis}). See
 * docs/COMPARISONS.md §"Units and goals".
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
 * What a comparison's numbers are being MEASURED IN — keyed by an enum so a
 * third reading is a value rather than a second flag.
 *
 *  - **value** — the raw metric, everybody on one axis. Honest only when
 *    everybody is counting the same thing.
 *  - **fraction** — each contributor's days divided by their OWN daily goal, so
 *    1.0 is a finished day whatever it is measured in, and eight of twelve cups
 *    sits at exactly the height three of eight litres does.
 *
 * **Fraction mode is all-or-nothing, and value mode is the fallback:** it
 * applies only when the drawn set is non-empty AND every drawable member has a
 * resolved goal ({@link memberCriterion}). Nobody is dropped from the picture
 * for not having one.
 *
 * **Whichever is in force, a PERCENTAGE IS NEVER PRINTED — not in a row, a
 * tooltip, an axis rail, a band label, a marker or a text alternative.** The
 * fraction is geometry only; every number a person reads stays raw and in its
 * owner's own unit. This is the load-bearing refusal of the whole shape, argued
 * in docs/COMPARISONS.md §"Two axes".
 */
export const ComparisonAxis = z.enum(["value", "fraction"]);
export type ComparisonAxis = z.infer<typeof ComparisonAxis>;

/**
 * The shape of the chart itself, computed by `robustBand` in ./robust-stats.ts
 * over the per-(participant, day) CLOUD of positive values — every logged day in
 * the window belonging to the PARTICIPANTS in {@link ComparisonMemberSeries}, in
 * one flat sample, not a banding of their typicals. Days with no log are ABSENT
 * from that cloud, and a stored 0 means un-logged so it is filtered out too.
 * Watchers have no days and cannot move the centre, the edges or `axisMax`.
 *
 * **The cloud is exactly the series the viewer receives, so THE BAND IS
 * PER-VIEWER.** Participants hidden from the requesting viewer contribute
 * nothing — letting a blocked person's days scale the axis would leak them
 * through the axis — so two viewers can honestly see different centres, edges
 * and `axisMax` for the same comparison and window. **Nothing may cache a band
 * per (comparison, window) as though it were canonical, or hand one viewer's
 * band to another: a cache key that omits the viewer is a leak.**
 *
 * The point is that ONE enormous value does not rescale everyone else's ordinary
 * one into the floor of the chart; anything past the axis is drawn clamped with
 * a marker.
 *
 * `axis` says what every number below is measured in, and in FRACTION mode the
 * cloud was normalised first (`fractionBand` in ./robust-stats.ts). Two rules a
 * renderer cannot infer and so are settled here: **in FRACTION mode the shaded
 * band and the centre line are NOT DRAWN** — the 1.0 goal line does the
 * reference job — and **NOTHING IS PAID OUT FOR REACHING THAT LINE**: no colour,
 * marker, completed state, check or flourish. Both refusals are argued in
 * docs/COMPARISONS.md §"Two axes"; together they are what makes a shared axis of
 * goal-fractions safe at all.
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
   *  `target`; in FRACTION mode never below `GOAL_HEADROOM_SCALE`
   *  (./robust-stats.ts), so the 1.0 goal line sits at 80% of the height at that
   *  floor and LOWER as a group routinely overshoots. That descent is intended.
   *  Read `1/axisMax`; never assume 80%. */
  axisMax: z.number(),
  /** At least one value sits ABOVE `axisMax` and must be drawn clamped with a
   *  marker. An unusually LOW value does not set this — it is inside the axis
   *  already and needs no special drawing. */
  hasOutliers: z.boolean(),
  /**
   * What the four numbers above are measured in — see {@link ComparisonAxis}. It
   * rides on the BAND because it disambiguates the band's own numbers:
   * `axisMax: 1.25` is a quarter past everybody's own goal in one reading and
   * one and a quarter glasses of water in the other.
   *
   * DEFAULTED to `value`, so every payload written before fraction mode existed
   * parses to exactly what it always meant. Optional on the wire; not off the
   * parse.
   */
  axis: ComparisonAxis.default("value"),
});
export type ComparisonBand = z.infer<typeof ComparisonBand>;

/**
 * A single day's value sitting ABOVE `band.axisMax` — enough to draw it and say
 * whose day it is. High side only, for the same reason `aboveAxis` is: a low day
 * has nothing to clamp.
 *
 * **ONE MARKER PER POINT IS THE WRONG READING, and it is the reading this array
 * invites.** Where a member's {@link ComparisonMemberSeries.aboveAxis} is true,
 * their points are THAT MEMBER'S OFF-SCALE SERIES and must be drawn once, as one
 * series, labelled with their real number — otherwise the person the feature was
 * built to show separately collects about thirty "beyond the chart" badges a
 * month. Points from a member whose `aboveAxis` is FALSE are the other case, and
 * there the per-day marker is right. See docs/COMPARISONS.md §"Drawing rules".
 */
export const ComparisonOutlierPoint = z.object({
  userId: z.string(),
  day: z.iso.date(),
  /**
   * The RAW value logged that day, in this member's own
   * {@link ComparisonMemberSeries.unit} — never a fraction, in either mode.
   *
   * **The verdict and the label live in different spaces, deliberately.**
   * Whether this point cleared `band.axisMax` was decided in the BAND's units
   * (fraction space when {@link ComparisonBand.axis} says so, the renderer
   * dividing by that member's own `goal`); what a person READS is this number,
   * never a percentage (see {@link ComparisonAxis}).
   */
  value: z.number(),
});
export type ComparisonOutlierPoint = z.infer<typeof ComparisonOutlierPoint>;

/**
 * Everything one chart needs in one response: who is in it, what they logged,
 * and how to scale it. `from`/`to` are inclusive local days, echoed back so a
 * late response can be matched to the window that asked for it.
 *
 * **`comparison.members` and `series` can differ in LENGTH and in ORDER, so join
 * them on `userId` and never by index.** The first is everybody, watchers
 * included; the second is the participants alone (see
 * {@link ComparisonMemberKind}), so expect members with no series at all. Equal
 * length proves nothing: the two are sorted by `joinedAt` with DIFFERENT
 * tiebreakers — members by display NAME, series by USER ID — and the series is
 * capped at fifty while the member list is not, so an index zip can print one
 * person's name over another person's numbers.
 *
 * `outlierPoints` is grouped BY MEMBER before it is drawn, never iterated flat —
 * see {@link ComparisonOutlierPoint}. docs/COMPARISONS.md §"Drawing rules" has
 * both rules in full.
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
