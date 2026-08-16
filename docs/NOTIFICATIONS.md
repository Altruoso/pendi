# Notifications — categories, defaults, and quiet hours

Why the notification types look the way they do: what counts as a category, what
each one defaults to for someone who never opens the settings screen, how quiet
hours are judged, and what a push payload is allowed to promise. The shapes are
in [`packages/ts/types/src/notifications.ts`](../packages/ts/types/src/notifications.ts),
where each carries the one- or two-line contract that points here.

For transports, credentials and the dev/prod setup of FCM, APNs and Web Push, see
[NOTIFICATIONS_SETUP.md](NOTIFICATIONS_SETUP.md). This document is about what we
send and who gets to stop it.

Everything below governs **every** channel a notice can arrive on, not only the
device transports. A notice can also be delivered to a chat account somebody has
linked — see [BOT.md § Nudges](BOT.md#nudges) — and a muted category is muted
there too: the category, the person's switch for it and the inbox row are all
settled here first, once, and a chat message is sent only for what survives them.

That channel adds two gates of its own, and only ever subtracts. `chatNudges` is
a **channel** switch rather than a category — the one key in
`NotificationPrefs` that is not one — and it is opt-IN, because linking an
account so you can ask a bot things is not consent to be spoken to first.
`CHAT_NUDGE_EXCLUDED` then withholds `billing` whatever that switch says, since
it is the only category with no key here at all and a channel whose sole opt-out
is unlinking is no place for a notice nobody can silence. Quiet hours are
re-judged there as well, against the timezone stored on the link, because the
window below is evaluated against a **device's** zone and somebody who linked a
chat account and never installed the app has none.

---

## A category is a thing a person can silence on its own

`NotificationCategory` is the list of things that can be silenced separately, and
very nearly the list of switches a person is offered. One entry is not: `billing`
has no key of its own (below). `rhythms` was the other for a while — a key with
no row, because nothing published a rhythm nudge and a switch that silences
something nobody sends is a promise the product does not keep — and the rule that
held it back is the one that released it: the change that started sending them
added the row in the same breath. Two entries that look like one thing are split
whenever silencing one would cost the user the other.

- **`messages` and `circleMessages` are separate keys.** A busy circle is the
  noisiest thing the app can send, and turning it down must never take a user's
  direct messages with it.
- **`projects` is its own key.** Shared-project notices — an invite, a handoff
  answered, a step someone else finished — used to be laundered through
  `messages`, which meant switching off DMs silently killed project handoffs.
- **`planTogether`** covers plans made with other people: a meetup proposed or
  answered, a circle hangout, an RSVP landing with the organizer.
- **`comparisons`** is somebody inviting you to watch a metric side by side, or
  answering your invitation. It has the same shape as a friend request and is
  deliberately kept out of `friendRequests`, so silencing one never silences the
  other. It covers **both** kinds — a tracker comparison and a title watched
  together — because it is the same act by the same person, and nobody should
  have to silence one to quiet the other. They differ in where a tap LANDS, not
  in whether it is wanted, which is why the split lives in the push `kind` and
  not here.
- **`reminders`** is the user's own reminder, delivered at the instant they
  chose. Their words, their time — the least surprising notification the app can
  send.
- **`planBlocks`** is a nudge that a block on today's plan is about to start.
- **`dayBrief`** is one morning note when the day is shaped.
- **`mediaReleases`** is a new-release roll-up for media the user explicitly
  tracks.
- **`rhythms`** is Pendi noticing a practice has gone quiet and saying so. Its
  own key rather than a corner of an existing one, because every neighbour
  would cost the user something else: `reminders` is default-ON and quiet-hours
  exempt on the stated grounds that the user picked the instant — the one thing
  that is not true here; `planBlocks` is exempt only because every row in its
  queue is individually flagged, and a rhythm has no such flag; `dayBrief` and
  `mediaReleases` are the right shape but the wrong subject, and folding them
  together would rebuild the `messages` / `circleMessages` split that cost this
  file a migration function.

  **It is not the same switch as the in-app `rhythmNudge` pref**, which lives in
  the client store, defaults ON, and gates a quiet "pick it back up" row on a
  surface the user is already looking at. This category governs Pendi reaching
  OUT. Two different asks, two different defaults; neither reads the other.

  The settings page therefore carries **two rhythm switches that mean different
  things** — "When a rhythm goes quiet" among the categories, and
  "Pick-it-back-up nudges" down in the app-preferences block — and each one names
  the other, because two similarly-titled controls with no word between them is
  how somebody switches off the wrong one. The in-app row's pointer renders only
  in the server-backed branch, since that is the only branch the category rows
  exist in.

  **What publishes it** is `RhythmNotificationsService`
  (`apps/pendi/api/src/rhythms/`), and it is the one scheduled sender with **no
  durable queue** — deliberately, not for want of a table. Each person has one
  weekly moment (a weekday derived from their id, in the hour after their usual
  wake), and a lapse is speakable for exactly the seven days between two of
  those, so one moment can fall inside one lapse and no marker is needed to
  prevent a repeat. The other two senders queue because news and appointments
  must survive a missed sweep; this one must not, because "something went quiet"
  ages badly and last week's version delivered a week late is worse than silence.
  A rhythm is only spoken about once it is past its own cadence by a
  proportional grace, so somebody keeping their own pace is never written to at
  all — which is what keeps the whole feature on the right side of the
  guilt-trip line `PRODUCT.md` draws.

**`billing` is a category with no switch.** It is intentionally _not_ a key in
`NotificationPrefs`: a subscription pre-charge notice is legally required, so it
is never user-suppressible. The sender treats a missing pref key as "always on",
which is what makes the absence work rather than merely being an oversight.

## Defaults are a decision about people who never opened the screen

A key missing from the stored blob falls back to the schema default, so every
default is an answer on behalf of someone who never visited settings. The rule:

**ON where another person is acting toward the user, or the user set the cue
themselves. OFF for anything the product initiates.**

| Category                                                                                               | Default | Why                                                                         |
| ------------------------------------------------------------------------------------------------------ | ------- | --------------------------------------------------------------------------- |
| `messages`, `circleMessages`, `friendRequests`, `circleInvites`, `stories`, `projects`, `planTogether` | ON      | Another person is reaching out                                              |
| `comparisons`                                                                                          | ON      | An invitation nobody hears is an invitation that did not happen             |
| `reminders`                                                                                            | ON      | The user authored it and picked its instant — that **is** consent           |
| `planBlocks`                                                                                           | OFF     | Opt-in as a category, and opt-in **again** per block, so nothing nags       |
| `dayBrief`                                                                                             | OFF     | A daily self-invited summary is welcome; a daily uninvited one is a summons |
| `mediaReleases`                                                                                        | OFF     | A content broadcast, not a person — invited in context from the Playlist    |
| `rhythms`                                                                                              | OFF     | Pendi picks this moment entirely on its own — nothing here was asked for    |
| `chatNudges` (a channel, not a category)                                                               | OFF     | Linking an account to ask a bot things is not consent to be spoken to first |

The opt-in defaults also protect people who are already here: a schema default of
`false` means no existing user is ever retroactively enrolled into a broadcast by
a deploy.

**`chatNudges` is the sharpest instance of that rule, which is why it sits in the
table despite not being a category at all.** It is the one key in
`NotificationPrefs` that names no category, and it gates a whole delivery channel
rather than one kind of notice — the way quiet hours cuts across every category,
except that this one is a single boolean. It is a row in this table and a section
of its own on screen: the settings page puts it up beside "This device", the other
place a notice can land, rather than down among the categories it qualifies.
Filing a channel as one more switch in that list would read as one more kind of
notice, which is exactly what it is not.

Every chat account linked before it existed was linked so the _person_ could ask
a bot things. Defaulting it ON would have read that as permission to start the
conversation, retroactively, for everyone, and their only remedy would have been
disconnecting an account they wanted for something else. Both halves of the
consent now exist: it is asked at the moment of linking, by an unticked checkbox
on the approval page, and withdrawn from the Chat apps section of this screen —
the only surface that can take it back, since the approval box grants and never
revokes. See [BOT.md § Nudges](BOT.md#nudges) for why the grant and the
withdrawal are deliberately different controls.

`planBlocks` is the strictest of the opt-ins. The category switch is only the
first of three deliberate acts; the per-block `notifyAtStart` flag on an event
override is the second, and the lead time the user chooses is the third.

## Changing one category must not answer for the rest

`UpdateNotificationPrefsRequest` is derived from `NotificationPrefs.shape` rather
than written out, and it is emphatically **not** `NotificationPrefs.partial()`.
The difference is not academic.

`.partial()` marks a key optional; it does **not** stop the `.default()`
underneath from firing. So
`NotificationPrefs.partial().parse({ messages: false })` comes back with every
key populated at its default. `NotificationsService.setPrefs` layers what it is
handed over what is stored, so a caller who names one category would reset every
other one: every opt-in forced off — `chatNudges` among them, so a request that
never mentioned it would silently revoke a permission somebody granted — and
anything the user had silenced resurrected to `true`.

That last part is unrepairable after the fact. `resolveNotificationPrefs` cannot
undo it, because a written `true` is an explicit answer rather than an absence —
there is nothing left in the blob to distinguish "the user chose this" from "a
patch wrote it for them".

The patch shape therefore peels the `.default()` off each field with `unwrap()`
and marks the result optional, so an absent key stays genuinely absent.
Deriving it from `NotificationPrefs.shape` means a new category is a value and
not a second edit: add it to the prefs object and it is patchable the same day.
The value type is read off each field rather than restated, so the day a
non-boolean pref with a default arrives, the static type follows the runtime —
which was always general, since `unwrap()` peels whatever default is there. A
hard-coded `ZodBoolean` would have been the half that lied.
[`clearable-fields.test.ts`](../packages/ts/types/src/clearable-fields.test.ts)
pins the two key sets equal, so the derivation cannot silently stop covering a
category.

## Reading prefs written before the circleMessages split

`circleMessages` was split out of `messages` after launch, which leaves one
key that must never be read naively. A blob written before the split carries a
single answer for both, so `messages: false` with no `circleMessages` means the
user silenced **both** — resurrecting circle messages at the schema default would
override a decision they actually made.

`resolveNotificationPrefs` is the only correct way to read stored prefs; parsing
`NotificationPrefs` directly re-introduces the bug.

## Quiet hours

**Quiet hours is a separate record and endpoint from `NotificationPrefs`, on
purpose.** Prefs are a map of category → boolean; quiet hours is a time window
that cuts across every category. Folding it in would mean a key that is not a
category, which is the kind of shape drift that costs every future reader a
second look.

The window semantics:

- **`from` may be later than `to`.** The window wraps past midnight, which is the
  normal case — 22:00 → 07:00. Quiet is then everything at or after `from`, plus
  everything before `to` on the far side of the night.
- **Equal ends are an empty window, not an all-day one.** Silencing everything
  forever is what the device's own switch is for.
- **`from` is inclusive, `to` is exclusive.**
- **A disabled, empty or unparseable window is never quiet.**
  `isWithinQuietHours` fails **open**: silently swallowing someone's
  notifications is a far worse failure than one arriving during their evening.

`isWithinQuietHours` takes minutes since the _user's_ local midnight, already
localized. Callers own timezone resolution, which keeps the predicate pure and
testable.

**The zone is the last device's, and the settings screen says so.**
`NotificationQuietHoursState` adds a read-only `zone`: the most recently seen
device's IANA zone, not anything the user picked in this screen. Someone whose
phone is in Kolkata but who last opened Pendi on a London laptop is held
mid-afternoon and rung at half three, and the only defensible version of that is
one the settings screen names out loud. It is `null` when no device has reported
a zone yet — which is also when quiet hours cannot apply at all.

Devices report their zone at registration
(`RegisterDeviceRequest.timezone`, from `Intl…resolvedOptions().timeZone`),
because it is the one reliable way to know a user's wall clock: the profile
location's `timezone` is only populated on the Open-Meteo geocoding path, so on a
Google-Places deployment it is absent for nearly everyone. Time-of-day sensitive
sends, such as release roll-ups, resolve the user's clock from there too.

## What quiet hours may never hold

`QUIET_HOURS_EXEMPT` is three categories, each for its own reason.

- **`billing`** — a pre-charge notice is legally required.
- **`reminders`** — the user wrote it and picked its instant. Holding back a 3am
  alarm somebody deliberately set is the app overruling them about their own
  night.
- **`planBlocks`** — the same reason, only more so. A block nudge takes three
  deliberate acts (the category on, the per-block switch, an explicitly chosen
  lead time), which is strictly more consent than a reminder. Someone who flags an
  05:00 departure asked for that nudge three times, so the sender drops its own
  sleep-window filter rather than second-guessing them.

The `planBlocks` exemption is safe **specifically because every row in that queue
is individually flagged by construction**: there is no "notify me for all blocks"
path that could turn the exemption into a nightly firehose. If such a path is
ever added, this exemption has to be revisited in the same change.

Everything else is Pendi or another person choosing the moment, which is exactly
what a quiet window exists to defer.

## The push payload is an open set

`PushNotificationData` is the deep-link payload carried with a push. Every value
is a string because FCM, APNs and Web Push only allow string data.

**Its `kind` list is not alphabetical.** It runs in the same relative order as
`NotificationCategory`, so the two can be read side by side when checking that a
notice deep-links to the thing whose opt-out it obeys. They are not one-to-one in
either direction — `circleMessages` shares the `message` kind, `friendAccepted`
shares the `friendRequests` category — but nothing crosses over another entry,
and `billing` is last in both. Adding a value to either list means placing it in
the matching position of the other.

**Receivers must treat `kind` as an open set.** It is a closed `z.enum`, so a
kind added after a client shipped fails `PushNotificationData.parse` on that
client. The clients therefore route off a plain string bag with a default branch
instead of parsing. Adding a value here is safe precisely because of that;
making a receiver parse this schema would end it.

**Tap routing is implemented twice, and only one of them typechecks.**
`deepLinkForPush` in
[`packages/ts/app-core/src/lib/notifications.svelte.ts`](../packages/ts/app-core/src/lib/notifications.svelte.ts)
has a hand-mirrored twin, `deepLinkPath` in
[`apps/pendi/web/static/service-worker.js`](../apps/pendi/web/static/service-worker.js),
which is plain JavaScript — no typecheck will ever tell you the two disagree.
There is a **third** hand-written mirror, `nudgePath` in the Discord bot
(`apps/discord/bot/src/nudge/nudge-links.ts`), which cannot import either and is
kept honest by claiming a route only where the chat wire carries what that route
needs. A kind's tap target is therefore a written contract, not an inferred one:

- **`comparison`** — open `/social/compare/<entityId>`, falling back to `/social`
  when no `entityId` travelled. (A `comparison` push also goes to whoever is
  currently the comparison's steward on a join, who is not necessarily whoever
  sent the invitation — stewardship passes.)
- **`mediaComparison`** — open `/social/watch/<entityId>`, same fallback. A
  separate kind and not a nicety: `comparison`'s id resolves against
  `tracker_comparison`, so a media comparison's id sent under it would address
  the wrong table. `media-comparisons.service.ts` publishes it on both of its
  notices — the invitation and the join — each carrying the comparison's id, so
  a tap lands on the invitation itself rather than on the people-only `/social`
  tab, which never surfaced watching-together at all. **The kind and the id move
  together or not at all:** the kind without an id takes the fallback, and the id
  under `comparison` addresses the wrong rows, which is why the id was withheld
  until this kind existed. The optional-id guard outlives the switch: those
  id-less payloads are in inbox rows and on devices now, and a client older than
  a kind falls through its `default` branch by design.
- **`rhythmNudge`** — open `/life?tab=you`, where rhythms are listed and edited.
  It interpolates no id on any client, because no per-rhythm route exists. A
  publisher should still send the rhythm's id in `entityId`, exactly as
  `reminder` does, so the tap can land properly the day one does.

**A kind whose route interpolates an id must treat that id as optional**, in all
three routers. Not defensive tidiness: the set of publishers grows without a
router being told, and the failure mode of assuming presence is a live button
reading `/social/watch/undefined`, which is worse than no button at all.

**`entityId` is the thing a notice is about** — a meetup, a hangout, a plan
block, a reminder, a rhythm, a comparison of either sort — so a tap can land on
it rather than on the tab it lives in. `kind` says which of those it is and where it opens; a router that
cannot place it, or gets none, falls back to that kind's list surface.

Not every kind's routers read it yet, and "can land" is deliberate wording: a
`reminder` ships its id, but both routers send `reminder` to `/todos`
unconditionally and never look. That is a tap worth landing one day — the
reminder's own text is the whole message, so the list is a fair place to arrive
meanwhile — and it is **not** dead weight to strip on an audit of the string bag,
which would foreclose the fix.
