# Track F — relocations for the shared docs

Prose removed from source files in Track F's territory that is **not** narration
and should survive in a maintained document rather than in a comment. Each block
names its target doc and section. `docs/` is shared, so the merge agent folds
these; Track F did not edit any file under `docs/` other than this one.

---

## 1 → `docs/WATCHING-TOGETHER.md`, after § "What each field discloses, on the spoiler axis"

Removed from `packages/ts/card-images/src/cards/watching.ts`. It is an open
product question about the SHARE flow, not a fact about the card, and the card
file is the wrong place for the next person building that flow to find it.

> ### The disclosure a card cannot solve
>
> **The spoiler model is calibrated to ONE reader, and the only delivery
> mechanism is publication to many.** Everything the watching card does protects
> the person it was minted for: their own frontier is the boundary, and nothing
> past it is drawn. It protects nobody else in the channel. A reader on episode 3
> who sees the card reads "on 14" and "on 6" as plain numerals, because those
> points are at-or-behind the OWNER's spot and the picture has no idea anyone
> else is looking.
>
> The second half is sharper than the first: **a member's number is that member's
> disclosure, not the owner's.** Alex consented to a comparison, not to a
> channel — the same shape of question `completedAt` and `total` raise above.
>
> Settled already: only a MEMBER of the comparison may mint one, the card is
> drawn to the minter's own frontier, and the share copy must say that posting
> publishes to that channel permanently — before the post, not after.
>
> Three fields are deliberately absent from `WatchingCardSpec`: `furthest` for a
> covered member (the whole defence), `completedAt` (nothing is paid out for
> finishing), and `total` (per-member, two members may honestly disagree, and it
> publishes a run length nobody typed).

---

## 2 → `docs/CARD_IMAGES.md`, as a subsection of § "Adding a card"

Removed from `packages/ts/card-images/src/cards/allowance.ts`. The naming rule is
a decision about the product's vocabulary and about a wire enum, so it binds
every future card and not just this one. The file keeps a compressed statement of
what it does; this is the argument for it.

> ### Why the AI meter is `allowance` and not `balance`
>
> "Balance" is already spoken for by the TIME side of the product — `DayBalance`
> and `BalanceDay` in `@pendi/types`, the Goals tab's "Balance" section, and the
> balance ring. That card is about sleep, you-time, social and obligated minutes
> (`ProfileQuotas`) and has nothing to do with the AI meter. **A `kind` is a wire
> value that may be added to but never renamed**, so spending `balance` on the AI
> meter would misname it permanently.
>
> **One word for one thing: the bound is a LIMIT everywhere a person reads it.**
> The allowance card is the first surface in the product to name that quantity —
> there is no shipped meter anywhere else — and the app already says "limit" in
> the one place it speaks about it at all ("You've reached your Pendi AI limit
> for now"). Three nouns for one bound — "allowance", "cap", "limit", plus
> "ceiling" in the types — would teach a reader that a card and a chat message
> were describing different things. The `kind` stays `allowance` because it names
> the CARD, not the quantity.

---

## 3 → `docs/BOT.md`, § "Nudges", after the paragraph on `collapseTag` travelling as a digest

Removed from `packages/ts/events/src/contracts.ts` (`collapseTag`). The digest's
LIMIT is a security claim; leaving it only in a comment is how it gets oversold
in a later summary. The code keeps two sentences and points here.

> **The digest is not confidentiality against somebody reading the broker, and
> must not be sold as such.** A digest of a known input can be confirmed by
> anyone holding a candidate: hash it, compare. Entropy does not help —
> confirmation is the realistic attack, not guessing — so a HMAC under a
> server-side pepper is the construction that would defeat it, and it is
> deployable, since only Pendi ever computes a tag and no consumer verifies one.
>
> It is deliberately not bought, because it would be a lock fitted beside an open
> window. The tag rides in the same message as `title` and `body`, in plaintext,
> which say far more than a confirmed hash does: whoever can read the queue can
> already read "Sam sent you a message". The queue is trusted infrastructure
> inside the deployment, firewalled like the service routes, and holds ten
> minutes of messages. A pepper would raise the cost of learning something
> strictly less revealing than the sentence printed next to it, in exchange for a
> secret to configure, rotate, and get wrong.
>
> **If a nudge ever stops carrying its own `title` and `body`, revisit this in
> the same change.**
