# Pendi — Watching Together (one title, two playlists)

How two people who turn out to be watching the same show agree to see how far
the other has got. This is the design document behind
`packages/ts/types/src/media-comparisons.ts` (the entity, its members and its
DTOs) and `packages/ts/data/src/repositories/media-comparison.repository.ts`
(the two tables behind it). The types state their contracts in a line or two and
point here; the arguments live in this file.

**Read [`COMPARISONS.md`](COMPARISONS.md) first if you have not.** This feature
does not have a consent model of its own — it has that one, and the code says so
by importing it rather than restating it. What follows argues only what is
genuinely different.

## What it is, in one paragraph

A **media comparison** names ONE TITLE — a show, a book, a game — that friends
or the members of a circle agree to follow side by side. Each **participant**
binds their OWN `tracked_media` row for that title, and everybody in the
comparison can then see how far the others have got: how much they have marked,
the furthest point they have reached, whether they finished. **Watchers** bind
nothing and only read. The product calls this "watching together"; the types
call it a comparison, because that word is what tells a reader the consent rules
are the SAME rules.

## What is inherited, and why it is imported rather than copied

`ComparisonScope`, `ComparisonMemberStatus`, `ComparisonMemberKind` and
`ComparisonRole` are the tracker comparison's own enums, imported by
`media-comparisons.ts`. So are `isComparisonParticipant` and
`isComparisonWatcher`, which remain the mandatory way to read a kind —
`kind === "participant"` is false for any row stored without one, and a progress
list filtered that way silently drops the people it exists to show.

Everything those types carry holds here word for word, and
[`COMPARISONS.md`](COMPARISONS.md) is where each is argued:

- **The audience is one `scope` plus ONE `audienceId`.** A new audience is a new
  value, never a new column.
- **Declining or leaving DELETES the member row.** There is no `declined` state.
- **Consent is re-derived on EVERY read** from the friendship or circle edge,
  never trusted from the membership row. Blocks are filtered per-viewer and fail
  closed.
- **Stewardship, not authorship.** `owner` is the historical creator; who may act
  on the comparison is the viewer's OWN member row's `role`. Never gate Edit,
  Invite or Delete on `owner === signedInUser` — and gate LEAVE on exactly that,
  the one affordance the creator is refused.
- **Binding is for members.** A still-pending invitation is refused; accepting
  carries the `mediaId` and settles joining and binding together.
- **Everything is per-viewer.** `mediaId` and `role` only on the viewer's own
  row; `kind` on everybody's, because anyone whose progress is in this is owed
  the knowledge of who receives it. A member the viewer may not see is absent
  entirely, and nobody is told whether it was a block or a lapse.
- **Watching is opted into exactly as taking part is.** A watcher accepted an
  invitation; there is no other door in.

A second enum spelling "participant | watcher" for media would be the pollution
AI.md warns about, and the one thing it would guarantee is that a fix to one
feature silently misses the other. The same reasoning is why there is no
`InviteToMediaComparisonRequest`: inviting reuses `InviteToComparisonRequest`,
because naming people and the kind they join as is one question with one answer.

## The identity of a title, and where it lives

**This is the one structural difference from a tracker comparison, and the rest
of the design falls out of it.**

Two members' trackers are unrelated records that merely share a name. Nothing
connects Sam's "Water" to Alex's "Water" except that somebody typed both, so a
tracker comparison can only hold a NAME and let each participant point at
whatever they consider to be the same thing.

Here the two members' rows are two rows for the SAME catalog entry, and the
playlist already guarantees it: `tracked_media_unique` is UNIQUE on
`(user, provider, externalId)`, so each person has at most one row per title.

Three consequences:

1. **The identity lives on the COMPARISON** — `provider` and `externalId`,
   copied flat off the creator's row, plus `mediaKind` for the medium. Never one
   without the other: catalog ids collide freely between catalogs, so the pair is
   the identity and neither half is.
