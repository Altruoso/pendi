import type {
  CircleMembershipRepository,
  ComparisonMemberRow,
  FriendshipRepository,
  TrackerComparisonRow,
  UserBlockRepository,
} from '@pendi/data';

/**
 * The consent vocabulary of a comparison, as three pure functions.
 *
 * They are free functions taking their dependencies as an argument, rather than
 * methods on the service that composes them, so the rule can be read and TESTED
 * on its own — every branch of it is exercised directly in
 * `comparison-audience.spec.ts` against plain objects, with no Nest module
 * graph in the way. `ComparisonFanoutService` is their only caller in the
 * application, and it is what everything else goes through; the reason it, and
 * not the comparisons service, owns them is a dependency cycle, and that story
 * is told where it belongs, in `comparison-fanout.module.ts`.
 *
 * The split between the first two matters and is easy to get backwards:
 *
 *  - {@link liveMemberIds} is ABSOLUTE and viewer-independent — "is this person
 *    still in this comparison's audience at all". It decides who may open the
 *    comparison, and who is eligible to look after it.
 *  - {@link visibleMemberIds} is PER-VIEWER — "of those people, which ones may
 *    THIS one see". Only blocks make the two differ, and they must: a block is
 *    between two people, and it cannot be allowed to evict either of them from
 *    a circle they both still belong to.
 *
 * {@link stewardOf} sits beside them because it answers the third question the
 * same rows decide — "who may act on this" — and it reads nothing the other two
 * do not.
 *
 * **All three are generic over WHICH comparison, and that is deliberate rather
 * than incidental.** Tracker comparisons and media comparisons are two subjects
 * under one consent model (docs/COMPARISONS.md), so the parameters below name
 * only the columns each function actually reads: a scope, an audience id, an
 * owner, and — off a member row — a user, a status and a joined-at. Both
 * features' rows satisfy them without either being converted into the other's
 * shape, which is what keeps a fix to the rule from landing in one feature and
 * missing the other. Widening these signatures is how the media comparison
 * reuses this file; a second copy of it would be the drift AI.md's reuse rule
 * exists to prevent.
 */
export interface ComparisonAudienceDeps {
  friendships: Pick<FriendshipRepository, 'between'>;
  circleMembers: Pick<CircleMembershipRepository, 'get'>;
}

/**
 * The audience columns of a comparison row, whatever its subject — a scope, the
 * one id that scope reads, and the creator who anchors a friend-scope audience.
 * `TrackerComparisonRow` and `MediaComparisonRow` both satisfy it structurally.
 */
export type ComparisonAudienceRow = Pick<
  TrackerComparisonRow,
  'scope' | 'audienceId' | 'owner'
>;

/** The only column {@link liveMemberIds} reads off a membership row. Named
 *  rather than taken as a whole row so that "which member table" is not part of
 *  the consent rule's contract. */
export type AudienceMemberRow = Pick<ComparisonMemberRow, 'user'>;

/** What {@link stewardOf} additionally needs: whether a member has accepted,
 *  and when their row started meaning what it means. */
export type StewardMemberRow = Pick<
  ComparisonMemberRow,
  'user' | 'status' | 'joinedAt'
>;

