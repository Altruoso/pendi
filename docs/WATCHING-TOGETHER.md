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
- **Stewardship, not authorship.** `owner` is the historical creator; who may
  act is the viewer's OWN member row's `role`. Never gate an affordance on
  `owner === signedInUser`.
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
- **It can genuinely dangle, and re-binding is the repair.** Untracking a title
  and adding it back mints a NEW row id. The membership row is untouched and now
  points at nothing. That is why `BindMediaComparisonRequest` exists at all when
  there is nothing to choose.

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
candidateUserIds)`, and **the gate is its signature**: it cannot answer without
being handed a candidate set, so there is no page size, offset or title that
walks it into strangers.

The four clauses the API must enforce:

1. **The candidate set is the viewer's ACCEPTED friendships, and nothing wider.**
   Not "everyone tracking this" filtered down — the query starts from the friend
   list, so the widest possible answer is a subset of people the viewer already
   knows.
2. **Blocks are excluded in both directions, and the read fails CLOSED** — the
   same `blockedEitherWayIds` treatment `visibleMemberIds` gives a comparison. If
   the block list cannot be read, the answer is empty.
3. **Both sides must have opted in, per title** — `TrackedMedia.openToCompany`
   on the friend's row AND on the viewer's own.
4. **The viewer must track the title**, which clause 3 already implies and which
   is stated separately because it anchors the question to something they did.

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
- `media_comparison_member_media` **must sort before**
  `media_comparison_member_user`. The hot lookup ("this row of mine just moved —
  who is watching it with me") binds both columns, both indexes cover a predicate
  column, and SurrealDB breaks that tie by NAME ORDER. `"media" < "user"`, just
  as `"tracker" < "user"` does for the tracker comparison. Rename either and the
  planner silently starts scanning every membership row in the deployment on
  every marked episode.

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