2. **A member's binding is a POINTER, not a choice.** `media` on the membership
   row names that member's own copy. There is nothing to pick — the unique index
   makes the answer unique — so the picker the tracker comparison needs collapses
   here to a confirmation.
3. **The identity is not editable, by anyone, ever.**
   `UpdateMediaComparisonRequest` excludes `mediaKind`, `provider` and
   `externalId` permanently. A different title is a DIFFERENT comparison, in
   exactly the way a different audience is; letting a steward swap it would
   retarget every other member's consent at something they never agreed to
   watch.

### Then why keep the binding at all?

Because it is doing three things the identity cannot:

- **It is the member's consenting act**, naming the record they are offering.
  The server validates it: yours, and this title.
- **It is the key into the capture table.** Marking episodes writes
  `activity_counter` under `kind: "media"` with `ref` set to the media row's id,
  which is what fills `lastWatchedDay` and what any future pace view would read.
- **It can genuinely dangle, and re-binding is the repair.** The membership row
  is untouched by anything that happens to the copy, so it outlives it. **Two
  things cause that, and only the second has a copy to re-bind to.** Plainly
  untracking the title leaves the pointer aimed at a row that is gone and nothing
  in the library to aim it at instead — the repair starts with tracking the title
  again. Untracking and adding it back mints a NEW row id, so the copy is right
  there and re-binding alone puts it right. Both are why
  `BindMediaComparisonRequest` exists at all when there is nothing to choose, and
  the first is the one a surface has to assume it is in: nothing about dropping a
  title implies adding it back, so copy that describes a re-add is describing
  something the reader may not have done. Any words written for this state have
  to hold both.

### Who is told about a dangling binding

Nobody is notified, and that is deliberate. The person untracked their own copy
a moment ago, so a push restating it carries no news and only pressure — the
"no guilt, no urgency" DESIGN.md holds every surface to, and the same refusal to
chase that `lastWatchedDay` makes below. Telling their COMPANIONS would announce
a change to somebody's private playlist, which is the exact disclosure the
coarse `media.comparison.changed` event exists to prevent (docs/MESSAGING.md).
What is owed is not an alarm but an accurate answer when somebody asks.

So the wire carries it, in the one place it is actionable: **the viewer's own
member row resolves its binding rather than reporting the stored column.**
`MediaComparisonsService.toWire` reads the row behind their pointer, and answers
`hasBound: false` with no `mediaId` when it is gone. That is what makes the
repair reachable — only you can re-bind your own copy, and a client told
`hasBound: true` has no reason to offer it. The read fails OPEN: `false` is a
positive claim that a copy is not on somebody's playlist, and a database that
could not answer is no evidence for it. It can only ever turn a `true` into a
`false`, never invent a binding, so a read that fails degrades to exactly the
answer the stored column gave before.

**Resolving the pointer is what gives the repair branch a server-side cause at
all.** Nothing could store an accepted participant without a copy — `bind` and
`acceptWithMedia` each write `media` and `kind` in one statement, and the service
refuses the row otherwise — so before this, no stored row could make `hasBound`
false on the viewer's own row, leaving only the mid-join window
`needsTheirCopy` names, and the surfaces behind it had nothing to answer for. A
dangling pointer is the cause that makes them load-bearing.

**The surfaces then have to say which cause they are in, and they do.** A repair
surface may only name what it can see, and what it can see is whether a row for
this title is on the playlist NOW: after a re-add there is one to point at, after
a plain untrack there is not, and "link the one on your playlist" is an
instruction the second person cannot follow. `media-comparison.svelte` and
`media-comparison-card.svelte` each branch on the viewer's own row for exactly
that; `bind-media-modal.svelte` already did, which is why it needed no change.
The rule is `needsTheirCopy`'s to state (`media-comparison-view.ts`), and it
records all three causes.

