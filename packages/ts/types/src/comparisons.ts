// One metric watched side by side: the comparison, its members, the band they
// are read against, and the DTOs that shape it. The design — the four decisions
// every shape here inherits, who may act, units and goals, the two axes — is
// argued in docs/COMPARISONS.md.

import { z } from "zod";
import { PublicUser } from "./social.js";

/** Who a comparison is shared with. A new audience is a new value here, never a
 *  new column on the comparison. */
export const ComparisonScope = z.enum(["friend", "circle"]);
export type ComparisonScope = z.infer<typeof ComparisonScope>;

/** Where a MEMBER stands. Only two, deliberately: declining or leaving DELETES
 *  the row rather than parking it in a third. */
export const ComparisonMemberStatus = z.enum(["pending", "accepted"]);
export type ComparisonMemberStatus = z.infer<typeof ComparisonMemberStatus>;

/** Who is in the numbers, as against {@link ComparisonRole}'s who may act.
 *  ABSENT reads as `participant` everywhere — see
 *  {@link isComparisonParticipant}. docs/COMPARISONS.md §"Participants and
 *  watchers". */
export const ComparisonMemberKind = z.enum(["participant", "watcher"]);
export type ComparisonMemberKind = z.infer<typeof ComparisonMemberKind>;

/** Read a member's kind where it may be ABSENT — a row stored before watchers
 *  existed, or anything that has not been through {@link ComparisonMember}'s
 *  parse. **Use this rather than `kind === "participant"`**, which is FALSE for
 *  every legacy row, so a series or a band filtered that way silently drops the
 *  very people it was built to show. */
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
 * `owner` here is DERIVED stewardship, not authorship, and the server projects
 * it **only onto the requesting user's own member row**, so "may I act?" is
 * exactly "does MY OWN row say `owner`". docs/COMPARISONS.md §"Who may act".
 */
export const ComparisonRole = z.enum(["owner", "member"]);
export type ComparisonRole = z.infer<typeof ComparisonRole>;

/** One member, as the VIEWER is allowed to see them — a per-viewer projection,
 *  not the stored row. WHICH ROWS appear is per-viewer too: a member hidden by a
 *  block, or whose own consent has lapsed, is absent entirely, and nobody is
 *  told which of the two it was. docs/COMPARISONS.md §"Everything here is
 *  per-viewer". */
export const ComparisonMember = z.object({
  user: PublicUser,
  status: ComparisonMemberStatus,
  /** **Unlike `trackerId` and `role`, NOT confined to the viewer's own row, and
   *  it must not become so:** anyone whose days are in this chart is owed the
   *  knowledge of who receives them. DEFAULTED, so a payload from an API
   *  predating watchers parses to `participant`; the STORED row's own field is
   *  optional, which is what {@link isComparisonParticipant} is for. */
  kind: ComparisonMemberKind.default("participant"),
  /** Whether the VIEWER may act — see {@link ComparisonRole}. `owner` appears
   *  **only on the viewer's own row**, so it is never a fact about the person
   *  this row describes. */
  role: ComparisonRole,
  /** When they were invited (pending) or accepted — the row's own age. */
  joinedAt: z.iso.datetime(),
  /** Which of the viewer's trackers is bound — **populated ONLY on the viewer's
   *  own row**. Another member's tracker id addresses a record in their private
   *  tracker list, and handing it out would turn a shared metric into a handle
   *  on the account behind it. */
  trackerId: z.string().optional(),
  /** Whether this member has bound a tracker at all — the difference between
   *  "Sam logs nothing" and "Sam hasn't picked a tracker yet". **Read `kind`
   *  first:** for a WATCHER this is false forever and means neither. */
  hasBound: z.boolean(),
});
export type ComparisonMember = z.infer<typeof ComparisonMember>;

/**
 * A comparison from the viewer's side, members embedded. `unit`, `emoji` and
 * `target` describe the SHARED metric, not any one person's tracker.
 *
 * `members` carries EVERYBODY, watchers included, so it is never SHORTER than
 * {@link ComparisonSeriesResponse.series} — and equal length is never permission
 * to zip the two. See that field.
 */
