import { ForbiddenException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { MediaComparisonMemberRepository } from '@pendi/data';

/**
 * Who is allowed to mint which card, and drawn to whose position.
 *
 * **Why this exists at all.** A minted card is served to anyone holding its
 * URL, forever-ish, with no session in the way — so mint is the ONLY moment at
 * which anything can be checked. The `spec` arrives from the client, which means
 * a card's contents are attacker-controlled unless something on this side says
 * otherwise. For a card built purely from the minter's own material that is
 * fine: they are publishing their own data and could have typed it anyway. For a
 * card that names OTHER PEOPLE it is not fine at all, and docs/CARD_IMAGES.md
 * §"The privacy story" opens by saying so — "a comparison card names people, so
 * this is the part most likely to be got wrong".
 *
 * **So this registry is FAIL-CLOSED, and that is the whole point of it.** A kind
 * must be classified before it can be minted:
 *
 *  - listed in {@link SELF_ONLY_CARD_KINDS} — the author has stated that the
 *    spec carries nothing but the minter's own material; or
 *  - given a {@link CardMintPolicy} — something verifies the minter's standing
 *    before the row is written.
 *
 * A kind in neither is REFUSED. That is deliberate and it is the property worth
 * having: when a new card lands in `@pendi/card-images`'s registry, minting it
 * fails loudly with a message naming this file, instead of quietly serving
 * whatever the client put in `spec` to whoever gets the link. The cost is one
 * line per new card; the alternative failure is silent and unrecoverable,
 * because a leaked card cannot be un-fetched (an image proxy's copy outlives
 * every expiry we can set — same doc, point 4).
 */

/**
 * Kinds whose spec contains only the minter's own material.
 *
 * Adding a kind here is an ASSERTION, not a formality: it says that every field
 * of that card's spec is something this person already has, so publishing it
 * publishes nothing of anybody else's. If a card names another human — their
 * handle, their position in a story, their numbers — it does not belong here and
 * needs a {@link CardMintPolicy} instead.
 *
 * `progress` qualifies: a title, a window of days, and the minter's own counts
 * for their own tracker.
 */
export const SELF_ONLY_CARD_KINDS: ReadonlySet<string> = new Set(['progress']);

/**
 * The spec fields a `watching` card must carry so its minting can be checked.
 *
 * **This is a hard contract with whoever builds the card**, and it is stated
 * here rather than inferred, because the check below is worthless if the spec
 * can decline to say these two things. A `watching` spec may carry anything else
 * it likes; it must carry these.
 *
 *  - `comparisonId` — which comparison the picture is of, so membership is a
 *    question with an answer.
 *  - `viewerId` — whose spoiler frontier the card was drawn to. Named
 *    explicitly rather than assumed to be the minter, precisely so the server
 *    can compare the two and refuse when they differ. A spec that simply
 *    omitted it would be one the server had to TRUST to have been built for the
 *    right person.
 *
 * `.passthrough()`-by-default (zod objects ignore unknown keys) is what keeps
 * this from becoming a second declaration of the card's spec — the card owns its
 * own shape, and this reads the two fields the ruling turns on.
 */
export const WatchingCardMintFields = z.object({
  comparisonId: z.string().min(1),
  viewerId: z.string().min(1),
});

/** Verifies that `userId` may mint `spec`. Throws to refuse; returns to allow. */
export interface CardMintPolicy {
  authorize(userId: string, spec: unknown): Promise<void>;
}

/**
 * `watching` — a card about a title several people are watching together.
 *
 * Two refusals, and they are different refusals:
 *
 *  1. **The minter must be an accepted member of the comparison.** Being invited
 *     is not enough; a `pending` member has not agreed to be in it yet, and
 *     minting a public picture of a group you have not joined is not a thing to
 *     allow. Non-members and unknown comparisons are the same answer.
 *  2. **The card must be drawn to the minter's OWN frontier.** This is the
 *     subtler one and it is why `viewerId` is in the contract. A member of the
 *     comparison passes check 1 legitimately and can still ask for a card
 *     computed against somebody ELSE's position — which would reveal how far
 *     that person has got, and, for a card that hides content past a frontier,
 *     would reveal material the minter has not reached and the other person has.
 *     Membership authorizes a picture of your own view, not of anyone's.
 *
 * Both answer `ForbiddenException`, and neither says which check failed or
 * whether the comparison exists: a mint route that distinguished "not a member"
 * from "no such comparison" would confirm comparison ids to anyone who guessed
 * one.
 */
@Injectable()
export class WatchingCardMintPolicy implements CardMintPolicy {
  constructor(private readonly members: MediaComparisonMemberRepository) {}

  async authorize(userId: string, spec: unknown): Promise<void> {
    const parsed = WatchingCardMintFields.safeParse(spec);
    // A spec that cannot say which comparison it is of, or whose view it was
    // drawn to, cannot be checked — so it is refused rather than waved through.
    // Fail-closed here matters as much as it does in the registry above.
    if (!parsed.success) throw new ForbiddenException(REFUSED);

    const { comparisonId, viewerId } = parsed.data;

    // Check 2 first: it needs no database round trip, so an attacker asking for
    // somebody else's view learns nothing about whether the comparison exists.
    if (viewerId !== userId) throw new ForbiddenException(REFUSED);

    const member = await this.members.get(comparisonId, userId);
    if (!member || member.status !== 'accepted') {
      throw new ForbiddenException(REFUSED);
    }
  }
}

/** One refusal for every way a mint can be refused — see the class above. */
const REFUSED = 'You cannot mint that card.';

/**
 * Decide whether `userId` may mint `kind` with `spec`.
 *
 * Returns `false` when the kind is unclassified, so the caller can answer the
 * way an unmintable kind should be answered rather than having a decision made
 * for it. Throws (via the policy) when the kind IS classified and the check
 * fails, because those are different outcomes: one is "this card cannot be
 * minted by anybody yet", the other is "not by you".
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