**And a dangling binding is not a pending invitation.** The two share a wire
shape and nothing else: a pending invitee is not in yet, while this person
accepted and everybody else agreed to an arrangement that includes them. So the
repair is offered ALONGSIDE the comparison — positions, the exit and their
steward controls all stay — and never in place of it. Folding the two into one
"needs me" is the mistake that shape invites, and app-core's surfaces are written
not to.

**The remainder, stated rather than implied: every OTHER member's `hasBound`
still reports the stored pointer.** So a companion whose copy is gone reads as
bound, which `MediaComparisonMember` glosses as "has not started" rather than
"does not have this on their playlist" — the one distinction that field exists
to draw. Resolving it for everybody would put a point read per member on every
comparison read, `list` included, to draw a distinction on other people's rows
that the viewer cannot act on. Their position already reads as nothing to show
rather than as having left, which is the answer this feature promises for an
absent row.

**`TrackerComparisonsService.toWire` reports its `hasBound` the same
stored-pointer way, and that is fine there for a reason that does not carry
over.** Not because a tracker cannot dangle — it can, and
`TrackerService.remove` says so in as many words: members stay bound and simply
have nothing to show. It is fine because of what the two surfaces do with the
field. The tracker page offers its picker UNCONDITIONALLY
(`pages/comparison.svelte`): `hasBound` picks the LABEL — "Change" when bound,
"Pick one" when not — and never whether the button is there. So a `hasBound`
that is stale costs a wrong word and hides no repair. Here the bind door is
offered ONLY when `hasBound` is false (`needsTheirCopy` in
`media-comparison-view.ts`), because a unique row per title means there is
nothing to pick and the affordance would be noise otherwise. So on this side, and
only on this side, the stale value is the thing standing in front of the repair.

### Title and art are a display snapshot, not identity

`title`, `imageUrl` and `url` are copied from the creator's row at creation.
Members' rows can legitimately disagree about a title's wording — different
catalog revisions, different romanisations — and will usually disagree about
art, so the comparison carries the one answer everybody reads, exactly as
`TrackerComparison.name` does. A steward can refresh it; that changes what
everyone READS and nothing about what is being compared. `imageUrl: null` drops
the shared art, and clients fall back to whatever the viewer's own row shows.

**One rule the write path must not get wrong: the snapshot is provider art
only.** A member's custom cover is a `library_item` they own, linked through
`tracked_media.coverItemId` and resolved into `imageUrl` at the WIRE layer. A
service that snapshots a resolved wire row therefore publishes one person's
private library asset to the whole comparison. Snapshot the STORED
`tracked_media.imageUrl` column. Both the type and the row shape say so; it is
repeated here because it is invisible at the call site.

## Position, not pace

`MediaComparisonMemberProgress` carries no per-day series, and that is a
decision rather than an omission.

**There is no per-day truth to carry at this grain.** `watchedEpisodes` is a set
of numbers with no timestamps — nothing records WHEN episode 7 was marked — so a
daily series cannot be reconstructed from the playlist at all. It would need new
per-episode event storage, which is a real feature and not a field.

**And the pace question already has a home.** Marking episodes writes the shared
`activity_counter` under `kind: "media"`, keyed by the media row's id, which is
exactly what the ordinary tracker system reads (`media` is in `CAPTURED_SYSTEMS`,
trackers.ts). "Episodes a day, side by side" is therefore a TRACKER comparison,
with a real band, a real axis and all the statistics in
`robust-stats.ts` behind it. Building a second, weaker daily series here would
duplicate a feature that already exists and is better at the job.

**Which leaves the question this feature was actually asked for:** two people
found out they are watching the same show, and want to know where the other is
so they can talk about it without spoiling it. That is a POSITION. So:

- **`watched`** — how many parts they have marked. The length of their set, not
  its largest entry: people skip and people rewatch, and a largest-entry count
  would claim every episode below it had been watched. `0` is a real value here
  (bound, marked nothing) — unlike an absent day in a tracker series, which is
  never a zero.
