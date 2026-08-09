import type {
  CircleMembershipRepository,
  ComparisonMemberRow,
  FriendshipRepository,
  TrackerComparisonRow,
} from '@pendi/data';

/**
 * Which members of a comparison still have LIVE consent — re-derived from the
 * friendship / circle-membership rows on every single read, never trusted from
 * the membership row.
 *
 * This is the rule stated in the shared types' domain block (point 3) and it is
 * the whole security model of the feature: an `accepted` member row records
 * that somebody once said yes, which is not the same fact as the relationship
 * it was granted under still existing. People unfriend, and people leave
 * circles, and when they do their daily logs have to stop crossing accounts
 * immediately — without deleting anything, so re-friending brings the
 * comparison back exactly as it was.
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
 * Deps are passed rather than injected so this can be shared by the comparisons
 * service and by the tracker write path's live-update fan-out, which live in
 * different modules and must not import each other.
 */
export interface ComparisonAudienceDeps {
  friendships: Pick<FriendshipRepository, 'between'>;
  circleMembers: Pick<CircleMembershipRepository, 'get'>;
}

export async function liveMemberIds(
  deps: ComparisonAudienceDeps,
  comparison: Pick<TrackerComparisonRow, 'scope' | 'audienceId' | 'owner'>,
  members: readonly ComparisonMemberRow[],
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