/**
 * Which members still have LIVE consent — re-derived from the friendship /
 * circle-membership rows on every single read, never trusted from the
 * membership row.
 *
 * This is the rule stated in the shared types' domain block (point 3). An
 * `accepted` member row records that somebody once said yes, which is not the
 * same fact as the relationship it was granted under still existing. People
 * unfriend, and people leave circles, and when they do their daily logs have to
 * stop crossing accounts immediately — without deleting anything, so
 * re-friending brings the comparison back exactly as it was.
 *
 * **"Exactly as it was" includes every day logged while estranged, and that is
 * an unpaid debt, not a feature.** Resuming replays months recorded in the
 * privacy of a cut-off, retroactively readable with no fresh consent moment and
 * no notice to either person. Deletion is the wrong cure — it would destroy a
 * comparison over a fortnight's falling-out — so the fix is upstream, in the
 * UI: a restored comparison MUST be surfaced at the moment the relationship
 * resumes, as something witnessed (a notice, or a re-offer) rather than
 * something that quietly reappears. Whoever adds a `resumedAt`-style field or a
 * re-consent flow should start here; until then this file is where the gap
 * lives and this paragraph is the whole of the record of it.
 *
 * Two audiences, keyed off `scope` so a third is a new branch and not a new
 * column:
 *
 *  - **circle** — a member is live while they are still in `audienceId`'s
 *    circle. The owner is checked like everyone else: an owner who left the
 *    circle has left the audience.
 *  - **friend** — the OWNER is the anchor (they cannot leave; they delete
 *    instead), and everyone else is live while their friendship WITH THE OWNER
 *    is accepted. That is who invited them, so that is the consent the
 *    invitation flowed through. It also means a friend-scope comparison that
 *    grew past two people behaves like the group it now is: accepting puts your
 *    series in front of everyone who accepted the same invitation, which is the
 *    thing the accept button says it does.
 *
 * Blocks are deliberately NOT considered here — see {@link visibleMemberIds}.
 */
export async function liveMemberIds(
  deps: ComparisonAudienceDeps,
  comparison: ComparisonAudienceRow,
  members: readonly AudienceMemberRow[],
): Promise<Set<string>> {
  const live = new Set<string>();
  if (comparison.scope === 'circle') {
    const circleId = comparison.audienceId;
    // A circle-scoped comparison with no circle has no audience at all. It
    // cannot be created (the service rejects it) and the circle cascade removes
    // it, so this is belt-and-braces: nobody is live rather than everybody.
    if (!circleId) return live;
    await Promise.all(
      members.map(async (m) => {
        const row = await deps.circleMembers
          .get(circleId, m.user)
          .catch(() => null);
        if (row) live.add(m.user);
      }),
    );
    return live;
  }
  await Promise.all(
    members.map(async (m) => {
      if (m.user === comparison.owner) {
        live.add(m.user);
        return;
      }
      const edge = await deps.friendships
        .between(comparison.owner, m.user)
        .catch(() => null);
      if (edge?.status === 'accepted') live.add(m.user);
    }),
  );
  return live;
}

/**
 * What ONE person may see of that audience: everyone still live, minus anyone
 * on either side of a block with them.
 *
 * **Blocking somebody has to stop your daily numbers reaching them, and
 * {@link liveMemberIds} alone does not achieve that.** A block severs the
 * friendship (`ModerationService.block`) but correctly leaves any circle the
 * two share intact — so in a circle-scope comparison both stay live, and
 * without this filter the blocked party keeps reading the blocker's per-day
 * counts, their typical day, their total and their name, with a realtime nudge
 * every time they log. The same gap opens in a friend-scope comparison grown
 * past two people, where liveness is judged against the OWNER's friendships and
 * a block between two non-owners leaves both edges to the owner untouched.
 *
 * This mirrors `stories.service.ts`, which filters blocked pairs on every read
 * path rather than once at write time, because a story is the same class of
 * thing: personal daily material shown to a shared audience.
 *
 * Applied per-VIEWER rather than by removing people from the audience, because
 * a block is between two people. Evicting either of them from a circle they
 * both still belong to would let one person quietly remove the other from a
 * shared group. Everybody else goes on seeing both.
 *
 * Blocks are mutual-effect (`ModerationService`), so `blockedEitherWayIds`
 * answers symmetrically and one call covers both directions.
 *
 * **This is what makes the CHART per-viewer, and that reaches further than the
 * member list.** The band is fitted to the cloud of the days this viewer
 * receives, so excluding somebody changes the centre, the band edges and the
 * axis top — two people can honestly see different axes for the same comparison
 * and window. Scaling the chart to a blocked person's days would leak them
 * through the axis just as surely as drawing their line would. Both
 * `ComparisonMemberSeries` and `ComparisonBand` state that per-viewer contract
 * for consumers, including the rule it implies: no cache key over (comparison,
 * window) that omits the viewer.
 */