- **`furthest`** — the highest number they have marked. This is the spoiler
  frontier, and it is the field that answers the actual question: `watched`
  alone cannot distinguish episodes 1–5 from 1, 2, 3, 4 and 11. ABSENT when
  nothing is marked, deliberately not `0`, because episode 0 is a real number in
  some numbering and "furthest: 0" would be indistinguishable from having
  watched it.
- **`total`** — the run's length, from that member's OWN row's captured
  metadata.
- **`completedAt`** — from their own row. Absent means not finished, which for
  an ongoing run is the ordinary state and not a shortfall.
- **`lastWatchedDay`** — the most recent local day the capture table saw.

### What each field discloses, on the spoiler axis

The tone axis ("absence is not a shortfall") is not the only one these fields sit
on, and the second one is the whole reason the feature exists. Stated per field,
because two of them leak along it in a way that is invisible from their names:

- **`furthest`** is the spoiler frontier and is meant to be. It is the field a
  companion asks for, and it discloses exactly one number.
- **`completedAt` discloses more than "they finished".** Completion is gated on
  the run being closed (`meta.releaseStatus`), so its mere PRESENCE tells a viewer
  three episodes in that this story is over and HAS an ending — which is a
  structural spoiler nobody typed. It cannot be withheld without gutting the
  field, so it is named here instead.
- **`total` publishes a run length the viewer's own row may not carry.** Learning
  that the thing you are four chapters into runs to exactly twelve is a real, if
  mild, disclosure about its shape, and it arrives from somebody else's snapshot.

**The surface rule this implies, which the UI track inherits: a member's position
PAST the viewer's own is revealed on ask, not at rest.** A viewer on episode 3
opening the comparison should see that their companion is further along without
being shown the number, with the number one deliberate tap away — the same
courtesy a person extends in conversation. At or behind the viewer's own point
there is nothing to protect and everything shows. This cannot be enforced by the
wire shape, which is why it is written down: the server sends the honest numbers
to everyone who consented, and the client is what decides when to say them out
loud.

### Nobody is ahead or behind

**This is the most rankable shape this family has shipped, and it needs the
refusal written down for that reason.** A tracker comparison makes cross-member
numbers unpairable on purpose: `memberCriterion` will not convert between units,
`aboveAxis` has no low-side flag because the only thing a renderer could do with
one is characterise somebody as "behind", and a percentage is never printed. None
of those defences survive the move to a shared title — the subject is identical
by construction, so `furthest` and `watched` sort cleanly and the leaderboard
writes itself unless somebody says no.

So, explicitly:

- **`progress` is ordered by `joinedAt`, exactly as `members` is, and must never
  be ordered by position.** Sorting by `furthest` or `watched` is a ranking
  whichever direction it runs, and doing it client-side is the same act one layer
  up.
- **No "first to finish", no "ahead of you by N", no place numbers, no podium, no
  fastest-reader, no per-member verdict of any kind.** Two people at different
  points in a story is the ordinary state of watching something together, not a
  result.
- **Nothing is paid out for `completedAt`** — no colour, badge, check, confetti or
  completed state visible to other members. This is exactly the refusal
  [`COMPARISONS.md`](COMPARISONS.md) makes at the tracker goal line, and for the
  same reason: pay something out for arriving first and the group is racing, which
  is the opposite of the thing this was built for. DESIGN.md sanctions a gentle
  check on completion where somebody is looking at their OWN day alone; it does
  not carry into a surface other people are reading.

What a surface MAY do is show where each person is, plainly, and let a reader see
for themselves — the same latitude the tracker chart has when it draws bars of
different heights and calls none of them a verdict.

**`watchedEpisodes` itself is deliberately NOT on the wire.** Two scalars answer
both real questions; the full set answers far more than was asked. Exactly which
episodes somebody skipped, or went back to, is a read of their habits that "how
far are you" does not need, and the finer material stays in the library it
belongs to.

