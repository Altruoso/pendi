import type {
  CircleMembershipRepository,
  ComparisonMemberRow,
  FriendshipRepository,
  TrackerComparisonRow,
  UserBlockRepository,
} from '@pendi/data';

/**
 * The consent vocabulary of a comparison (docs/COMPARISONS.md), as free
 * functions over only the columns each one reads — so tracker and media
 * comparison rows both satisfy them structurally and a fix to the rule cannot
 * land in one feature and miss the other. Widen these signatures rather than
 * copying the file.
 *
 * The split between the first two is easy to get backwards:
 *
 *  - {@link liveMemberIds} is ABSOLUTE and viewer-independent — "is this person
 *    still in this comparison's audience at all".
 *  - {@link visibleMemberIds} is PER-VIEWER — "of those, which may THIS one
 *    see". Only blocks make the two differ, and they must: a block is between
 *    two people and cannot evict either from a circle they both belong to.
 */
export interface ComparisonAudienceDeps {
  friendships: Pick<FriendshipRepository, 'between'>;
  circleMembers: Pick<CircleMembershipRepository, 'get'>;
}

export type ComparisonAudienceRow = Pick<
  TrackerComparisonRow,
  'scope' | 'audienceId' | 'owner'
>;

/** Named rather than taken as a whole row, so "which member table" is not part
 *  of the consent rule's contract. */
export type AudienceMemberRow = Pick<ComparisonMemberRow, 'user'>;

export type StewardMemberRow = Pick<
  ComparisonMemberRow,
  'user' | 'status' | 'joinedAt'
>;

/**
 * Which members still have LIVE consent — re-derived from the friendship /
 * circle-membership rows on EVERY read, never trusted from the membership row,
 * which records only that somebody once said yes. Nothing is deleted when a
 * relationship ends, so re-friending brings the comparison back as it was.
 *
 * NOTE: "as it was" includes every day logged while estranged, replayed with no
 * fresh consent moment and no notice to either person. Deletion is the wrong
 * cure; the fix is upstream, in surfacing a restored comparison as something
 * witnessed. Until a `resumedAt`-style field or a re-consent flow exists, this
 * is the record of the gap.
 *
 * On **friend** scope the OWNER is the anchor — they cannot leave, they delete —
 * and everyone else is live while their friendship WITH THE OWNER is accepted,
 * because that is the consent the invitation flowed through. On **circle** scope
 * the owner is checked like everyone else.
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
    // Unreachable — the service rejects it and the circle cascade removes it —
    // so it fails closed: nobody is live rather than everybody.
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
 * What ONE person may see of that audience: everyone still live, minus anyone on
 * either side of a block with them.
 *
 * **{@link liveMemberIds} alone does not stop your numbers reaching somebody you
 * blocked.** A block severs the friendship but correctly leaves any shared
 * circle intact, so in a circle-scope comparison both stay live; the same gap
 * opens in a friend-scope comparison grown past two people, where liveness is
 * judged against the OWNER's friendships and a block between two non-owners
 * leaves both edges to the owner untouched.
 *
 * **This is what makes the CHART per-viewer, which reaches further than the
 * member list.** The band is fitted to the days this viewer receives, so
 * excluding somebody moves the centre, the band edges and the axis top — and
 * scaling the chart to a blocked person's days would leak them through the axis
 * as surely as drawing their line would. Hence the rule `ComparisonMemberSeries`
 * and `ComparisonBand` publish: no cache key over (comparison, window) that
 * omits the viewer.
 */
export async function visibleMemberIds(
  blocks: Pick<UserBlockRepository, 'blockedEitherWayIds'>,
  viewerId: string,
  live: ReadonlySet<string>,
): Promise<Set<string>> {
  // Fail CLOSED: an unreadable block list shows the viewer only themselves. A
  // degraded chart is recoverable; a leaked one is not.
  const blocked = await blocks
    .blockedEitherWayIds(viewerId)
    .catch(() => [...live].filter((id) => id !== viewerId));
  const hidden = new Set(blocked);
  return new Set([...live].filter((id) => !hidden.has(id)));
}

/**
 * Who currently looks after a comparison — the rule `ComparisonRole`,
 * `UpdateComparisonRequest` and `UpdateMediaComparisonRequest` all publish as
 * "steward" rather than "owner".
 *
 * Stewardship is DERIVED, not transferred: when the recorded owner is not live
 * it falls to the earliest-joined live accepted member, ties broken by user id
 * so every caller computes the same answer. Derivation rather than a write
 * because it is reversible (an owner who rejoins is steward again), cannot be
 * missed (no departure hook to forget), and leaves `owner` meaning CREATOR,
 * which is what account deletion purges by. When nobody is live the creator
 * comes back and nothing is administerable, which is the honest answer.
 *
 * **A WATCHER is as eligible as anybody, and the filter below deliberately does
 * not mention `kind`.** Stewardship grants no access to anybody's days —
 * `kind` alone gates that — and skipping watchers would leave a comparison whose
 * only live members are watchers with no reachable steward, unrenamable and
 * undeletable. That is not exotic: it is what `inviteAs: "watcher"` produces the
 * moment the one participant's friendship lapses.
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
