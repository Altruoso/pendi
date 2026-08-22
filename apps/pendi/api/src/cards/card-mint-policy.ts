import { ForbiddenException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  CircleMembershipRepository,
  FriendshipRepository,
  MediaComparisonMemberRepository,
  MediaComparisonRepository,
  UserBlockRepository,
} from '@pendi/data';
import {
  liveMemberIds,
  visibleMemberIds,
} from '../tracker-comparisons/comparison-audience';

/**
 * Who is allowed to mint which card, and drawn to whose position.
 *
 * A minted card is served to anyone holding its URL with no session in the way,
 * so mint is the ONLY moment anything can be checked, and `spec` arrives from
 * the client. Unlike every other read of comparison data a mint cannot be
 * withdrawn — unfriending stops the next request, but a public URL outlives the
 * relationship it was granted under and an image proxy's cached copy outlives
 * even that (docs/CARD_IMAGES.md §"The privacy story"). So consent is re-derived
 * here, never trusted from a membership row.
 *
 * **Fail-closed, deliberately:** a kind in neither {@link SELF_ONLY_CARD_KINDS}
 * nor the policy registry is refused, so a new card in `@pendi/card-images`
 * fails loudly naming this file instead of quietly serving whatever the client
 * put in `spec`. A leaked card cannot be un-fetched.
 */

/**
 * Kinds whose spec contains only the minter's own material.
 *
 * Adding a kind here is an ASSERTION: every field of that card's spec is
 * something this person already holds, so publishing it publishes nothing of
 * anybody else's. A card that names another human — their handle, their position
 * in a story, their numbers — needs a {@link CardMintPolicy} instead, which is
 * why `watching` is absent.
 */
export const SELF_ONLY_CARD_KINDS: ReadonlySet<string> = new Set([
  'progress',
  'balance',
  'allowance',
]);

/**
 * The spec fields a `watching` card must carry so its minting can be checked. A
 * `watching` spec may carry anything else it likes; it must carry these three,
 * because the checks below are worthless if it can decline to say them.
 *
 * `viewerId` is named rather than assumed to be the minter, precisely so the
 * server can compare the two and refuse when they differ. `people` is the array
 * the picture is DRAWN from, and the ids are read OFF those rows rather than
 * from a list beside them, so **no row can be drawn without being checked**; a
 * row without an id is unresolvable, so the parse requires it. `people: []` is
 * allowed and means the picture carries nobody's row — a watcher all of whose
 * participants are hidden gets a real card saying so. `name` is NOT read here
 * and cannot be: see the caption bound in {@link WatchingCardMintPolicy}.
 *
 * **Requiring one more field here is a WIRE change.** `@pendi/bot-core` mirrors
 * this card's spec rather than importing it, so neither side's `tsc` sees the
 * two drift apart: a field added here that the mirror does not send arrives
 * absent, fails this parse, 403s, and is swallowed into a permanently
 * picture-less `/compare card` with nothing logged. `cards.mirror.spec.ts` is
 * what turns that into a red test on this side.
 */
export const WatchingCardMintFields = z.object({
  comparisonId: z.string().min(1),
  viewerId: z.string().min(1),
  people: z.array(z.object({ id: z.string().min(1) })),
});

/** Verifies that `userId` may mint `spec`. Throws to refuse; returns to allow. */
export interface CardMintPolicy {
  authorize(userId: string, spec: unknown): Promise<void>;
}