### Two members may honestly disagree about `total`

Each row snapshotted the catalog when it was added, so a season announced since
moves only the newer one, and one run is seen at two moments. `total` is
therefore PER MEMBER, and a renderer must not treat a difference as an error or
pick a winner — the same refusal to convert between members' own criteria that
`memberCriterion` makes in a tracker comparison, for the same reason: a number
is only meaningful against the denominator it was stated with.

Nothing stores a third, comparison-level total. It would go stale independently
of both rows, with nobody who owns refreshing it, and would be wrong in a way
neither member could see or fix.

### `lastWatchedDay` is a day, and it is not a lapse

It comes from `activity_counter`, which buckets by the MARKING user's own local
day and keeps no clock time. A day is therefore the finest truth available, and
typing it as a timestamp would invent precision the data does not have and imply
a timezone it has no opinion about.

**ABSENT means no capture rows** — a title marked before the capture existed, or
through a path that did not write it. It is not "never watched", and nothing may
render it as one.

**And nothing built on this field may count the days since.** No "you haven't
watched in 12 days", no chasing, no falling behind. It is here so that two people
can see whether they are both still going, which is the warm reading and the only
sanctioned one. DESIGN.md's no-streaks-as-pressure rule applies with extra force
to a field that is about somebody ELSE.

### What a client must not infer

The response has no window and no `tz`, which is the visible consequence of all
of the above. `comparison.members` and `progress` differ in length and in order —
the first is everybody including watchers and pending invitees, the second is
bound accepted participants alone — so **join them on `userId` and never by
index**. A comparison is BORN in a state where they differ: one accepted creator,
one pending invitee.

And, as everywhere in this family: a single entry is a complete answer. One
participant with any number of watchers is a first-class arrangement, never an
error or an empty state.

## Finding each other

The feature starts with a discovery: two people find out they are watching the
same thing. `MediaCompanionsResponse` is that answer, and the consent rule around
it is the most delicate part of this design, because **a playlist is private and
"who else is watching this" is a question about other people's private data.**

`TrackedMediaRepository.usersTracking` already answers "which users track these
titles" and has NO consent filter of any kind — it is the release-notification
sweep's reverse index, and it is safe only because its caller notifies each user
about their own row and nobody ever learns who else came back. Backing a
discovery surface with it would hand out the reverse index of every private
playlist in the deployment. It now says so in its own doc comment.

The gated read is `TrackedMediaRepository.openCompanions(provider, externalId,
viewerUserId, candidateUserIds)`, and **the gate is its signature**: it cannot
answer without being handed a candidate set, so there is no page size, offset or
title that walks it into strangers.

**It also enforces the symmetry itself**, rather than asking a service to
remember it. The viewer rides along in the same `IN` list as the candidates, and
if their own row for the title does not come back open the answer is empty — one
query, no extra round trip, and the clause the whole privacy model was invented
around is not left in a comment. That it is enforceable at all is a small piece
of luck worth naming: the viewer's own consent lives in a `tracked_media` row, in
the very table the method already reads.

The four clauses, and who enforces each:

1. **The candidate set is the viewer's ACCEPTED friendships, and nothing wider.**
   Not "everyone tracking this" filtered down — the query starts from the friend
   list, so the widest possible answer is a subset of people the viewer already
   knows. **The API's**, because no repository over this table can see a
   friendship.
2. **Blocks are excluded in both directions, and the read fails CLOSED** — the
   same `blockedEitherWayIds` treatment `visibleMemberIds` gives a comparison. If
   the block list cannot be read, the answer is empty. **The API's**, for the
   same reason.
3. **Both sides must have opted in, per title** — `TrackedMedia.openToCompany`
   on the friend's row AND on the viewer's own. **`openCompanions`'s**, enforced
   in the query itself.