export async function visibleMemberIds(
  blocks: Pick<UserBlockRepository, 'blockedEitherWayIds'>,
  viewerId: string,
  live: ReadonlySet<string>,
): Promise<Set<string>> {
  // Fail CLOSED: if the block list cannot be read we show the viewer only
  // themselves, rather than opening the very leak this function exists to
  // close. A degraded chart is recoverable; a leaked one is not.
  const blocked = await blocks
    .blockedEitherWayIds(viewerId)
    .catch(() => [...live].filter((id) => id !== viewerId));
  const hidden = new Set(blocked);
  return new Set([...live].filter((id) => !hidden.has(id)));
}

/**
 * Who currently looks after a comparison.
 *
 * Normally the person who started it. But a circle-scope comparison's owner is
 * live only while they are still in its circle, and when they leave, every
 * owner-only act — rename, retarget, invite, delete — would otherwise belong to
 * somebody no living member can reach. The comparison would sit in the circle
 * as an unadministerable fixture until the circle itself was deleted, and the
 * survivors' only move would be to leave it one at a time. PRODUCT.md's "Pendi
 * proposes; the person decides" does not survive a shared artifact nobody can
 * decide anything about.
 *
 * So stewardship is DERIVED, not transferred: when the recorded owner is not
 * live, it falls to the earliest-joined member who is (ties broken by user id,
 * so every caller and every viewer computes the same answer). Three properties
 * follow, and each of them is why this is derivation rather than a write:
 *
 *  - **It is reversible.** An owner who rejoins the circle is steward again,
 *    which is exactly how the rest of this feature treats a relationship coming
 *    back. A persisted hand-over would make a temporary absence permanent.
 *  - **It cannot be missed.** A transfer only fires on the departures somebody
 *    remembered to hook; this is a function of the current state, so it is
 *    already correct for every route out of a circle, present and future.
 *  - **It fits the frozen contract.** `tracker_comparison.owner` and
 *    `media_comparison.owner` are both documented as the CREATOR and are what
 *    account deletion purges by; neither repository offers a way to write the
 *    column, and inventing one would change what purge means.
 *
 * When nobody is live, the creator is returned — no living person matches it,
 * so nothing is administerable, which is the honest answer for a comparison
 * with nobody left in it. The circle cascade and the account purge collect it.
 *
 * **A WATCHER is as eligible as anybody, and the filter below deliberately does
 * not mention `kind`.** Stewardship and kind are independent axes (see
 * `ComparisonRole`): one is who may rename, retarget, invite and delete, the
 * other is who is in the numbers, and stewardship grants no access to anybody's
 * days or anybody's position — `kind` alone gates those. Skipping watchers
 * would mean a comparison whose only live members are watchers has no reachable
 * steward and can never be renamed or deleted, which is precisely the
 * unadministerable fixture this function exists to prevent. That arrangement is
 * not exotic: one person logging with everybody else keeping them honest is
 * what `inviteAs: "watcher"` is FOR, and it becomes watchers-only the moment
 * the one participant's friendship lapses.
 *
 * This is the rule `ComparisonRole`, `UpdateComparisonRequest` and
 * `UpdateMediaComparisonRequest` publish to clients, and the one both
 * comparison repositories' `patch` names as its caller; all of them say steward
 * rather than owner because of what happens here.
 *
 * It lives beside {@link liveMemberIds} rather than in either service because
 * BOTH comparison features derive stewardship the same way, off the same three
 * columns. A copy in each would be two answers to "who may act", and the first
 * bug fixed in one of them would stay open in the other.
 */
export function stewardOf(
  comparison: Pick<ComparisonAudienceRow, 'owner'>,
  members: readonly StewardMemberRow[],
  live: ReadonlySet<string>,
): string {
  if (live.has(comparison.owner)) return comparison.owner;
  const heir = members
    .filter((m) => m.status === 'accepted' && live.has(m.user))
    .sort(
      (a, b) =>
        a.joinedAt.localeCompare(b.joinedAt) || a.user.localeCompare(b.user),
    )[0];
  return heir?.user ?? comparison.owner;
}
