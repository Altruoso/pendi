# Messaging, presence, and shared media

How people reach each other in Pendi, and how Pendi reaches them. This covers
four surfaces that share a lot of machinery and are easy to mistake for each
other:

- **Human messaging** — friend DMs and circle threads, with attachments,
  replies, reactions and link previews.
- **Chat with Pendi** — the assistant conversation, which is not a message
  thread at all: it has its own endpoints, its own table, and cards instead of
  bubbles.
- **Availability** — when someone is free, and who is allowed to know.
- **Shared media** — the library a person builds, the picker they pull from,
  and the private storage all of it lives in.

The types are in `packages/ts/types/src/`: `messages.ts`, `message-media.ts`,
`chat.ts`, `availability.ts`, `media-library.ts`, `stories.ts`, `social.ts`,
`circles.ts`, `feeds.ts`, `group-projects.ts`. This document holds the reasoning
those files used to carry inline; the files themselves keep the contracts a
caller has to obey.

---

## Conversations

A conversation id is derived, never persisted: `dm:<lowUserId>:<highUserId>`
for a 1:1 — the sorted pair, so both sides compute the same id without
coordinating — or `circle:<circleId>` for a group thread. The assistant sits at
the pseudo-id `ai:pendi`, which is **not** a real message thread; it keeps the
dedicated `/chat` endpoints and the `chat_message` table.

This mirrors the composite-natural-id style already used for `friendship` and
`circle_member`, and it buys one specific thing: unfriending someone, or
leaving a circle, needs no conversation cleanup. There is no row naming the
conversation, so there is nothing to garbage-collect and nothing to leave
dangling.

