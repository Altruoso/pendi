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
 * **Why this exists at all.** A minted card is served to anyone holding its
 * URL, for as long as the row lives, with no session in the way — so mint is the
 * ONLY moment at which anything can be checked. The `spec` arrives from the
 * client, which means a card's contents are attacker-controlled unless something
 * on this side says otherwise. For a card built purely from the minter's own
 * material that is fine: they are publishing their own data and could have typed
 * it anyway. For a card that names OTHER PEOPLE it is not fine at all, and
 * docs/CARD_IMAGES.md §"The privacy story" opens by saying so — "a comparison
 * card names people, so this is the part most likely to be got wrong".
 *
 * **A mint is the one read in this feature that cannot be withdrawn, and that is
 * why the checks here are stricter than a read's, not looser.** Every other read
 * of comparison data is retractable: unfriend somebody and the next request stops
 * serving them. A mint's output is a public URL that outlives the relationship it
 * was granted under — 24h by default, up to a week — and an image proxy's cached
 * copy outlives even that (same doc, point 4). So consent is re-derived here on
 * exactly the terms every other read uses, and never trusted from a membership
 * row.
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
 * because a leaked card cannot be un-fetched.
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
 *
 * `balance` qualifies: a tense and `cycleDonutModel(...).needRows` — the shape
 * of the minter's own cycle, derived from their own profile, their own
 * `DayBalance` and their own logged actuals. The rows carry minutes and a
 * ceiling or target; they carry no second person, because the model that
 * produces them has no second person in it.
 *
 * `allowance` qualifies: `entitled` off the minter's own `EntitlementDTO` and
 * the same four `usage` fields the manual surface reads. It is the minter's own
 * AI meter, and publishing it publishes how much of their own budget they have
 * spent — theirs to publish, and nobody else's fact.
 *
 * `watching` is the counter-example and the reason this list is an assertion
 * rather than a formality: it names other people, so it is absent here and
 * carries {@link WatchingCardMintPolicy} instead.
 */
export const SELF_ONLY_CARD_KINDS: ReadonlySet<string> = new Set([
  'progress',
  'balance',
  'allowance',
]);