4. **The viewer must track the title**, which clause 3 already implies and which
   is stated separately because it anchors the question to something they did.
   **`openCompanions`'s** — a viewer with no row cannot come back open, so it
   falls out of clause 3 rather than needing its own check.

**The answer carries no progress, and must never grow any.** Where somebody has
got to is what a comparison is FOR, and a comparison is accepted before it is
read. A discovery answer that leaked a chapter number would hand out the whole
feature without anybody agreeing to it.

### Why the opt-in exists, and why it is symmetric

Friendship alone is not consent to publish a playlist. People are friends with
colleagues and relatives, and "what I am watching" is exactly the kind of thing
somebody may be glad to share with two of their friends and with none of the
others. So `TrackedMedia.openToCompany` is a per-TITLE switch, which is the
finest grain available and the one that matches how people actually feel about
this: open about the show, private about the book.

**ABSENT AND `false` BOTH MEAN NO**, and absent is what every existing row says.
A privacy switch fails closed; nothing back-fills it, and nothing may read a
missing value as consent.

**It is required on BOTH sides because the fact is not either person's alone.**
"We are both watching this" cannot be disclosed to one of them without being
disclosed about the other. Making it symmetric means nobody learns what is on
somebody's playlist without being findable on it themselves, which is the same
mutuality the accept step already has. The cost is that an empty list is the
ordinary answer — so a surface meeting one should offer the toggle, warmly,
rather than report a failure.

## Storage

Two tables, mirroring the tracker comparison's pair, both declared in
`schema.ts` (production SurrealDB serves only DEFINEd tables) and both purged.

| Table                     | Id                                 | Notes                                                |
| ------------------------- | ---------------------------------- | ---------------------------------------------------- |
| `media_comparison`        | normal record id                   | the title, the audience, the display snapshot        |
| `media_comparison_member` | composite `[comparisonId, userId]` | one row per member; joining twice is unrepresentable |

Indexes, and the reasoning that is not obvious from reading them:

- `media_comparison_owner`, `media_comparison_audience` — "comparisons I
  started" and the circle cascade, exactly as the tracker comparison's are.
- `media_comparison_title` on `provider, externalId` — the read with no tracker
  analogue, because two members' rows here are two rows for the same catalog
  entry and the service has to ask "do these two already have one for this".
  Both columns are TOP-LEVEL scalars copied flat off the tracked row, because
  **SurrealDB will not use a composite index whose second column is a nested
  path** — the same denormalisation `project_step.projectId` makes.