The cost is that an id alone proves nothing about who may read the thread.
`parseConversationId` will happily take `selfId` and hand back "the other
side" of a DM, but a `selfId` that isn't in the pair simply falls back to the
second member — it does not object. **Participation is the caller's check, not
the parser's.** The cheap form is to recompute `dmConversationId(selfId,
otherUserId)` and compare it to the id you were given.

## Attachments

A message can carry an attachment alongside its text, or instead of it. The
shape is deliberately provider-neutral: `source` says where the media came from
and `kind` says what it is, so the gif/sticker/clip/meme picker (`source:
"klipy"`) and user uploads (`source: "upload"`, kind image/video/file/audio)
ride the same field, the same wire, and the same bubble renderer. `sourceId` is
the provider slug used for share and report tracking.

Adding a second provider should be a new `source` value and an adapter, not a
new column and a second renderer.

### The send-time boundary

`SendAttachment` is discriminated by `source`, and the two branches are
asymmetric on purpose.

A Klipy pick echoes the provider's own CDN urls back to us — those urls came
from our proxy in the first place, and the media renders directly from the
provider.

An upload does **not** carry a url. It references the server-side S3 **key**,
under the sender's own `messages/{userId}/…` prefix (or `library/…` for an
asset re-sent from their library). The server validates that prefix, HEADs the
object to confirm it exists and to read its size, and mints a short-lived
presigned GET only when someone with access reads the message.

That asymmetry is the whole security story for uploads: because the client
never supplies a display url for its own media, **an upload cannot smuggle an
arbitrary url into someone else's client.** Any change that lets an upload
branch carry a url — for convenience, for an optimistic render, for anything —
removes the boundary.

The same instinct runs through the rest of the surface. A custom reaction is
sent as a `:shortcode:`, and the server resolves and re-signs the image from
the reactor's own library rather than trusting a client-supplied url, so the
picture on the bubble is authentic, host-controlled, and never expires.

## Link and video embeds

`VIDEO_EMBED_RULES` maps a known video/audio provider to an embeddable iframe
`src`. It is pure and dependency-free so that **one** table drives both
consumers: the server embed service, which unfurls links in DM and circle
messages, and the client chat renderers, which unfurl links the Pendi
conversation would otherwise show as plain text. Two copies of this table would
drift, and the drift would show up as a link that plays in one surface and not
the other.

The safety property is worth stating plainly. Each rule's regex captures an id,
and the `embed` function builds the `src` from that captured id and a fixed
host string. The result is therefore always an allowlist-computed URL — **model
output, or a stranger's message text, never becomes an iframe src.** A rule
that interpolated the matched URL rather than a captured id would quietly give
that property away.

`host` is the page the iframe rides on; Twitch and Kick require it as their
`parent` parameter.

YouTube resolves to `www.youtube-nocookie.com` rather than `www.youtube.com`.
The privacy-enhanced host sets fewer referrer and consent gates, which is
friendlier to embedded WebViews (Tauri) and to per-video embed policies — the
common cause of "the player just won't load".

Anything that is not a video provider becomes an OG card instead: title,
description, thumbnail, site name. `MessageEmbed.embedUrl` is set only for the
iframe case, so its presence is how a renderer decides between a player and a
card.

A reply is a **denormalized snapshot** taken at send time, the way WhatsApp
does it: sender name and text, frozen. The quote renders with no extra fetch,
and it survives the parent message later being edited or deleted.

## The clip picker

The picker in the composer is server-proxied and key-gated. The Klipy key is a
path segment in Klipy's own URLs, which means it cannot be exposed to a
browser; every request goes through our `/clips` proxy instead. A picked item
then rides on a message as `MessageMedia { source: "klipy" }`.

Availability is reported **in** the response — `available`, and `aliveKinds`
for the per-tab health Klipy reports — rather than through a separate
capability call. The UI can therefore show a precise "this needs a key" state
on the first request it makes. That matches the convention already used by
media search (`providers[]`) and the place picker (`provider`).

The shapes are neutral for the same reason the attachment shape is: Klipy is
one source. A second provider, or an upload tab, or an emoji tab, should reuse
`ClipItem` / `ClipFeedResponse` rather than introduce a parallel vocabulary.
The one Klipy-specific concession is `ClipAd`: a sponsored cell injected inline
around the third or fourth grid position, whose `url` is an iframe source. The
creative fires its own impression and click pixels, and it carries no slug — so
it is never selectable and never trackable on our side.

## The media library

A person's library holds custom emoji, stickers, saved gifs, Showcase media,
and baked trees. It is personal, with an optional instance-wide `global` scope.

**An emoji and a sticker are the same asset.** `kind` is only the picker's
default size hint; what actually drives render size is the message text —
`:code:` renders inline, `::code::` renders as a block. Storing them as one
thing is why `SaveEmojiToLibraryRequest` can let you re-file someone else's
sticker as your emoji: it is the same art at a different size.

`keywords` power the `:`-autocomplete, which is why one asset can answer to
both `:amazed:` and `:surprised:`.

### Why `media` is the odd one out

emoji, sticker and gif uploads are transcoded to WebP server-side, and a saved
Klipy gif simply keeps its CDN url. The `media` kind breaks all of that, and
deliberately:

- It is a full-fidelity image **or video** the user picks for the home
  "Showcase" widget, so it is stored **as-is**. No transcode means APNG,
  animated WebP, alpha GIF and video survive intact — a WebP pass would flatten
  exactly the things that make a showcase worth showing.
- It gets a larger 25 MB cap rather than the 8 MB pre-transcode budget.
- It carries no shortcode; there is nothing to type it into.
- It is served with a long-lived, cacheable presigned GET. A heavy video must
  not re-download on every render (see the library service).

Because the server never decodes a `media` upload, the client is the one that
supplies the real mime type and the probed width/height/duration on finalize.
Cover art for pursuits and tracked media rides this same path — same storage,
same cap — narrowed to image types, since a cover is a poster and never a
video.

### Private storage, presigned both ways

All user media — avatars, circle photos, story photos and videos, library
assets — lives in **private** S3. Nothing is public-read.

Clients upload directly to S3 with a presigned PUT and then call finalize;
downloads are short-lived presigned GET urls that the API mints only after an
access check. `requiredHeaders` must be sent verbatim on the PUT or the
signature will not validate, and `sha256`, when supplied, is bound into the
signature and re-checked on finalize.

The limits in `media-library.ts` are the single source of truth for both sides:
the API validates against them and the client uses them for pre-flight checks
and picker configuration.

## Chat with Pendi

The assistant conversation renders **cards**, not bubbles. A card is attached
to a tool result and is UI-only — the model never sees one, its view stays
`ToolOutcome.result`.

### Anchors

`ChatCardAnchor` names the Life surface a card belongs to, and doubles as the
live-refresh signal for that surface. It started as the set of profile-embedded
anchors (commitment, amenity, practice, rhythm, media, pursuit, exam, todo,
reminder, quotas) and grew when the pre-commit preview card arrived, because a
preview spans **every** mutating tool rather than just the ones that write into
a profile. `block` (a day-plan timeline block), `project` (a project and its
steps), `settings` (focus style, a one-off wake time) and `profile` (Life → Me:
about-you fields, essentials, and Pendi's read on you) all exist for that
reason.

### Preview, then commit

Nothing mutating is written on the model's say-so. A mutating tool first
returns a `preview` card: the filled-out form it _would_ write, shown pending
with Confirm / Edit / Cancel. `action` drives the confirm button's label and
tone, so a removal reads as destructive.

The card carries the exact tool call that commits **that** preview alone.
Clicking Confirm re-issues it verbatim with `confirm: true` through
`POST /chat/commit`, which means a turn that produced several previews commits
one form per click — never the whole batch. The commit endpoint binds the call
to the caller's own account server-side, so it can only ever touch their own
data: the same reach the conversation already had.

The body also carries the caller's own clock, the way a turn does, so a card
that showed a day writes that day even when the confirm is held past midnight
or lands on a server in another zone. Sending none is a real answer, not an
omission: the server then reads the zone it holds for the person, which is what
an older app does and what a caller running somewhere else — a bot host that
could not resolve the user's zone — should say rather than stamping its own.

Cards from before this existed have no `commit` and fall back to the older
"reply yes" path.

A settled preview stays settled. `dismissed` persists a decline so that a
reopened or reloaded chat shows it read-only rather than re-offering the
buttons — the mirror image of a committed preview swapping itself for its
"it's done" card.

The `media_picker` card is the same idea in a carousel. Media search matches
render as a poster strip, and each tile carries the exact `track_media` call
that adds _that_ title, so a tap commits one item through the same per-card
endpoint. Its `added` flag is the tile's version of `dismissed`. This is purely
additive: the model still sees the search result JSON and can still offer a
normal preview when the person names a title out loud.

### The lookup trust boundary

Mid-turn, the server can ask the browser to run a keyless media lookup — AniList,
TVmaze, Open Library, all CORS-open — on the user's own IP, and post the results
back to `POST /chat/lookup`. It sends a `lookup` stream event only when the
request announced `lookups: true`, and falls back to a server-side search if no
answer arrives in time, so a closed tab or an old client never stalls a turn.

That callback is the point where **browser-supplied data enters the model's
context**, so `ChatLookupMedia` is stricter than the provider-shaped
`MediaSearchResult` it mirrors. Every string is bounded, art and links are
https-only, and every number must be finite and plausible. These rows flow into
three places that all matter: the model's context, the picker card, and — via a
tile tap — `track_media`, whose `url` renders as a clickable link.

The server **rejects** violations rather than trimming them. An honest client
shapes its rows with `toChatLookupResults` before posting, which drops nulls,
non-https art and links, off-range numbers and oversize strings. So a rejection
only ever means a tampered payload, and the turn just falls back to a
server-side search. The in-flight lookup id is unguessable, owner-checked and
one-shot.

## Realtime

`RealtimeEvent` is a single per-user SSE stream carrying every event whose
audience includes that user — the circle and social changes made by anyone they
share state with.

Events are **intentionally coarse**. With few exceptions they carry ids and
nothing else, and the client responds by refetching the relevant slice rather
than patching state in place. This is a deliberate trade: a chattier protocol
would be a second source of truth for data the API already serves, and the two
would disagree under races.

Three consequences worth knowing:

- **The one enriched event is `message.created`**, which carries a sender and a
  short preview so the conversation list can patch in place — bump activity,
  set the preview, bump unread — without a refetch. An _open_ thread still
  refetches its tail, because ordering has to be authoritative. Senders receive
  their own echo too, for multi-device, so clients dedup by `clientMsgId`.
- **Coarseness is sometimes the privacy property.** `comparison.changed` fires
  both when a comparison's membership or settings change and when one of its
  members logs into the tracker bound to it. That is deliberately not two
  events: the client's response to either is the same refetch, and splitting
  them would leak _which_ member logged to everyone on the stream.
  `media.comparison.changed` is the same argument for a title watched together —
  membership, settings, and a member marking progress, all under one event, so
  the stream never says who just watched an episode. **It is a separate variant
  and not a second publisher of `comparison.changed`**, because that event's
  `comparisonId` addresses `tracker_comparison`: one event carrying ids from two
  tables hands every client an id it cannot tell apart, and the refetch goes to
  the wrong endpoint silently, since a miss is indistinguishable from a
  comparison that was deleted. `MediaComparisonFanoutService` publishes it on
  every membership change, and on the two writes that move where a member
  stands: an episode marked and the copy untracked (which moves that member's
  position to nowhere — the membership row outlives the copy with its pointer
  dangling, so `listByMedia` still resolves the audience and the progress read
  answers "nothing to show" instead of dropping the member). The read that
  resolves that second audience is
  `MediaComparisonMemberRepository.listByMedia`.

  **Each of those two writes has two doors, and the cue is issued once for
  both.** `TrackedMediaService` (`apps/pendi/api/src/media/`) owns
  `updateProgress` and `untrack` and announces off them, so
  `PATCH`/`DELETE /media/track/:id` and the `mark_watched` / `untrack_media` chat
  tools all reach the same announcement — the shape `TrackerService` already had
  on the tracker side, and the reason that side never grew the equivalent hole.
  `chat.service.ts` binds that service as the `trackedMedia` port, which is what
  `media-fanout.wiring.esm.spec.ts` asserts: the repository satisfies the same
  port and announces nothing, so `tsc` cannot tell the two bindings apart.

  **One end of this is still open, and it is TWO writes rather than the one this
  paragraph used to name.** Both belong to `MediaController.healEpisodeCounts`,
  and both go through the repository deliberately. Its `persist` callback writes
  `meta.episodes` through `setMeta`, which `MediaComparisonsService.readProgress`
  publishes as `MediaComparisonMemberProgress.total` — TMDB's `/search` omits
  `number_of_episodes`, so a tracked show lands with no run length and gains one
  later, taking every companion's view from "6 watched" to "6 of 12" with no cue.
  Its `complete:` callback stamps `completedAt`, the field WATCHING-TOGETHER.md
  singles out as disclosing more than "they finished". The heal also runs from
  `GET /media/tracked`, so closing either means deciding that a repair discovered
  on somebody's READ may fan out to other people — a decision to take
  deliberately, not by swapping which object the call is made on.

  The client end is CLOSED. `media-comparisons.svelte.ts` calls
  `onLive('media.comparison.changed')` and refetches the comparison it names;
  the tracker variant's listener lives in `comparisons.svelte.ts`. **They are in
  different files on purpose, and it is worth saying so** — the two stores are
  separate, so looking for this one beside the tracker's finds nothing and reads
  exactly like an absence. It read that way here for a while.

- **`subscription.changed` is payload-less on purpose.** The client never
  trusts a value in the event; it refetches `GET /subscription` for the
  authoritative entitlement.

`availability.changed` is the odd one that carries a `userId`, and it is worth
distinguishing from its neighbours. It means that person's availability
_content_ moved — open-hours windows, or the day schedule that feeds mutual
free time — and it goes to everyone who can see them (accepted friends and
circle co-members). The `userId` lets a viewer recompute only when it is the
friend they are looking at, or a member of the circle they have open.
`friends.changed` and `circle.changed`, by contrast, signal relationship and
sharing changes.

`AdminEvent` is the same design on the admin dashboard's own stream, fed by the
RabbitMQ event bus (`realtime.admin.*`): coarse refresh cues, never trusted
data, with optional ids as hints for future targeted patching that are safe to
ignore today.

## Availability

### Clock windows and the one merge rule

A `ClockWindow` is a stretch of one calendar day as two `ClockTime`s. Because
`ClockTime` is zero-padded 24-hour `HH:MM`, lexicographic order _is_
chronological order, and every comparison in this file is a plain string
compare — no parsing, no `Date`, no timezone.

Windows are half-open: `start` is covered, `end` is not. So 09:00–12:00 and
12:00–14:00 touch without overlapping, and a window whose `end` is equal to or
before its `start` covers nothing at all.

The canonical shape of a day's free time is sorted and merged so that no two
windows overlap **or touch**. 09:00–12:00 plus 11:00–14:00 is one 09:00–14:00 —
and so is 09:00–12:00 plus 12:00–14:00, because a seam between two abutting
windows is a line the user never drew.

`mergeClockWindows` is **one implementation on purpose.** The server runs it
before every write, and its answer is the truth; the graph runs the same
function to paint the same result before the round trip lands. Two copies would
drift, and the drift would show as the UI rendering a merge the server did not
perform — invisible until a refetch silently rearranged someone's day.

It is total. Windows that cover nothing are dropped rather than throwing, so a
caller cannot persist a backwards window by accident. Inputs are assumed to be
well-formed `ClockTime`: the request schema and the database are the only two
sources, and both are already constrained to it.

### Marks: drawn, not computed

`AvailabilityMark` is a hand-marked "I'm free here" window, and the manual
authorship is the entire point — there is no computed free/busy behind it. A
mark is shown to the friends and circle-mates the surface already connects you
to.

A person may mark several windows on one date. Every server write re-merges
that date through `mergeClockWindows`, so what comes back is _normally_
disjoint and non-touching per person. **Render what you are given rather than
assuming it.** There is no unique index behind that guarantee, and two writes
racing on one date are not serialized (see `saveWindow` in the marks
repository), so a read can catch one person's windows overlapping. It
self-corrects on the next write to that date; a UI that divided by "windows
can't overlap" would not.

### Opaque ids and the empty-string trap

`AvailabilityMark.id` is a server-assigned handle for one drawn window, and it
must never be parsed. Rows written before multi-window support derive it from
the old composite `[user, date]` record id and therefore _do_ encode both; rows
written since derive it from a random record id and encode neither. The id
identifies a window only in combination with its owner — the server scopes
every write by the caller's user id as well.

**Absent means "not a persisted mark".** The computed free-time layer
(`getAvailabilityFree`) reuses the mark shape for schedule-derived segments,
which nobody drew and nothing can update or delete. Every row from the marks
endpoint carries an id; `SavedAvailabilityMark` is the type to reach for
wherever a row must be editable or deletable, so a computed segment cannot be
handed to a delete by mistake.

Absent is also the _only_ way to say that, which is why every id-bearing shape
here is `.min(1)` and none of them accepts `""`. A UI asks "is this
addressable?" with whichever of `m.id !== undefined`, `m.id != null` and
`if (m.id)` came to hand, and `""` answers those three differently. The same
rule on the write side keeps the two halves of the contract from disagreeing:
without it, `""` parses, and a server has to decide for itself whether the
empty string means "create" or "edit the window called `''`" — two readings of
one value, in code with no reason to hold both. And on the read side, a
required-but-possibly-empty id would be a guard with a hole in exactly the
shape it guards against: `""` would parse, render a bar, and then be refused by
`DeleteAvailabilityMarkRequest` — a mark the person can see and cannot delete,
which is the failure the type exists to prevent.

`SaveAvailabilityMarkRequest` treats an `id` naming no window as a **create**.
The id says which window is being edited; it is not a lock, and a stale one
must not throw away the user's drag.

### Who can see when I'm free

Availability visibility is grant-based. Free/busy is visible to someone only if
it has been granted — to everyone I'm connected to, to a specific circle's
members, or to a specific person — and each grant is either forever or expires.

**Grants are not the only door.** `CalendarFeed.publicToken` publishes the same
free/busy information at an unauthenticated url, deliberately outside this
model: every scope value names a relationship with another Pendi account, which
means nothing for a link handed to someone who does not have Pendi. Do not try
to express that feed as a scope value — but do remember that anything answering
"who can see when I'm free" has to consult both.

Note also that free/busy really is free/busy. `MutualFreeWindow` (declared in
`social.ts`, beside the friend edge it belongs to) carries a date and two clock
times and nothing else — never a block title.

## Stories

A story is a photo or short video visible for 24 hours to an audience the
creator picks **per post**: all friends, specific circles, and/or specific
friends. Media is private S3, like everything else — presigned upload, presigned
GET.

The per-story ACL is what makes stories different from a feed. Viewing is
authorized by resolving that audience against the viewer at read time, not by a
flag on the story and not by the author's current friend list. `StoryAudience`
requires at least one selector to be set, and the server validates `circleIds`
and `userIds` against the creator's real circles and friends — a client cannot
widen its own audience by naming a circle it isn't in.

`mediaUrl` on a slide is a presigned GET the server mints **after** that ACL
check passes, which is why the slide type is only ever produced server-side.
