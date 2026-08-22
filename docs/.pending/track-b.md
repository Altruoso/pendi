# Track B — reasoning lifted out of `apps/pendi/api/` and `apps/admin/api/`

Durable design reasoning removed from API source during the comment sweep, with
the doc and section it belongs in. `docs/` is shared territory, so these are
staged here for the merge agent to fold in.

---

## → `docs/CARD_IMAGES.md`, §"Adding a card"

**A check that reads a field ADJACENT to the one that does the work checks
nothing.** A card's mint policy must derive the set it authorizes from the very
material the renderer draws — `spec.people`, the array `draw` and `alt` build
their rows out of — not from a list declared beside it. When the two are separate
fields, a spec can declare `memberIds: [self]` and draw four rows carrying four
real members' real positions, and the stored record agrees with it; the rule then
constrains nothing about the picture at all. Any future card that says who it is
about anywhere other than in the material it draws has the same hole, whatever
its policy looks like.

The corollary: a card that needs its CAPTION to be true needs the SERVER to
supply the caption. `WatchingCardMintPolicy` binds identity and explicitly does
not bind `name`, `title` or `note`, which stay free client text — tolerable only
because a member already legitimately holds every number in the comparison, so an
invented caption is forgery rather than disclosure. That bound does not survive a
card whose spec carries derived numbers about other people.

---

## → `docs/COMPARISONS.md`, §"Membership is not consent"

**A comparison that resumes replays everything logged while it was dormant, and
that is an unpaid debt rather than a feature.** Nothing is deleted when a
friendship or circle membership ends, so re-friending brings the comparison back
exactly as it was — including months of days recorded in the privacy of a cut-off,
retroactively readable with no fresh consent moment and no notice to either
person. Deletion is the wrong cure: it would destroy a comparison over a
fortnight's falling-out. The fix is upstream, in the UI — a restored comparison
MUST be surfaced at the moment the relationship resumes, as something witnessed (a
notice, or a re-offer) rather than something that quietly reappears. Whoever adds
a `resumedAt`-style field or a re-consent flow starts at `liveMemberIds` in
`apps/pendi/api/src/tracker-comparisons/comparison-audience.ts`, which carries a
`NOTE` pointing here.

---

## → `docs/NOTIFICATIONS.md`, §"Rhythm nudges" (DST)

The rhythm sweep runs hourly and fires inside a one-hour window in each person's
own clock, so DST is the only thing that breaks "one moment a week".

**Spring-forward, measured rather than reasoned.** A skipped local hour costs the
moment to the person whose qualifying TICK falls in it — a wake in the hour ENDING
at that tick, NOT a wake inside the skipped hour. Stating it about the wake
falsifies the wrong way: a wake inside the skipped hour usually still fires (02:30
in New York simply lands at 03:00), so a maintainer who tests that case sees the
nudge arrive and deletes a correct rule. Measured over ten DST zones × three years
at quarter-hour granularity: of 132 affected wake slots only 39 sit inside the
skipped hour, and of the 126 slots that ARE inside one, 87 get their moment
anyway. The half-hour zones (St John's, Chatham, Lord Howe) split differently
again, because an hourly sweep does not land on their local `:00` at all — the
other reason the rule cannot be phrased about the wake.

It is deliberately left alone. Every other residue in that file resolves toward
silence, and buying the morning back means either a marker table (which the design
does not have) or speaking outside the moment (which is what the moment prevents).
It costs one unsaid sentence a year to a person who is owed nothing.

**Fall-back** repeats a local hour, so a person can qualify twice; `collapseKey`
is per local DATE, so the transports replace rather than stack and `appendOnce`
writes one inbox row per day. Worst case is a second buzz, never a second item.

---

## → `docs/NOTIFICATIONS.md`, §"Who a sweep can reach"

**A rhythm nudge cannot reach somebody who has no device**, and the system's two
halves disagree about that. `rhythms` is deliberately kept OUT of
`CHAT_NUDGE_EXCLUDED` — saying in as many words that a chat-linked person who
opted in should hear it — while the candidate set is
`DeviceTokenRepository.usersWithDevices`, which guarantees the device-less ones
never can.

The single missing piece is an enumeration: `IntegrationLinkRepository` has no
`usersWithLinks`, no mirror of `usersWithDevices`, so chat-linked people cannot be
listed at all (`listForUser`/`listForUsers` both need the answer first). Everything
else is already there — the `integration_link_user` index would serve exactly that
query, and `IntegrationLink.timezone` is captured from the browser at approval time
for precisely this population, so their week can be placed without a device. Price
the work at "mirror one existing repository method", not at "make rhythms
cross-user".

---

## → `docs/WATCHING-TOGETHER.md`, §"Storage"

**The doc describes a path the code stopped taking.** Dedupe in
`MediaComparisonsService.existingComparisons` reads from the VIEWER's own
memberships (`listByUser`), not `MediaComparisonRepository.listByTitle`. The two
compute the same intersection — same set, and both underlying reads order by
`createdAt ASC`, so even the older-wins tie-break is identical — but `listByTitle`
returns every comparison about the title across the whole deployment, which for a
popular title is a large read whose only purpose is to be thrown away.

Two statements in §Storage are therefore now false: the justification of the
`media_comparison_title` index, and "Dedupe is the service's job, through
`listByTitle` intersected with the caller's own membership". That leaves
`listByTitle` with no production caller and `media_comparison_title` maintained on
every write for nobody — the exact cost the same document refuses one bullet later
when it declines a narrow `media_comparison_member_user`. Decide between dropping
the index and the method, or keeping them for a future read that genuinely starts
from a title; do not leave the doc describing the old path. The code carries a
`NOTE` pointing here.