- `media_comparison_member_user_media` on `user, media` — ONE composite, and
  both halves of that decision are load-bearing.

  **Why one index and not a pair.** The hot lookup ("this row of mine just
  moved — who is watching it with me") binds both columns; `(user, media)` leads
  with `user`, so the same index also serves `listByUser` and the purge's
  `WHERE user = $uid`. A separate `media_comparison_member_user` would index a
  prefix of this one and be maintained on every write for nothing — the call
  `plan_conflict_decision_key` already makes.

  **Why this name — and how much the name actually decides.** Name order is a
  **TIE-BREAK, not the rule**. Where two candidates are _otherwise equivalent_
  for the predicate, the pinned 3.1.3 takes the alphabetically **LAST** one, so
  a composite competing with a single-column `<table>_user` must sort **after**
  it — the rename block at the top of `schema.ts` records exactly that
  (`pursuit_user` / `pursuit_user_media`), and `_user_media` satisfies it.

  It decides nothing where the candidates are not equivalent, and two measured
  counterexamples on that same 3.1.3 are worth carrying, because an earlier
  revision of this section stated the rule as an absolute and was believed.
  Given both `_user` and a `_user_<col>` composite, a read binding ONLY `user`
  takes the single-column `_user` — the alphabetically EARLIER name — because
  the composite would serve it as a mere prefix. And `release_notice` takes
  `release_notice_status` over `release_notice_user_status` for
  `WHERE user IN (…) AND status = …`, which is why chunking that read is a
  pessimisation rather than a fix (see `MAX_IN_LIST` in
  `packages/ts/data/src/internal/query.ts`, where chunking it measured **2.5x
  SLOWER**). EXPLAIN, then name.

  So `_user_media` is the **safe** name rather than the only working one: once
  the `REMOVE` above has run there is no `_user` left to lose to, and a lone
  composite is chosen whatever it is called — verified on 3.1.3, which
  disproves this section's former claim that
  `media_comparison_member_media_user` "would NOT" work.

  An earlier revision of this branch had a single-column `_media` beside
  `_user`, on the belief that the FIRST name wins. It is removed with
  `REMOVE INDEX IF EXISTS`, the way `time_slice_container` was, because
  `DEFINE … IF NOT EXISTS` never drops an old name. The tracker comparison's
  membership pair carried the same mis-sorted shape and **has since been fixed
  the same way** (#207, now done, not deferred): both narrow names are
  `REMOVE`d and replaced by the single composite
  `tracker_comparison_member_user_tracker`, measured on 3.1.3 at 234µs against
  5230µs for a member of 3000 comparisons. `schema.ts` and
  `tracker-comparison.repository.ts` carry that measurement and the corrected
  naming rule beside the composite.

There is deliberately **no UNIQUE constraint** stopping two comparisons over the
same title with the same people. A friend-scope comparison stores no `audienceId`
at all — its audience is exactly its member rows — so the tuple that would have
to be unique is not on the table to constrain. Dedupe is the service's job,
through `listByTitle` intersected with the caller's own membership.

**Purge ordering is load-bearing.** The three media-comparison statements sit
beside the tracker comparison's and BEFORE `DELETE circle WHERE owner = $uid`,
because the collection subquery reads `circle`. Move them after and it silently
returns nothing, stranding every circle-scoped comparison of a departing owner.
They use their own `LET` variable rather than sharing the tracker block's:
the two id spaces are different tables, and reusing one list would make a
`meta::id` collision into a cross-table delete.

## Where the code lives

| Symbol                                                                                                                                                               | File                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `MediaComparison`, `MediaComparisonMember`                                                                                                                           | `packages/ts/types/src/media-comparisons.ts`                       |
| `CreateMediaComparisonRequest`, `UpdateMediaComparisonRequest`, `BindMediaComparisonRequest`, `AcceptMediaComparisonRequest`                                         | same                                                               |
| `MediaComparisonMemberProgress`, `MediaComparisonProgressResponse`                                                                                                   | same                                                               |
| `MediaCompanion`, `MediaCompanionsResponse`                                                                                                                          | same                                                               |
| `ComparisonScope`, `ComparisonMemberStatus`, `ComparisonMemberKind`, `ComparisonRole`, `InviteToComparisonRequest`, `isComparisonParticipant`, `isComparisonWatcher` | `packages/ts/types/src/comparisons.ts` — **shared, not copied**    |
| `TrackedMedia.openToCompany`, `UpdateTrackedRequest.openToCompany`                                                                                                   | `packages/ts/types/src/media-catalog.ts`                           |
| `MediaComparisonRepository`, `MediaComparisonMemberRepository`, `MediaComparisonRow`, `MediaComparisonMemberRow`                                                     | `packages/ts/data/src/repositories/media-comparison.repository.ts` |
| `TrackedMediaRepository.openCompanions`, `.setOpenToCompany`                                                                                                         | `packages/ts/data/src/repositories/media.repository.ts`            |
| `ActivityCounterRepository.lastDay`                                                                                                                                  | `packages/ts/data/src/repositories/activity-counter.repository.ts` |
| `media_comparison`, `media_comparison_member` tables + indexes                                                                                                       | `packages/ts/data/src/schema.ts`                                   |
| the three purge statements + `USER_PURGE_TABLES` rows                                                                                                                | `packages/ts/data/src/purge.ts`                                    |