/**
 * The spec fields a `watching` card must carry so its minting can be checked.
 *
 * **This is a hard contract with whoever builds the card**, and it is stated
 * here rather than inferred, because the checks below are worthless if the spec
 * can decline to say these things. A `watching` spec may carry anything else it
 * likes; it must carry these three.
 *
 *  - `comparisonId` — which comparison the picture is of, so membership and
 *    consent are questions with answers.
 *  - `viewerId` — whose spoiler frontier the card was drawn to. Named
 *    explicitly rather than assumed to be the minter, precisely so the server
 *    can compare the two and refuse when they differ. A spec that simply omitted
 *    it would be one the server had to TRUST to have been built for the right
 *    person.
 *  - `people`, each row carrying an `id` — **the array the picture is DRAWN
 *    from, read here as the statement of whose rows the card carries.** This
 *    used to be a separate `memberIds` list, and separating them was the defect:
 *    the rule filtered the list while the picture was drawn from `people`, whose
 *    rows carried a display name and no id, so the checked list and the drawn
 *    array had no relationship at all. Reading the ids OFF the drawn rows means
 *    **no row can be drawn without being checked**, and there is no longer a
 *    second field in which to say something different.
 *
 * A row without an id is unresolvable — a display name is not an identity, two
 * people may share one, and nobody can be looked up by one — so the parse
 * requires it and a spec missing one is refused rather than drawn unchecked.
 * `people: []` is allowed and means the picture carries nobody's row: a watcher
 * all of whose participants are hidden gets a real card saying so, and the
 * minter's own standing is still checked on its own account by the
 * accepted-member and live-consent refusals.
 *
 * **`name` is NOT read here, and cannot be** — see the bound in
 * {@link WatchingCardMintPolicy}. What an id binds is which PERSON a row is
 * attributed to; the caption drawn above it is free client text.
 *
 * Zod objects ignore unknown keys, which is what keeps this from becoming a
 * second declaration of the card's spec — the card owns its own shape, and this
 * reads only the fields the ruling turns on. That tolerance also means a client
 * still sending the old `memberIds` is not rejected for it; it is simply not
 * read, so a leftover declaration cannot widen whose rows a card may carry.
 *
 * **Requiring one more field here is a WIRE change, and `cards.mirror.spec.ts`
 * is what makes it behave like one.** `@pendi/bot-core` mirrors the card's spec
 * rather than importing it — a chat SDK has no use for satori and five fonts —
 * so neither side's `tsc` sees the two drift apart, and a field added here that
 * the mirror does not send arrives absent, fails this parse, 403s, and is
 * swallowed into a permanently picture-less `/compare card` with nothing logged.
 * That has happened twice. The spec beside this file builds a spec out of the
 * mirror's own field list and runs it through this schema, so the third time is
 * a red test here rather than silence there.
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
 * `watching` — a card about a title several people are watching together.
 *
 * Four refusals, and they are different refusals:
 *
 *  1. **The card must be drawn to the minter's OWN frontier.** This is why
 *     `viewerId` is in the contract. A member of the comparison passes every
 *     other check legitimately and can still ask for a card computed against
 *     somebody ELSE's position — which would reveal how far that person has got,
 *     and, for a card that hides content past a frontier, would reveal material
 *     the minter has not reached and the other person has. Membership authorizes
 *     a picture of your own view, not of anyone's. See the limit below.
 *  2. **The minter must be an accepted member of the comparison.** Being invited
 *     is not enough; a `pending` member has not agreed to be in it yet, and
 *     minting a public picture of a group you have not joined is not a thing to
 *     allow.
 *  3. **The minter's consent must still be LIVE** — re-derived from the
 *     friendship or circle edge by {@link liveMemberIds}, never read off the
 *     membership row. `docs/WATCHING-TOGETHER.md` requires this of every read,
 *     and an `accepted` row records only that somebody once said yes, which is
 *     not the same fact as the relationship it was granted under still existing.
 *     Someone who has been unfriended or has left the circle would otherwise get
 *     the single un-withdrawable read in the whole feature.
 *  4. **Every row the card DRAWS must be attributed to somebody visible to the
 *     minter** — {@link visibleMemberIds}, which subtracts blocks in both
 *     directions and fails closed to "only yourself" when the block list cannot
 *     be read. Blocks sever a friendship but correctly leave a shared circle
 *     intact, so in a circle-scope comparison a blocked pair both stay live;
 *     without this the blocker's row could be published by the person they
 *     blocked. Those members must also be `accepted`: putting somebody who has
 *     not agreed to be in the comparison into a picture posted in a channel is
 *     the same hazard one step earlier.
 *
 *     **"Draws" is meant literally.** The set checked here is derived from
 *     `spec.people` — the array the renderer builds its rows from — rather than
 *     from a list declared beside it, so no row can be drawn without being
 *     checked. Not "the two sets are equal": the picture caps its rows at six
 *     and says "+N more", so the check covers a superset, which is the safe
 *     direction and is argued at the loop itself. See
 *     {@link WatchingCardMintFields} for the separated version this replaced.
 *
 * Checks 3 and 4 overlap for a minter drawing only themselves — a lapsed member
 * is absent from `live` and therefore from `nameable` too — but neither implies
 * the other, and the tests are written to separate them. Check 3 alone catches a
 * lapsed member drawing somebody who IS still live, and one drawing nobody at
 * all; check 4 alone catches a perfectly live member drawing someone they have
 * blocked.
 *
 * **What this verifies, and what it cannot.** It verifies whose rows the card
 * carries, and that the spec CLAIMS to have been drawn to the minter's own
 * frontier. It does NOT verify the numbers. `spec` arrives from the client and
 * is stored verbatim, so a client that sets `viewerId` to itself and fills in
 * another member's `furthest` passes this gate. That is a real limit, and it is
 * written here rather than papered over because the next person to touch this
 * file will otherwise read the list above as complete. It is bounded by the same
 * argument the caption is, below — a member already holds every number in the
 * comparison honestly, so this gate is not what stands between an attacker and
 * data they lack; it is what keeps a public, un-withdrawable URL from carrying
 * rows attributed to people the minter has no live relationship with.
 *
 * **What check 4 binds is IDENTITY, and it does not bind the CAPTION. Read this
 * before concluding anything about what a minted picture can say.** `people`
 * rows carry an `id`, which is checked; they also carry a `name`, which is free
 * client text that nothing verifies — as are `title` and `note`. So a minter may
 * still draw a row under their OWN id and caption it with somebody else's name,
 * and the served picture is character-for-character what the pre-#52 exploit
 * produced: `… — you on 6, S on 3.`
 *
 * **The bound on that, which is the reason it is tolerable and must not be
 * deleted again:** a minter can only draw what they already hold. A member
 * legitimately holds every number in the comparison (the server sends them all
 * and the CLIENT decides when to say them out loud, per
 * docs/WATCHING-TOGETHER.md), and a row whose caption they invented is a picture
 * anybody could have made in any drawing program. That is FORGERY, not
 * disclosure, and forgery is not a thing a consent filter can prevent — the
 * caption is typed, not fetched.
 *
 * **So state the gain precisely.** Before #52 the checked list and the drawn
 * array had no relationship, so the rule constrained nothing about the picture
 * at all — a spec could declare `memberIds: [self]` and draw four rows carrying
 * four real members' real positions, and the record would agree with it. Now
 * every drawn row is attributed to somebody the minter was entitled to name, so
 * **no unauthorized identity can ride on a stored or served card**, and a false
 * caption is something the minter signed with their own id rather than something
 * the system vouched for. The picture a reader sees can still lie; the record
 * behind it can no longer be made to lie along with it.
 *
 * **The lesson generalises past this card: a check reading a field ADJACENT to
 * the one that does the work checks nothing.** A future card that says who it is
 * about anywhere other than in the material it draws has the same hole, whatever
 * its policy looks like — and one that needs the CAPTION to be true needs the
 * server to supply the caption, which is the same obligation stated below for
 * numbers.
 *
 * **The obligation this passes to whoever builds the card.** One of two things
 * must be true, and the card author picks which:
 *
 *  - the spec carries IDENTIFIERS only — a comparison id, member ids — and the
 *    server derives every number it draws from the minter's own read; or
 *  - {@link CardMintPolicy} grows a `verify(spec)` hook that re-derives the
 *    covered set server-side and rejects a spec disagreeing with it.
 *
 * Until one of them holds, a `watching` card's numbers are the client's claim.
 * Do not add a card whose spec carries derived numbers about other people
 * without closing this first.
 *
 * Every refusal answers `ForbiddenException` with one message, and none says
 * which check failed or whether the comparison exists: a mint route that
 * distinguished "not a member" from "no such comparison" would confirm
 * comparison ids to anyone who guessed one.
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
    // A spec that cannot say which comparison it is of, whose view it was drawn
    // to, or who is on each of its rows cannot be checked — so it is refused
    // rather than waved through. Fail-closed here matters as much as it does in
    // the registry, and it is why an id is REQUIRED on every drawn person: a row
    // that declined to say whose it was would otherwise be a row nothing below
    // could rule on.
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

    // Consent, re-derived — the tracker comparison's own rule, reused rather
    // than restated. `comparison-audience.ts` says in its own header that
    // widening these signatures is how the media comparison reuses them and
    // that a second copy would be the drift AI.md's reuse rule exists to
    // prevent; this is the third caller and it copies nothing.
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
    // DERIVED from the drawn rows, never from a field beside them. `people` is
    // the array the card's `draw` and `alt` build every row out of, so a row
    // that reaches a pixel is a row that reached this loop — the property the
    // separated `memberIds` could not have, however carefully a client built it.
    //
    // The card may draw FEWER rows than this: it caps the picture and says
    // "+N more" for the overflow. So this checks a superset of what appears,
    // which is the correct direction — the cap is a layout decision made after
    // the fact, and a policy that trusted it would be trusting the client's
    // array length to decide who gets checked.
    for (const drawn of people) {
      if (!nameable.has(drawn.id)) throw new ForbiddenException(REFUSED);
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