/**
 * `watching` — a card about a title several people are watching together. Four
 * refusals, and they are different refusals:
 *
 *  1. **Drawn to the minter's OWN frontier.** A member passes every other check
 *     legitimately and can still ask for a card computed against somebody ELSE's
 *     position, revealing how far that person has got and, past a spoiler
 *     frontier, material the minter has not reached. Membership authorizes a
 *     picture of your own view, not of anyone's.
 *  2. **An accepted member, not a `pending` one** — minting a public picture of
 *     a group you have not agreed to join is not a thing to allow.
 *  3. **Consent still LIVE**, re-derived from the friendship or circle edge by
 *     {@link liveMemberIds} and never read off the membership row, which records
 *     only that somebody once said yes. Otherwise an unfriended member gets the
 *     single un-withdrawable read in the whole feature.
 *  4. **Every DRAWN row attributed to somebody accepted and visible** —
 *     {@link visibleMemberIds}, which subtracts blocks in both directions and
 *     fails closed to "only yourself" when the block list cannot be read. A block
 *     severs a friendship but correctly leaves a shared circle intact, so in a
 *     circle-scope comparison a blocked pair both stay live, and without this the
 *     blocker's row could be published by the person they blocked.
 *
 * **What this does NOT verify is the numbers.** `spec` is stored verbatim, so a
 * client setting `viewerId` to itself and filling in another member's `furthest`
 * passes. Nor does check 4 bind the CAPTION: `name`, `title` and `note` are free
 * client text, so a minter may draw a row under their OWN id and caption it with
 * somebody else's name — character-for-character the pre-#52 exploit. **The
 * bound that makes both tolerable, and that must not be deleted again:** a
 * member already holds every number in the comparison honestly
 * (docs/WATCHING-TOGETHER.md), so an invented caption is FORGERY, which no
 * consent filter can prevent, and not disclosure. What the check buys is that no
 * unauthorized identity rides on a stored or served card.
 *
 * **The obligation this passes to whoever builds the next card:** either its
 * spec carries IDENTIFIERS only and the server derives every number it draws, or
 * {@link CardMintPolicy} grows a `verify(spec)` hook that re-derives the covered
 * set and rejects a spec disagreeing with it. Until one holds, do not add a card
 * whose spec carries derived numbers about other people.
 *
 * Every refusal answers one `ForbiddenException` message, naming neither which
 * check failed nor whether the comparison exists: distinguishing "not a member"
 * from "no such comparison" would confirm comparison ids to anyone who guessed.
 */
@Injectable()
export class WatchingCardMintPolicy implements CardMintPolicy {
  constructor(
    private readonly comparisons: MediaComparisonRepository,
    private readonly members: MediaComparisonMemberRepository,
    private readonly friendships: FriendshipRepository,
    private readonly circleMembers: CircleMembershipRepository,
    private readonly blocks: UserBlockRepository,
  ) {}

  async authorize(userId: string, spec: unknown): Promise<void> {
    const parsed = WatchingCardMintFields.safeParse(spec);
    if (!parsed.success) throw new ForbiddenException(REFUSED);

    const { comparisonId, viewerId, people } = parsed.data;

    // Check 1 first: it needs no database round trip, so an attacker asking for
    // somebody else's view learns nothing about whether the comparison exists.
    if (viewerId !== userId) throw new ForbiddenException(REFUSED);

    const comparison = await this.comparisons.byId(comparisonId);
    if (!comparison) throw new ForbiddenException(REFUSED);

    const rows = await this.members.listByComparison(comparisonId);
    const mine = rows.find((m) => m.user === userId);
    if (!mine || mine.status !== 'accepted') {
      throw new ForbiddenException(REFUSED);
    }

    const live = await liveMemberIds(
      { friendships: this.friendships, circleMembers: this.circleMembers },
      comparison,
      rows,
    );
    if (!live.has(userId)) throw new ForbiddenException(REFUSED);

    const visible = await visibleMemberIds(this.blocks, userId, live);
    const nameable = new Set(
      rows
        .filter((m) => m.status === 'accepted' && visible.has(m.user))
        .map((m) => m.user),
    );
    // The card draws FEWER rows than this when it caps the picture and says
    // "+N more", so this checks a superset of what appears — the safe direction.
    // A policy that trusted the cap would let the client's array length decide
    // who gets checked.
    for (const drawn of people) {
      if (!nameable.has(drawn.id)) throw new ForbiddenException(REFUSED);
    }
  }
}

/** One refusal for every way a mint can be refused — see the class above. */
const REFUSED = 'You cannot mint that card.';

/**
 * Returns `false` for an unclassified kind, leaving the caller to answer an
 * unmintable kind its own way; throws (via the policy) when the kind IS
 * classified and the check fails. "Nobody can mint this yet" and "not you" are
 * different outcomes.
 */
export async function authorizeCardMint(
  policies: Readonly<Record<string, CardMintPolicy>>,
  kind: string,
  userId: string,
  spec: unknown,
): Promise<boolean> {
  const policy = policies[kind];
  if (policy) {
    await policy.authorize(userId, spec);
    return true;
  }
  return SELF_ONLY_CARD_KINDS.has(kind);
}