export const TrackerComparison = z.object({
  id: z.string(),
  scope: ComparisonScope,
  /** The audience, read through `scope`: a CIRCLE id when `scope` is "circle",
   *  ABSENT for "friend", whose audience is exactly its member rows. One field
   *  for every kind. NOT `target` below — this is WHO is comparing, that is the
   *  number they compare against. */
  audienceId: z.string().optional(),
  /**
   * User id of whoever CREATED it. Historical, never reassigned, and identical
   * whoever is asking — so it is neither who may act (that is the viewer's own
   * row's `role`) nor ATTRIBUTION, which can credit somebody who left long ago.
   *
   * **LEAVE is the exception, and the only one:** the server refuses the exit to
   * the creator, who deletes instead, so THAT affordance gates on this field and
   * gating it on `role` hides the door from an heir. docs/COMPARISONS.md §"Who
   * may act".
   */
  owner: z.string(),
  name: z.string().min(1).max(80),
  /** The SHARED DEFAULT unit, and the label on a VALUE-mode axis. It labels the
   *  shared metric, not anybody's numbers — a participant whose own bound
   *  tracker names a unit speaks in THAT one
   *  ({@link ComparisonMemberSeries.unit}) — and on a FRACTION-mode axis it
   *  labels nothing at all. */
  unit: z.string().max(24).optional(),
  emoji: z.string().max(16).optional(),
  /** An optional SHARED daily goal — the number, not the audience (that is
   *  `audienceId` above). ABSENT means the group is simply watching. The
   *  DEFAULT, never the override: a participant with a target on their own bound
   *  tracker is measured against THAT ({@link memberCriterion}), and neither
   *  direction ever writes the other. */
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
 * **The SERVICE checks the `scope`/`audienceId` pairing with a
 * `BadRequestException`, not a `.refine()` here**, which would make
 * `.omit()`/`.partial()` throw at module evaluation and take the API down at
 * import, invisibly to `tsc` (see AI.md). On a circle it invites every accepted
 * member except anyone on either side of a block with the caller —
 * symmetrically and silently, so nothing here answers "do these two have a
 * block".
 */
export const CreateComparisonRequest = z.object({
  scope: ComparisonScope,
  /** A circle id or a friend's user id, read through `scope`. Never both, and
   *  never a second field. */
  audienceId: z.string(),
  name: z.string().min(1).max(80),
  unit: z.string().max(24).optional(),
  emoji: z.string().max(16).optional(),
  target: z.number().nonnegative().optional(),
  /** The creator's OWN tracker id, rejected if it belongs to anybody else.
   *  **Naming it here shares that tracker's UNIT and TARGET with everybody
   *  invited, not only its daily numbers** — see
   *  {@link BindComparisonTrackerRequest}. */
  trackerId: z.string(),
  /** What the people being INVITED join as; ABSENT means participant. One kind
   *  per invitation — invite again with {@link InviteToComparisonRequest} to mix
   *  them. It does NOT apply to the CREATOR, who is always a participant, so no
   *  comparison can exist with nobody having agreed to be seen. */
  inviteAs: ComparisonMemberKind.optional(),
});
export type CreateComparisonRequest = z.infer<typeof CreateComparisonRequest>;

/**
 * Edit the shared metric — the current STEWARD only, enforced server-side, and a
 * client offers the form from its OWN member row's `role`, never from
 * {@link TrackerComparison.owner}.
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
 * way back. `target: 0` is a goal of zero, a different statement and not the
 * eraser. Clearing removes only the DEFAULT, and a steward's form must not
 * promise more — a member with a target on their own tracker keeps their
 * "8 of 12". docs/COMPARISONS.md §"Clearing the shared target".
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
 * step.
 *
 * **An unanswered invitation is REFUSED here**, with a `BadRequestException`
 * from the service: binding sets `kind` in the same statement as the tracker,
 * which would overwrite the watcher door a PENDING row is still recording, and
 * would not let them in either, because binding never touches `status`. Send
 * {@link AcceptComparisonRequest} instead — it carries the same `trackerId` and
 * settles both at once.
 *
 * **Binding shares the tracker's UNIT and TARGET, not only its daily numbers**
 * ({@link memberCriterion}), so a form describing the older, narrower share
 * describes a consent nobody gave; the tracker's NAME and id still never leave
 * the account. docs/COMPARISONS.md §"Binding a tracker".
 *
 * `trackerId` stays REQUIRED: there is deliberately no way to spell "unbind", so
 * the exit for someone who is done is to leave.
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
 *    that counts. Somebody invited to WATCH who sends one is upgrading, which is
 *    theirs to do ({@link BindComparisonTrackerRequest} argues the widening).
 *  - **absent** — joining as a watcher: you will see the participants' days and
 *    contribute none of your own.
 *
 * **This is the only door into a PENDING row, whichever kind it carries** —
 * {@link BindComparisonTrackerRequest} refuses one, and on an already-accepted
 * row this is exactly a rebind — so a client that always sends the id HERE is
 * never wrong, and one that always binds is wrong for every pending invitee.
 * Which form to OFFER is on the viewer's own row's `kind`.
 *
 * The pairing is checked by the SERVICE, not a `.refine()`, for the same reason
 * as {@link CreateComparisonRequest}: somebody invited as a PARTICIPANT is
 * refused without a `trackerId`, so nobody is turned into a watcher because a
 * body was empty.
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
 * invitation type of its own — so a change here reaches both features, which is
 * worth knowing before making one.
 */
export const InviteToComparisonRequest = z.object({
  userIds: z.array(z.string()).min(1).max(50),
  /** The same field, meaning and absent case as
   *  {@link CreateComparisonRequest.inviteAs}. */
  inviteAs: ComparisonMemberKind.optional(),
});
export type InviteToComparisonRequest = z.infer<
  typeof InviteToComparisonRequest
>;

/**
 * One PARTICIPANT's numbers over the requested window — accepted participants
 * only, and only those the REQUESTING VIEWER may see, so this array is
 * PER-VIEWER exactly as {@link ComparisonBand} is.
 *
 * A participant who bound a tracker but logged NOTHING still appears, with empty
 * `counts`, `typical: 0` and `total: 0` — leaving them out would read as having
 * left the comparison. **A single entry is a complete answer, not a half-loaded
 * one:** one participant with any number of watchers is a first-class
 * arrangement, so nothing may treat a one-line chart as an error.
 *
 * Each entry carries its OWN completion criterion — `unit` and `goal` — because
 * one person counts cups against twelve while another counts litres against
 * eight. {@link memberCriterion} resolves each pair server-side.
 */
export const ComparisonMemberSeries = z.object({
  userId: z.string(),
  /** Local `YYYY-MM-DD` → that day's value, mirroring `TrackerData` (see
   *  trackers.ts). An ABSENT day is an UN-LOGGED day, never a measured zero:
   *  back-filling the gaps turns "I did not record this" into "I did none of
   *  this", and drags every centre in {@link ComparisonBand} toward the floor. */
  counts: z.record(z.string(), z.number()),
  /** The MEDIAN of this member's POSITIVE days in the window — their ordinary
   *  day, not their average day. 0 when they logged nothing, which means
   *  "nothing to say" rather than "a typical day of zero". */
  typical: z.number(),
  /** Sum over the window. Absent days contribute nothing. */
  total: z.number(),
  /**
   * Whether this member's `typical` sits ABOVE {@link ComparisonBand.axisMax},
   * so their summary is drawn CLAMPED at the ceiling with a marker rather than
   * to scale — a drawing instruction, deliberately not a verdict about a person.
   * There is no low-side flag and there must not be: nothing needs clamping at
   * the bottom of a chart, so the only thing a renderer could do with one is
   * characterise somebody as "behind".
   *
   * In FRACTION mode the authoritative computation is `typical / goal`. Never
   * re-median normalised values — see `fractionBand` in ./robust-stats.ts.
   */
  aboveAxis: z.boolean(),
  /** The unit THIS member's numbers speak — their own bound tracker's, falling
   *  back to the comparison's shared one ({@link memberCriterion}); ABSENT when
   *  neither names one, and the numbers are then simply numbers. Nothing
   *  anywhere converts between them: a criterion is a PAIR, and three is only
   *  three in litres. OPTIONAL, never defaulted — a payload written before
   *  criteria were resolved per member carries no unit, and "the shared one" is
   *  a guess a reader must not make on the server's behalf. */
  unit: z.string().max(24).optional(),
  /** This member's resolved daily criterion — the denominator behind a row that
   *  reads "8 of 12", stated in `unit` above, and decided by
   *  {@link memberCriterion}. **Named `goal`, not `target`, on purpose:** it is
   *  the ANSWER two stored targets produced for this one member, not a third
   *  place to set one. ABSENT means there is nothing here to be a fraction OF,
   *  an explicit target of ZERO included. A drawing input, never printed as a
   *  percentage — see {@link ComparisonAxis}. */
  goal: z.number().positive().optional(),
});
export type ComparisonMemberSeries = z.infer<typeof ComparisonMemberSeries>;

/**
 * Whether two unit labels name the same thing — asked only to decide whether one
 * side's NUMBER may be used as the other side's denominator.
 *
 * Case-insensitive and trimmed, but only exact-after-normalisation counts:
 * nothing here knows that "l" is "litres" or that a cup is 240ml. **ABSENT on
 * either side is COMPATIBLE, and a blank label is absent** — somebody who never
 * named a unit has not contradicted the group's. The refusal this exists for is
 * narrow: a tracker that explicitly names a DIFFERENT unit.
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
 *  about that. Never normalises the value it keeps: the label belongs to whoever
 *  typed it, and only the COMPARISON is case-insensitive. */
function namedUnit(u: string | undefined): string | undefined {
  return u !== undefined && u.trim().length > 0 ? u : undefined;
}

/**
 * One member's completion criterion: the unit their numbers speak, and the daily
 * goal those numbers are a fraction of. The single answer that fills both
 * {@link ComparisonMemberSeries.unit} and `.goal`, resolved server-side so that
 * no two clients derive it differently.
 *
 * **Unit and goal travel together, always** — 12 is not a goal, 12 cups is — so
 * returning the two as one value is what makes one person's litres and another's
 * twelve unpairable. The four numbered rules the branches below cite are
 * docs/COMPARISONS.md §"Units and goals".
 *
 * Pure, total, never throws: an absent goal is a first-class answer, and a
 * member without one is not dropped from the drawing — the whole chart falls
 * back to value mode instead (see {@link ComparisonAxis}).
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
 * What a comparison's numbers are being MEASURED IN: the raw metric, or each
 * contributor's days over their OWN daily goal — so eight of twelve cups sits at
 * exactly the height three of eight litres does.
 *
 * **Fraction is all-or-nothing and value is the fallback:** it applies only when
 * the drawn set is non-empty AND every drawable member has a resolved goal
 * ({@link memberCriterion}). Nobody is dropped from the picture for lacking one.
 *
 * **Whichever is in force, a PERCENTAGE IS NEVER PRINTED — not in a row, a
 * tooltip, an axis rail, a band label, a marker or a text alternative.** The
 * fraction is geometry only. docs/COMPARISONS.md §"Two axes" argues it.
 */
export const ComparisonAxis = z.enum(["value", "fraction"]);
export type ComparisonAxis = z.infer<typeof ComparisonAxis>;

/**
 * The shape of the chart itself, computed by `robustBand` in ./robust-stats.ts
 * over the per-(participant, day) CLOUD of positive values — one flat sample,
 * NOT a banding of the members' typicals. A stored 0 means un-logged and is
 * filtered out; watchers have no days and cannot move any of it.
 *
 * **The cloud is exactly the series the viewer receives, so THE BAND IS
 * PER-VIEWER**, and two viewers can honestly see different centres, edges and
 * `axisMax` for the same comparison and window. **Nothing may cache a band per
 * (comparison, window) as though it were canonical, or hand one viewer's band to
 * another: a cache key that omits the viewer is a leak.**
 *
 * Two rules a renderer cannot infer and so are settled here: **in FRACTION mode
 * the shaded band and the centre line are NOT DRAWN** — the 1.0 goal line does
 * the reference job — and **NOTHING IS PAID OUT FOR REACHING THAT LINE**: no
 * colour, marker, completed state, check or flourish. docs/COMPARISONS.md
 * §"Two axes" argues both.
 */
export const ComparisonBand = z.object({
  /** The median the chart centres on — the whole sample's, so it is the same
   *  reference the outlier verdicts were judged against. Not drawn in fraction
   *  mode; see above. */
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
  /** What the four numbers above are measured in. It rides on the BAND because
   *  it disambiguates the band's own numbers: `axisMax: 1.25` is a quarter past
   *  everybody's own goal in one reading and one and a quarter glasses of water
   *  in the other. DEFAULTED to `value`, so a payload written before fraction
   *  mode existed parses to what it always meant. */
  axis: ComparisonAxis.default("value"),
});
export type ComparisonBand = z.infer<typeof ComparisonBand>;

/**
 * A single day's value sitting ABOVE `band.axisMax`. High side only, for the
 * same reason `aboveAxis` is: a low day has nothing to clamp.
 *
 * **ONE MARKER PER POINT IS THE WRONG READING, and it is the reading this array
 * invites.** Where a member's {@link ComparisonMemberSeries.aboveAxis} is true,
 * their points are THAT MEMBER'S OFF-SCALE SERIES and must be drawn once, as one
 * series, labelled with their real number. Points from a member whose
 * `aboveAxis` is FALSE are the other case, and there the per-day marker is
 * right. docs/COMPARISONS.md §"Drawing rules" argues both.
 */
export const ComparisonOutlierPoint = z.object({
  userId: z.string(),
  day: z.iso.date(),
  /** The RAW value logged that day, in this member's own
   *  {@link ComparisonMemberSeries.unit} — never a fraction, in either mode. The
   *  verdict and the label live in different spaces on purpose: whether this
   *  point cleared `band.axisMax` was decided in the BAND's units, and what a
   *  person READS is this number (see {@link ComparisonAxis}). */
  value: z.number(),
});
export type ComparisonOutlierPoint = z.infer<typeof ComparisonOutlierPoint>;

/**
 * Everything one chart needs in one response. `from`/`to` are inclusive local
 * days, echoed back so a late response can be matched to the window that asked
 * for it.
 *
 * **`comparison.members` and `series` can differ in LENGTH and in ORDER, so join
 * them on `userId` and never by index.** Equal length proves nothing: the two
 * are sorted by `joinedAt` with DIFFERENT tiebreakers — members by display NAME,
 * series by USER ID — and the series is capped at fifty while the member list is
 * not, so an index zip can print one person's name over another person's
 * numbers.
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
