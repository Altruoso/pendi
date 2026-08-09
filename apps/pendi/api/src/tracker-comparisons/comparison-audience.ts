import type {
  CircleMembershipRepository,
  ComparisonMemberRow,
  FriendshipRepository,
  TrackerComparisonRow,
  UserBlockRepository,
} from '@pendi/data';

/**
 * The consent vocabulary of a comparison, as two pure functions.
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
 * The split between the two matters and is easy to get backwards:
 *
 *  - {@link liveMemberIds} is ABSOLUTE and viewer-independent — "is this person
 *    still in this comparison's audience at all". It decides who may open the
 *    comparison, and who is eligible to look after it.
 *  - {@link visibleMemberIds} is PER-VIEWER — "of those people, which ones may
 *    THIS one see". Only blocks make the two differ, and they must: a block is
 *    between two people, and it cannot be allowed to evict either of them from
 *    a circle they both still belong to.
 */
export interface ComparisonAudienceDeps {
  friendships: Pick<FriendshipRepository, 'between'>;
  circleMembers: Pick<CircleMembershipRepository, 'get'>;
}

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
 * **Two docs in the frozen foundation are falsified by this, and both are
 * computation contracts rather than prose** — they exist so that separate
 * surfaces cannot guess differently, which makes a stale one worse than none:
 *
 *  - `ComparisonBand` — the band is computed over "every accepted member's
 *    every logged day in the window, in one flat sample". It is not: the cloud
 *    excludes members hidden from the REQUESTING VIEWER, so **the band is
 *    per-viewer**, and two people looking at the same comparison can honestly
 *    see different axes. That is the correct behaviour — showing a blocked
 *    person's days to scale the chart would leak them through the axis — but it
 *    has to be written down, because a surface that assumes one canonical band
 *    per comparison will cache or share it across viewers.
 *  - `ComparisonMemberSeries` — "A member who has bound a tracker but logged
 *    NOTHING in the window still appears" holds only for members the viewer may
 *    see. A bound, accepted member on the other side of a block does not appear
 *    at all, which is the point.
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
