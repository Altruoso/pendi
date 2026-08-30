# Pendi — Chat-platform bots (linking, sessions, and what a bot may do)

> **Status: being built.** This describes the platform-bot subsystem under
> construction on `feat/discord-bot`; the paths, routes, commands and tools
> below land with it. The shared vocabulary it rests on (the link and live-timer
> types, the repositories, the client methods) is already in place.

A bot lets somebody act on their own Pendi day from wherever they already are:
log a glass of water in a Discord DM, start a focus timer while the laptop is
shut, ask what's left today without opening the app. That is the whole ambition.
It is not a second product, and it is not a second source of truth — the bot
holds no data, runs no engine, and reaches the same HTTP API every other client
does.

Which makes the interesting question the only one worth documenting at length:
**how does a bot get permission to act as a person, and how little can it be
trusted with?**

The shared vocabulary lives in `packages/ts/types/src/integrations.ts` (the link,
the DTOs, the `ChatPlatformKind` enum) and `focus.ts` (the live timer). The
storage lives in `packages/ts/data/src/repositories/integration-link.repository.ts`.
This document carries the reasoning; the types carry the contract.

A bot is a **connected-mode surface only** (see
[ARCHITECTURE.md](ARCHITECTURE.md)): it exists so that something outside your
device can act for you, which a standalone profile has nothing to be.

## Naming: the platform is an axis, never a brand

Everything below keys off `ChatPlatformKind` — today `["discord"]`. Adding
Slack, Telegram or Matrix is a new VALUE plus one adapter, never a schema
change, and no row, index, route or event ever spells a vendor's name. This is
the provider-agnostic rule in `AI.md`, and the one place a brand is legitimate
is the adapter that speaks that platform's dialect.

## Linking an account

The problem: a bot knows a platform id. It must not be able to turn that into
access to somebody's Pendi account by asserting it — anyone can type a snowflake.
So the bot never makes the claim; the **person** does, in their own browser,
signed in as themselves.

```
1. person       →  /link                     (in the chat platform)
2. bot          →  POST /api/integrations/service/link   { platform, platformUserId, label? }
                ←  { approveUrl, expiresAt }
3. bot          →  hands the person approveUrl, where only they can read it
4. person       →  opens it, signed in
5. browser      →  GET  /api/integrations/request?code=…    → { platform, label? }
                   …so the page can say WHICH account is asking
6. browser      →  POST /api/integrations/approve           { code, timezone? }
                ←  the IntegrationLink row
7. anything     →  the identity now resolves to that user
```

**Handing it over.** Step 3 is a link that signs somebody into their own
account, so it goes where only that person can read it and never into a message
a shared room keeps. Each platform spells "only that person" differently — a
reply nobody else is shown, or the bot's own DM — and which one is the adapter's
call, not the handshake's; the Discord adapter's rule is under "Discord portal
setup" at the end. All this document requires is that step 3 has an audience of
one.

**The code.** 10-minute TTL, single use, and stored only as a **SHA-256 hash**.
A database dump therefore contains nothing that can be pasted into an approval
page. Consumption is one statement — `DELETE … RETURN BEFORE` — so the read and
the invalidation cannot be separated: two browsers replaying the same link, the
second one gets nothing at all. **An expired code is still consumed by the
attempt**; that is what single-use means, and the alternative leaves a burnt code
sitting in the table looking valid.

**The identity is unique.** `(platform, platformUserId)` is a UNIQUE index: one
platform account speaks for exactly one Pendi account. Approving the same
platform account onto a second Pendi account therefore **moves** the link rather
than adding a row a lookup would have to choose between — and the displaced user
is reported to the caller, because somebody has just silently lost a door into
their own data and is owed a notification.

**The timezone.** The approval page is the one moment a real browser is present,
so it is the only chance to learn which day "today" is for this person. Absent,
callers fall back to `profile.location.timezone`, then UTC. A bot command that
buckets by the wrong day is a wrong answer, not a cosmetic one.

**Revocation** is `DELETE /api/integrations/:id`, from Settings, and it is
immediate in both directions: the next mint finds no link and refuses, and every
session that link already minted is deleted on the way out. Stopping only the
next mint would have meant "revoked within fifteen minutes", which is not what
somebody pressing Disconnect is asking for. Sessions are matched by the platform
marker each one carries, so the person's own browser is never signed out and
another platform's link is untouched.

**Displacement revokes the same way.** When somebody approves a platform account
that was already linked elsewhere, the displaced owner's live sessions for that
platform go too — not just their link row. A bot caches by platform identity and
is never told a user id, so it has nothing to invalidate against; without this,
a token minted moments earlier would keep writing the NEW owner's commands into
the OLD owner's account until it expired.

## Service auth: the secret, and how little it buys

The service surface is exactly three routes, all under
`/api/integrations/service/*`, authed by a shared secret in
`INTEGRATION_SERVICE_SECRET` and sent as the `x-integration-secret` header:

| route                                | what it does                         |
| ------------------------------------ | ------------------------------------ |
| `POST /integrations/service/link`    | start a link; returns `approveUrl`   |
| `GET  /integrations/service/link`    | has this identity been approved yet? |
| `POST /integrations/service/session` | mint a short-lived session for it    |

**That is the whole list, and it is deliberately short: nothing on it can
enumerate identities, resolve a person, or read anybody's data.** The two reads
that sound like they belong here do not — peeking at a pending code and
resolving a tagged user are both USER-authed (see "The user-authed reads"
below). The secret must never be able to turn a platform handle into somebody's
name.

- **Unset ⇒ the routes 404.** Not 401, not 500: a deployment that has not
  configured a bot does not have these endpoints at all, and cannot be probed for
  whether it does. Self-hosters get the safe default by doing nothing.
- **The secret is never a session.** It buys the ability to ASK for a session on
  behalf of an identity that is **already linked**. It cannot link an account, it
  cannot enumerate users, and it cannot act on anyone who has not approved.
- **`PendiClient` has no methods for this trio**, deliberately. The client is
  user-session shaped and ships to browsers; giving it a secret-bearing method
  would put that secret one careless import away from a bundle. A bot raw-fetches
  these three. (It does have `lookupIntegrationUser`, which is user-authed —
  see below.)

**If the secret leaks**, the blast radius is: an attacker can mint sessions for
accounts that are already linked to platform identities they know. That is real,
and it is bounded by the link table — not by the user table. The response is to
rotate `INTEGRATION_SERVICE_SECRET` and restart both the API and the bot; links
survive rotation, because the secret authenticates the BOT, not the person.

**Firewall the service routes at the reverse proxy.** They are meant for one
caller on your own network, so `/api/integrations/service/*` should be refused
from the public internet outright:

```nginx
location ^~ /api/integrations/service/ {
    allow 10.0.0.0/8;      # wherever the bot actually runs
    deny  all;
    proxy_pass http://api;
}
```

That turns a leaked secret from "usable by anyone" into "usable by anyone who is
already inside", which is the difference between an incident and a catastrophe.

## Minting a session

```
POST /api/integrations/service/session   { platform, platformUserId }
  ← { token, expiresAt, userId, timezone? }
```

- **15-minute TTL.** The bot re-mints per burst of work rather than holding a
  session. A stolen token is a fifteen-minute problem.
- **Linked users only.** No link, no token — there is no path from a platform id
  to an account that has not approved it.
- **`lastUsedAt` is stamped on every mint**, so Settings can say "last acted for
  you 4 minutes ago". An audit line is the minimum a person is owed for a thing
  that acts in their name while they are elsewhere.
- **A cached token can die before its fifteen minutes are up.** Disconnecting the
  link, or somebody else approving the same platform account, deletes the
  sessions that link minted (see "Revocation" above). A bot holding one should
  treat a sudden `401` as "re-mint, and if that 404s the person unlinked me" —
  never as a reason to retry the same token.

## The user-authed reads

Two reads sit outside the service trio, and both are authed as a PERSON rather
than as the bot. They are the places where the answer is about a human being, so
the caller has to be one.

### Peeking at a pending code

`GET /api/integrations/request?code=<code>` is what the approval page calls
before it draws the button — a person cannot consent to something they cannot
see, so the page names the platform and the label the bot supplied:

```
GET /api/integrations/request?code=…   → { platform, label? }
```

That is the entire payload. **No account data, nothing about whose code it is,
nothing about the Pendi side of the link** — at this moment the code has been
through nothing but a URL, and URLs get forwarded, logged and read over
shoulders.

**The route is still user-authed, behind the same guard as everything else.**
The code is the capability token for the READ, but approving needs a signed-in
session regardless, so requiring one here costs nothing and buys something real:
a leaked or forwarded approval URL, opened by a stranger, shows them nothing at
all. An expired or already-consumed code is a plain 404, and the page's answer
is to ask the bot for a fresh link — never to explain what the code used to be,
which would turn the endpoint into an oracle for guessing them.

### Resolving somebody a person tagged

`GET /api/integrations/lookup?platform=…&platformUserId=…` answers "the person I
just tagged — is that someone I can plan with?". Two gates, and both are
load-bearing:

- **It is called with the INVOKER's own minted session.** The person asking is a
  linked Pendi user acting as themselves, exactly as they would be in the app.
- **It answers only when the target is linked AND has an accepted friendship
  with the caller.** Otherwise it is a miss, and says nothing about whether the
  account exists.

The reason is what the route actually does: it maps a platform id to a person's
real name. Behind the service secret, with no friendship gate, that is a
people-search primitive built out of somebody's Discord handle — paste ids,
collect names. Behind a user session and an existing friendship, it is the app
telling you the name of someone you already know.

This is why the service surface above is three routes and not five: a bot may
ask for a session for an identity **that has already approved it**, and may not
ask who anybody is — nor read the code it just handed out.

## The live focus timer

The timer used to be a countdown inside a web component, which meant it existed
only in the tab that drew it: a bot could not see it, a phone could not resume
it, and a sleeping laptop drifted. It is now a **server-held row**
(`focus_state`, one per person, keyed by the user id), and every surface renders
the same session.

**Derive, don't tick.** The row records explicit ACTIONS only — start, pause,
resume, retarget — and everything between them is computed by
`deriveFocusNow(session, nowMs)` (`@pendi/types`), a pure function whose only
clock is the argument. Nothing advances a phase on a schedule; a session left
alone through three cycles is simply read forward when someone next asks. That is
what lets four surfaces agree without a heartbeat, and why a dropped connection
costs nothing.

**No live timer is an empty 200, never a 404.** `GET /focus/live` answers `200`
with an EMPTY BODY when nothing is running; the client's `json()` helper maps an
empty body to `null`, which is what `getLiveFocus()` returns. A 404 there is an
error, not "no timer" — it would make "nothing is running" indistinguishable
from a bad path or a revoked session, and every caller would have to guess.

**A stale timer is surfaced, never swept.** `deriveFocusNow` reports `stale` once
nothing has touched a row for twelve hours — almost always a run somebody walked
away from. `GET /focus/live` returns that row unchanged anyway: the read deletes
nothing, and no sweep runs behind it either. Surfaces offer to tidy up ("still at
it?"), and the row is cleared only by an explicit stop — `finish` or `abandon` —
or by a `start` carrying `replace`. Deleting it on read would answer that
question on the person's behalf and discard a session they may have meant to
finish, and it would make a GET destructive besides. Pendi does not repair what
it does not own.

**Compare-and-set on `version`.** Every mutation carries the version the caller
rendered. A device that has had the timer on screen for ten minutes must not be
able to pause a phase that already turned over, so the loser of a race is TOLD
rather than applied:

| code                     | status | means                                         |
| ------------------------ | ------ | --------------------------------------------- |
| `FOCUS_ALREADY_ACTIVE`   | 409    | a timer is running; ask, then send `replace`  |
| `FOCUS_VERSION_CONFLICT` | 409    | somebody moved first — re-render, don't retry |

**Both 409 bodies carry the fresh state**, under a `state` key beside the `code`,
so the correct response is to draw what the server actually has. Retrying a
conflict with the same stale version is the one thing that is always wrong.
`PendiApiError` exposes `status`, `code` and `detail` for exactly this branch —
but `state` is NOT one of its fields, so only a caller holding the raw response
can read it: a bot that raw-fetches, or anything reading the body itself. Through
`PendiClient` (web and native) the body is consumed on the way to the error and
only `code`/`detail` survive, so those callers branch on the code and re-render
from `getLiveFocus()` instead. Same contract either way — draw what the server
has — just a different way of getting hold of it.

Stopping is one transaction — version check, record, delete — so a double stop
(two taps, or a retried request) cannot record two sessions. A `finish` with no
completed interval records nothing at all: a stopwatch stopped at four minutes is
not a pomodoro, and inventing one inflates every focus stat that reads those
rows.

**Every mutation publishes `focus.changed`, and it leaves the process.** Most of
Pendi's live cues go straight into the local SSE hub, because the only thing
listening is a browser talking to this API. This one has a reader in another
container — the adapter redraws its card off a queue bound to `realtime.user.#` —
so it goes onto the RabbitMQ exchange instead and comes back to this process's
own sockets through the realtime consumer. That is why the web and a chat card
follow the same press: not two mechanisms that agree, one cue with two ears. With
no `RABBITMQ_URL` on the API it stays local, which costs a bus-less deployment
nothing, because a bus-less deployment has no second process to tell. The cue
carries no state — every reader re-reads `GET /focus/live`, so a missed one costs
a card that is one press behind and never a wrong one.

## Nudges

Everything above is the bot answering. A nudge is the bot **speaking first**:
your Deep Work block starts in ten minutes, the episode you were waiting on
aired, you left that book at chapter four. It is the only thing in this document
that reaches for a person instead of waiting to be reached, which makes it the
one worth being most careful about.

**A nudge is a delivery channel, not a second notification system.** Pendi
already owns the whole apparatus: a list of categories, every one of them but
`billing` silenceable on its own, plus quiet hours, collapse keys, and an inbox
that keeps the record whether or not anything ever buzzed. A nudge borrows all
of it. The
decision _should this person hear this at all_ is made once, in
`NotificationsService.notifyUsers`, and by the time a chat identity is involved
that decision is already behind us: a muted category is muted in Discord too, and
the inbox row is written either way. The alternative, a nudge path with its own
opinions about when to speak, hands every person two sets of switches, one of
which they never find.

**Speaking first needs its own yes, so `chatNudges` is opt-in.** Every account
linked before nudges existed was linked so the _person_ could ask the bot things.
Reading that as permission to start DMing them would be inventing a consent
nobody gave, and it would leave them nothing but disconnecting the account they
wanted for something else — a settings screen they had no reason to visit is no
remedy for a permission they never knowingly granted. So the switch defaults to
off, and it is a channel switch rather than a category (it qualifies all of them,
the way quiet hours does).

**Both ends of that yes exist, and they are deliberately not the same control.**
It is ASKED on the approval page, which is where it belongs: the one moment a
person is looking at the connection they are making is the moment to ask whether
it may talk back. The question is a checkbox that starts unticked, sits in its
own block above the buttons, and carries its own verb — approving a link and
agreeing to be messaged are two consents, so they get two controls rather than
one button with fine print under it.

It is WITHDRAWN in Settings › Notifications › Chat apps, and that is the only
surface that can take it back. `IntegrationsService.approve` acts only
`if (req.chatNudges)`, so the box grants and never revokes, and the browser omits
the field entirely rather than sending a `false` that would mean nothing on the
wire. The asymmetry is the point: `chatNudges` is one account-wide switch while
an approval card is about one link, so an untouched box while connecting a second
account must not silence the first. Copy on both pages is written to that rule —
the card names Settings as the place it comes off rather than letting the box
look like an off switch.

**And one category is withheld whatever the switch says.** `billing` is the
single category with no preference key at all — a pre-charge notice is legally
required, so it is deliberately unsuppressible — and it is quiet-hours exempt
besides. On a device that is a defensible bargain. On a channel whose only
opt-out is unlinking, it composes into a subscription-charge DM in somebody's
chat client at three in the morning that they cannot turn off. `CHAT_NUDGE_EXCLUDED`
holds it back, and nothing is lost: the notice still reaches email, the inbox and
every registered device, which is the whole of what "required" ever demanded. A
category with no switch does not belong on a channel with no opt-out.

So the shape on the wire is the shape a device push already had, minus what a
third party has no business holding: a `title`, a `body`, and a narrowed `data`
bag — `kind`, `entityId`, `date`, and an opaque `collapseTag`
(`ChatNudgeEnvelope` in `@pendi/events`). One notice, four audiences — Android,
iOS, a browser, and wherever the person is talking.

**Pendi says what a nudge is about; the adapter decides what it looks like.**
`kind: "planBlock"` with an `entityId` is a fact. Whether that becomes two
buttons, an embed with a countdown, or a single sentence is a question about what
a platform can draw and how its people expect to be spoken to, and the answer
changes per platform and per release. Nothing on this wire may name a component,
a label or a button id: the moment one is minted on the publishing side, every
platform that ever binds inherits one platform's idea of a message, decided the
week it was written. Pendi says what happened. The adapter says it.

**It rides the durable exchange, and the reason is arithmetic.** The realtime
exchange gives every replica its own transient queue, so every replica receives
every cue — exactly right for a focus card, where three replicas each redraw
their own copy, and exactly wrong for a DM, where three replicas send three.
`pendi.commands` feeds one durable queue per platform
(`chatNudgeQueue(platform)`), shared, so exactly one consumer takes each message.
Durability buys the second thing too: a nudge published while the adapter is
restarting waits in the queue rather than evaporating, which a transient,
auto-deleting queue cannot promise and does not try to.

Durable means **at-least-once**, never exactly-once. A redelivery after an ack
that did not land is a second DM, not a lost one; where a notice carries a
collapse key — the sender's own way of saying "this is the same notification",
which the inbox already dedupes on — its `collapseTag` is what to hold a short
suppression window against. And a consumer on this tier **must ack**, on every
path including the ones where it looked at the message and decided to do nothing.
An unacked message raises nothing anywhere: the queue simply stops delivering once
the prefetch window fills, and the symptom is a bot that handled ten nudges and
then went quiet (`NUDGE_PREFETCH` in the bot's `main.ts`).

**A nudge lives ten minutes.** The queue carries a `messageTtl`, because the
tightest thing a nudge ever says is "your block starts in ten minutes" — and
delivered late that is not a stale message but a wrong one, arriving after the
moment it was warning about. Ten minutes is the largest window that cannot
outlive the shortest notice it carries, and it comfortably covers what actually
goes wrong: a rolling restart, a deploy, a crash-loop backoff. It is the
retention answer too. This queue holds somebody's notification copy — a friend's
name, a show they watch — and an adapter switched off for a week would otherwise
leave that accumulating on disk as a readable log of their week. **The broker is
trusted infrastructure and should be firewalled like the service routes above**:
it is inside the deployment, it is not a public endpoint, and anything that can
read it can read what Pendi is about to say to people.

**No Pendi user id crosses the wire, and the payload is narrowed to keep that
true.** A nudge is addressed by platform identity, like everything else a bot is
told, because a durable queue full of `{ userId, title, body }` would hand the
adapter — and anyone who can read the broker — exactly the identity-to-person
mapping the lookup route above refuses to serve.

Saying so was not enough, which is worth recording. The device push payload
carries `actorId`, which _is_ a Pendi user id, along with the conversation,
circle, story and project ids that join two nudges into that same mapping: two
linked people in one two-party conversation each get a notice naming it, and a
reader holding both learns which chat identity belongs to which Pendi account
without a single id being spelled out. So the chat payload is a strictly narrower
bag, built only through `toChatNudgeData`, and the collapse key travels as a
digest — because `messages.service.ts` sets that key to the raw conversation id
and both comparison features interpolate an `actorId` into their "joined" keys,
so forwarding it verbatim beside a narrowed `data` would have been theatre. Equal tags still mean "the same
notification", which is the only thing a consumer ever asks of one. Resolving a
person to their linked identities stays Pendi's half of the job, and it happens
before the publish.

**That has a price an adapter has to design around: not every nudge can be
linked.** A notice can be deep-linked when its routing datum is `entityId`, which
survives the narrowing — `planBlock`, `reminder`, `comparison` _from the tracker
side only_, `mediaComparison` for the watching-together half, and `planTogether`
for both the circle hangout and the one-to-one meetup. For the
rest, the only thing that pointed anywhere was one of the dropped ids:
`message` (a DM or a circle's, which routed on `conversationId`),
`friendRequest` and `friendAccepted` (on `actorId`), `story` (on `storyId`),
`project` (on `projectId`), and `circleInvite` (on `circleId`). `dayBrief` and
`mediaRelease` never carried a target at all, `rhythmNudge` is addressed by its
kind rather than an id (Life › You lists every rhythm, and no page shows one),
and `billing` never reaches this channel. Those render as a message that says the thing and invites the person to
open Pendi — which is honest, since a nudge is a tap on the shoulder rather than
a second app.

If a kind genuinely needs to land somewhere, the answer is a per-nudge token the
adapter hands back, never the entity id: a token is meaningless to anyone who
intercepts it, and re-adding the id would restore the join this narrowing exists
to break.

**Quiet hours are judged twice, against two different clocks.** The notifier
holds a notice by the zone the person's most recent DEVICE reported, which is the
only clock it has — and for a chat-only person there is no such clock at all.
Somebody who linked Discord and never installed the app has no device row, so no
zone, so no quiet window could ever hold them: exactly the population this
channel exists to reach, receiving everything at four in the morning forever. The
answer was already in the data. The approval page is the one moment a real
browser is present, and it captures a zone onto the link itself for precisely
this reason, so the chat channel re-runs the same quiet-hours check against the
link's own zone before it publishes. It fails open the way the device path does —
no zone anywhere means send, because silently swallowing somebody's notifications
is the worse failure — and a held nudge is simply not sent, with the inbox row
already waiting for the morning.

**A nudge is never counted as a delivery.** `DeliveryOutcome.delivered` means a
push transport accepted a notice for a device, and the queues that schedule plan
blocks and media releases read `delivered > 0` as "recorded, stop retrying". A
nudge is a publish onto an exchange: the API cannot see whether an adapter was
running, whether a queue was bound, or whether the platform accepted the DM —
RabbitMQ discards a message with no bound queue without mentioning it. Nudges are
counted separately, in `nudged`, and a caller deciding whether somebody was told
still reads `delivered`.

**With no broker there are no nudges, and nothing else changes.** No
`RABBITMQ_URL` on the API means the publish no-ops; no adapter consuming means
the message is dropped by the exchange. In both cases the inbox row is already
written and the device pushes already went, which is what makes the whole channel
safe to lose: a nudge is a notice arriving somewhere convenient, never the only
place it exists.

### What the Discord adapter does with one

The above is the contract; this is the reference consumer, and the parts of it
worth knowing before writing a second one.

**Delivering a DM needs no gateway intent, and the bot still asks for none.**
`users.fetch` → `createDM` → `send` are three REST calls
(`GET /users/{id}`, `POST /users/@me/channels`, `POST /channels/{id}/messages`).
Intents gate what a bot may RECEIVE — message content, members, presences — and a
nudge receives nothing, so `intents: []` remains exactly what it was. Reading a
typed REPLY to a nudge is what would need `DirectMessages` + `MessageContent`;
that is the line, and a button is how somebody answers instead.

**Discord may still refuse, and refusal is an outcome rather than an error.**
Its own guidance is that "DMs should generally be initiated by a user action",
and opening many too quickly can get an app blocked from opening more. Everybody
reachable here linked their account and ran a command, which is that user action
— but consent is not capability: a person can block the app afterwards, and one
who only ever used the bot inside a guild has no open DM channel with it. Discord
answers this one condition with **two** codes, `50007` (the person blocked the
app) and `50278` (their settings, or no mutual guild, forbid it), and both arrive
with the identical message "Cannot send messages to this user" — so the adapter
matches on discord-api-types' own `CannotSendMessagesToThisUserErrorCodes` rather
than either number. `10013` (unknown user) is given its own OUTCOME and its own
log line — nobody declined anything there, the LINK points at a snowflake that
does not exist — but it shares the same one-hour pause, and it is worth being
plain that the pause is the wrong shape for it. A refusal can heal on its own
(somebody reopens their DMs); a snowflake that does not exist will not start
existing, so this is an hourly retry of a permanent condition, forever, surfaced
nowhere but a log. The real fix is the stale link, and nothing in the product
currently points at it — the log line names Settings › Integrations, which is as
far as an adapter with no Pendi identity can reach.

A person who cannot be reached is warned about distinctly in the log and then
left alone for an hour, which keeps one setting from becoming a stream of refused
calls. Nothing is lost while they are: the inbox row was written before the
publish and every registered device already heard.

**Three copy debts, named together so they read as a list rather than a
principle.** The rule is that words belong to `@pendi/bot-core`; the adapter is
inside it on two of these and outside it on one, deliberately:

- **Deferred.** Nobody tells a person their nudges are bouncing. A line at their
  next interaction is the right behaviour and wants a string in `copy`; it is
  the one item here that is missing rather than compromised.
- **Authored in the adapter.** `START_FOCUS_LABEL` ("Start focus") lives in
  `nudge-render.ts`. `copy.focus` has pause, resume and stop but no start,
  because a timer had only ever been started by a typed command. It wants to be
  `copy.focus.startButton`.
- **Borrowed, and quietly load-bearing.** Every nudge's door is labelled with
  `copy.track.createButton`, which `copy.ts` documents as the TRACKER-CREATION
  door. Rewording it for trackers silently rewords every nudge in the product,
  and there is nothing on the `copy.ts` side to warn whoever does it. A
  `copy.nudge.*` section with a label per destination is what this should become.

**A verb exists where a core ACTION can be addressed with what survives the
narrowing — which is not the same as the kind having a target.** Today exactly
one action qualifies, and it qualifies because it needs no id at all:
`pomodoro.ctl` carries only an op. Every other action wants an id the wire either
drops or never carried, so `reminder` and the tracker `comparison` get no verb
despite arriving WITH an `entityId`, and `mediaRelease` gets none because there is
nothing for one to act on. (`mediaComparison` now arrives with an `entityId` too,
and gets no verb for exactly the reason the tracker `comparison` gets none: no
core action wraps it.) The door is separate and universal: every nudge gets a
link back into Pendi, deep where a route consumes what survived, and otherwise to
the surface that kind belongs on.

| kind              | door                                                          | verb                             |
| ----------------- | ------------------------------------------------------------- | -------------------------------- |
| `planBlock`       | the day, opened on the block (`?d=…&w=your-day&focus=<uid>`)  | **Start focus** (`pomodoro.ctl`) |
| `comparison`      | `/social/compare/<id>`, or `/social` with no id               | —                                |
| `mediaComparison` | `/social/watch/<id>`, or `/social` with no id                 | —                                |
| `reminder`        | `/todos`                                                      | —                                |
| `planTogether`    | `/social`                                                     | —                                |
| `project`         | `/projects`                                                   | —                                |
| `mediaRelease`    | `/life?tab=you`                                               | —                                |
| `rhythmNudge`     | `/life?tab=you` — no per-rhythm page exists, so no id is read | —                                |
| social kinds      | `/social`                                                     | —                                |
| `dayBrief`        | `/` (the day itself, not a list)                              | —                                |
| unknown kind      | `/` — an open set must still render                           | —                                |

**That table has two comparison rows because there are two tables behind them.**
`comparison`'s written tap contract points at `/social/compare/<entityId>`, the
TRACKER route, so a media comparison's id sent under it would be looked up
against the wrong rows. Watching-together invitations therefore ship under
`mediaComparison`, which names its own table, and carry the id — the pair being
the whole contract, since the kind without the id takes the `/social` fallback
and the id under the other kind gets a wrong answer. Before that kind existed the
id was withheld, which cost every one of those nudges its deep link.

**The optional-id guard does not retire with the gap it covered.** Payloads
saying `comparison` with no `entityId` are in inbox rows and on devices right
now, and a client that predates a kind falls through its `default` branch by
design — so the rule stands, and it is worth stating plainly rather than leaving
as a coincidence two files apart: **a kind whose route interpolates an id must
treat that id as optional, because the set of things publishing that kind grows
without this file being told.** `nudgePath` is written that way throughout;
`planBlock`, `comparison` and `mediaComparison` are the only kinds that
interpolate at all, and all three guard.

Three affordances that look obvious do not exist:

- **`reminder` "Done"** — `todo.done` takes a TO-DO id, and a reminder's
  `entityId` is a `reminder`-table id, a different id space with its own route
  (`PATCH /reminders/:id/dismiss`) and no action wrapping it. Passing one to
  `todo.done` would complete an unrelated to-do or fail.
- **`mediaRelease` "+1 ep"** — `playlist.ep` takes a `mediaId`, and a media
  release carries no `entityId` at all. There is nothing to address.
- **`planBlock` focus tethered to the block** — `POST /focus/live/start` accepts
  a `blockUid` and `entityId` IS that uid, but the `pomodoro.ctl` action carries
  only an op, so the button starts a timer without attaching it to the block.

`planTogether` is the one whose target survives the narrowing but cannot be used:
`entityId` is a hangout id OR a meetup id, and the only field that told them apart
was `circleId`, which is dropped by design.

**Dedupe is keyed by recipient AND tag, never the tag alone.** Several collapse
keys are built with no user id in them — the media-release notice keys on
`media-releases:<date>`, one string for the whole deployment — so their digests
are identical for every recipient, and a suppression set keyed on the tag alone
would deliver to whoever the queue handed over first and silently drop everyone
else. The window is the queue's own TTL, held in memory and bounded; a restart
forgets it, which costs at most one duplicate DM inside those ten minutes.

**The tag is claimed before the send and released if the send fails.** Claiming
first is what stops two concurrent deliveries of one notice — the broker hands
over several messages at once and each is dispatched into its own handler, so two
copies of a tag can be inside the delivery method together. But a claim held
after a transient failure is worse than the duplicate it prevents:
`messages.service.ts` sets a conversation's collapse key to the conversation id,
so two DMs in one chat share a tag, and a 429 on the first would otherwise drop
the second before it made a single call — nothing delivered, for a reason that
had already resolved. So a rate limit or a socket gives the tag back; a refusal
does not, because Discord gave a final answer. That last half is very nearly
inert and is kept for legibility rather than effect: the hour-long pause on an
unreachable person is checked first and outlasts the ten-minute dedupe window six
times over, so it stops the repeat long before the claim is consulted. The only
path where the claim does the work is that pause being lost to cap eviction, which
takes 500 other unreachable recipients inside ten minutes.

**The consumer sets an explicit `prefetchCount`.** Nest's default is unlimited,
which hands a whole backlog over at once after a restart and turns a deploy into
a burst of concurrent DMs. A small bound caps in-flight DMs, caps how many
messages one crash can redeliver, bounds how many collapse claims can interleave,
and makes the non-acking failure mode the observable one — the window fills and
delivery stops, rather than the unbounded version, where outstanding messages
pile up invisibly with no threshold to notice. The TTL does not bound that while
it is happening: `x-message-ttl` expires messages waiting in the ready state, and
a delivered-but-unacked message has left it, so it is held by the channel until
the channel closes. It is requeued then — and mostly discarded on the way back,
because a requeued message keeps its original expiry, so what the outage finally
costs is silent loss rather than a redelivery burst.

## Logging a tracker

`POST /api/tracker/:id/log { delta, date?, tz? }` moves ONE day by a signed
amount, server-side, in one transaction.

The older `PATCH /tracker/:id` replaces the whole series, which is right for an
edit made in a form and a **lost update** for a tap: two taps both read `3`, both
write `4`, and one is gone. With a phone widget, a browser tab and a bot all able
to log the same second, that race is ordinary rather than theoretical.

- `delta` is **signed** — negative is the undo of a mis-tap, not a second verb.
- The result **floors at 0**, so undoing more than you logged is harmless.
- A result of **0 removes the day key**, so the day reads as un-logged rather
  than as a deliberate zero.
- **Manual trackers only.** A derived tracker's days are computed from its signal
  spec on every read; an external one belongs to the caller that ingests it.
- `date` absent means today, bucketed by the caller's `tz` offset — a tap at
  11pm belongs to the day the person is living in.

**Mind the units: `tz` is not the timezone you were given.** A link stores an
**IANA string** (`"Asia/Kolkata"`), because that is what a browser reports and
the only thing that survives a DST change. `LogTrackerRequest.tz` is an **offset
in minutes**, matching `Date.prototype.getTimezoneOffset()` and the series
endpoints that already use it — and that offset is **positive WEST of UTC**
(`Asia/Kolkata` is `-330`, not `+330`). A bot holding an IANA string must
convert for the instant it is logging, and must not simply pass the zone name or
flip the sign:

```ts
// Both sides are parsed with the SAME host offset, so it cancels. Subtracting
// `now.getTime()` instead of the UTC wall clock silently adds the BOT HOST's
// own offset to every answer — correct only on a UTC server, wrong everywhere
// a developer runs it.
function offsetMinutesFor(zone: string, at: Date): number {
  const wall = new Date(at.toLocaleString("en-US", { timeZone: zone }));
  const utc = new Date(at.toLocaleString("en-US", { timeZone: "UTC" }));
  return -Math.round((wall.getTime() - utc.getTime()) / 60000);
}

const tz = offsetMinutesFor(link.timezone, new Date()); // Asia/Kolkata → -330
```

Verified across `Asia/Kolkata` (-330), `America/New_York` (+240),
`Europe/London` (-60), `UTC` (0) and `Australia/Sydney` (-600), from hosts in
two different zones.

Passing `date` explicitly avoids the whole question, and is the better choice
whenever the bot already knows which day it means.

## The command surface

In `BOT_COMMANDS` order, which is the order a help listing reads them: connect
first, then the everyday verbs, then the conversational one.

| command      | what it does                                                 |
| ------------ | ------------------------------------------------------------ |
| `/link`      | start (or show) the account link                             |
| `/todo`      | add, list and complete to-dos                                |
| `/track`     | log a tracker by name — the atomic tap above                 |
| `/compare`   | how you and your people are getting on, side by side         |
| `/playlist`  | queue and browse the media list                              |
| `/releases`  | what has aired from your playlist, and what is coming        |
| `/progress`  | log progress against a pursuit, a project step or a playlist |
| `/project`   | step through your projects and log what you did              |
| `/day`       | today's plan, as it stands right now                         |
| `/balance`   | how your hours landed — as a picture the chat keeps          |
| `/free`      | when you (or you and a friend) are free                      |
| `/hangout`   | plan something with a circle, and see when you are all free  |
| `/focus`     | start, pause, resume and stop the live timer                 |
| `/remind`    | ask Pendi to nudge you about something later                 |
| `/allowance` | your Pendi AI allowance — as a picture the chat keeps        |
| `/pendi`     | a conversational turn — the same agent the app talks to      |

Every one of these is a door onto something the person can already do by hand in
the app. That is not a coincidence; it is the rule (`AI.md`, "AI is a feature,
never a gate"), and a bot command with no manual equivalent would be a bug in the
app rather than a feature of the bot.

### Why there will be no `pause_focus` LLM tool

The agent's focus tools (start and stop) land with this subsystem; today none of
them exist. What is being decided here is the SHAPE of that set: it will start a
focus session and stop one, and it will not pause or resume.

The rule is **every tool needs a manual door — not every manual action needs a
tool.** Pause and resume are sub-second, unambiguous button presses on a timer
you are looking at; routing them through a language model adds a round trip, a
confirmation and a class of misunderstanding ("pause" mid-sentence) to a gesture
that was already instant. `/focus pause` is a command, and the app has a button.
Neither is AI, and neither is missing.

## Third-party bots

The service secret is **ours**, and is never shared — not with a partner, not
with a self-hoster's friend, not on request. It exists for the first-party bot
running inside our own network.

Somebody who wants to build their own bot against hosted Pendi uses the
**device-authorization flow** Better Auth already exposes:

```
POST /api/auth/device/code    → { device_code, user_code, verification_uri }
   person opens the URI, signs in, types the code
POST /api/auth/device/token   → a normal user session for that person
```

Codes expire in 10 minutes and poll on a 5-second interval (configured in
`apps/pendi/api/src/auth/better-auth.ts`). This is the right shape for the case:
the person authorises the bot **themselves**, per account, and can revoke it like
any other session — no shared secret, no privileged caller, nothing that acts for
anyone who did not personally say yes.

The full embedding guide — command scaffolding, the session cache, the platform
adapter interface — lives in
[`packages/ts/bot-core/README.md`](../packages/ts/bot-core/README.md):
`bot-core` is built as a publishable SDK, and its readers will arrive from npm
rather than from this repository. **That README is the contract for embedding;
this document is the contract for the linking handshake, the service-auth
posture and the live timer** — the things the API guarantees, which no adapter
may assume differently. One section breaks that rule on purpose, and it is the
last one: setting up the single adapter this repo ships itself, which is
deployment rather than contract and is kept at the end so nothing above it has
to know a platform's name.

## Discord portal setup

Everything above is platform-agnostic. This section is the one place a brand
name is legitimate: the steps to get `apps/discord/bot` — the reference adapter —
actually running against a Discord application you own.

### 1. Create the application

[discord.com/developers/applications](https://discord.com/developers/applications)
→ **New Application**. The name and avatar are what people see in the command
picker and beside every reply, so they are worth a minute.

**General Information** gives you the **Application ID**. It is public, it is
what commands are registered against, and it is `DISCORD_APPLICATION_ID`.

### 2. Get the token

**Bot** → **Reset Token**. It is shown **once**; if you lose it, reset it again
rather than hunting for it. This is `DISCORD_BOT_TOKEN`, and it is the whole
application — anyone holding it _is_ your bot. It never goes in the repository,
only in the environment.

Turn **Public Bot** off unless you intend other people to install it, and leave
all three **Privileged Gateway Intents** (presence, server members, message
content) **off**. The bot asks for no intents at all: interactions are delivered
regardless of them, and everything an intent would buy — reading channels,
listing members, seeing messages it was not addressed in — is something this bot
deliberately cannot do.

### 3. Enable BOTH installation contexts

**Installation** → **Installation Contexts** → tick **Guild Install** _and_
**User Install**.

The user install is the one that matters for a day planner. It attaches Pendi to
a _person_ rather than to a server, so their commands travel with them into every
DM and every server they are in, and nobody needs to be an admin anywhere to use
it. The guild install stays because that is where people already are.

The bot stamps `contexts` (guild, bot DM, private channel) and
`integration_types` (both installs) onto every command it registers, so the two
halves agree — but the portal switch is what makes the user install _offerable_
in the first place.

### 4. The install link

Under **Installation** → **Install Link**, choose **Discord Provided Link**, or
build your own:

```
https://discord.com/oauth2/authorize
  ?client_id=<DISCORD_APPLICATION_ID>
  &scope=applications.commands%20bot
  &permissions=19456
```

- **`applications.commands`** is what a slash command needs. On its own it is
  enough for the user install.
- **`bot`** is what lets it be added to a server as a member.
- **`permissions=19456`** is three permissions and no more:

  | bit     | permission    | why                                                   |
  | ------- | ------------- | ----------------------------------------------------- |
  | `2048`  | Send Messages | a reply that overflows one message sends a follow-up  |
  | `16384` | Embed Links   | the cards — a day, a focus timer, a list with posters |
  | `1024`  | View Channel  | so a channel it was invited to is addressable at all  |

  It asks for no Manage, no Read Message History, no Mention Everyone. A person
  granting this is granting the ability to answer them, and nothing else.

  **Not Attach Files.** A poster is a URL on the embed, which Discord fetches
  itself; the bot uploads nothing. Adding that permission would widen the grant
  for a capability nothing here uses.

### 5. Register the commands

Nothing to do: the bot syncs on boot. It reads what Discord already holds,
compares it with what `BOT_COMMAND_DESCRIPTORS` describes, and writes **only on a
difference** — the registration endpoint is sharply rate-limited, and a deploy
that changed nothing should spend nothing.

While developing, set `DISCORD_DEV_GUILD_ID` to one server's id (enable Developer
Mode in Discord, then right-click the server → Copy Server ID). Guild commands
appear within seconds; global ones take up to an hour to propagate. Setting it
also **clears the global set** on the next boot, so you never end up with every
command listed twice from two different versions.

To register by hand without booting the bot — after changing the dev guild, say:

```sh
pnpm --filter @pendi/discord-bot build
pnpm --filter @pendi/discord-bot register
```

That runs the same sync, and brings up only the configuration rather than the
gateway, so it does not briefly put a second bot online beside the real one.

### 6. The environment

| variable                     | required | what it is                                                                     |
| ---------------------------- | -------- | ------------------------------------------------------------------------------ |
| `DISCORD_BOT_TOKEN`          | yes      | the Bot tab's token. Unset ⇒ the bot idles with a health route                 |
| `DISCORD_APPLICATION_ID`     | yes      | General Information's Application ID; what commands register against           |
| `INTEGRATION_SERVICE_SECRET` | yes      | the shared secret above. Must match the API's, or every command apologises     |
| `PENDI_API_URL`              | no       | the API root (`…/api`). Defaults to `http://localhost:3000/api`                |
| `PUBLIC_URL`                 | no       | the web app's origin — the base of EVERY link the bot draws. Defaults to dev's |
| `RABBITMQ_URL`               | no       | the shared bus. Absent ⇒ no nudges, and focus cards refresh on the next press  |
| `DISCORD_DEV_GUILD_ID`       | no       | register to one server, and clear the global set. Leave unset in production    |
| `DISCORD_SKIP_COMMAND_SYNC`  | no       | `true` leaves the registered commands alone entirely                           |
| `DISCORD_BOT_PORT`           | no       | the health route's port. Defaults to `3002`                                    |

The three optional-looking ones are not interchangeable with silence:
`INTEGRATION_SERVICE_SECRET` missing on **either** side means the service routes
404 and no session can be minted, which the bot reports as a warm apology rather
than a stack trace. That is the same failure an operator would otherwise diagnose
from a 404 in a log.

`PUBLIC_URL` grew teeth with nudges and is the easiest of these to leave alone by
mistake. It used to feed two links in the core's copy; it is now the base of every
door a nudge draws — `/todos`, `/social/compare/:id`, the day opened on a block —
so a deployment that leaves the dev default in place does not merely mislabel a
button, it sends unprompted DMs whose every button points at `localhost:5173`.
That is the "button that leads nowhere" the adapter otherwise refuses to draw.

### What it looks like in use

- **In a DM**, replies are ordinary messages: private already, scrollable
  tomorrow, and editable by the bot indefinitely — which is what lets a focus
  card keep updating past the fifteen minutes an interaction webhook lives.
- **In a server**, every reply is ephemeral. Somebody's day, their to-dos and
  their trackers are theirs, and a bot that answers a hundred people's channel by
  default has published a life to a room.
- **A focus card counts down without being edited.** The countdown is a Discord
  timestamp the reader's own client renders, in the reader's own zone, so a
  running timer costs zero requests a second and keeps counting even if the bot
  restarts. The card is edited only when the session actually changed — paused on
  a phone, stopped in the app — which arrives over the same event bus the web
  app's live updates use.
- **A long list is a carousel, not a stack.** One entry is on screen at a time,
  with its own poster, its own buttons, and `Page 3 of 12` under it; Previous and
  Next **edit that same message** rather than posting another one, so paging to
  the end of a playlist leaves exactly one message behind. Each press is its own
  interaction with its own fresh token, so a list read slowly keeps working —
  there is no fifteen-minute clock on the buttons the way there is on an
  ephemeral focus card the bot edits unprompted. A page whose button has been
  sitting long enough
  for its cursor to expire says so warmly, in place of the card, rather than
  doing nothing.

## Running it locally: the watcher does not always restart the bot

`pnpm dev` runs `nest start --watch`, and in the dev container that watcher
**does not reliably replace the process it is watching**. What happens instead:
the CLI's handle on the running app goes stale (the app ends up parented to the
container's PID 1 rather than to the watcher), so on the next rebuild nothing
kills it. It keeps the port and its gateway session, the replacement dies on
`EADDRINUSE`, and the watcher does not try again until the next keystroke.

The reason this is worth a section rather than a shrug is what it looks like
from the outside: the compiler says `Found 0 errors`, the bot answers commands,
and the code being run is whatever first claimed the port — possibly hours old.
Nothing in the log contradicts you. It is very easy to spend an afternoon
debugging a build that is not running.

**`docker restart pendi-discord-bot` is the reliable way to be sure.** A fresh
container has no incumbent, so the new build takes the port on the first try.
Check the timestamp on `Connected to Discord as …` to confirm you are looking at
the process you think you are.

Two things reduce the damage, both in `apps/discord/bot/src`:

- **`claim-port.ts`** waits out a predecessor that is still shutting down, so an
  ordinary handover succeeds instead of losing the race by half a second. It
  gives up after a few seconds, because a port held by something that is not a
  departing predecessor should still be a crash with the real error on it.
- **`main.ts` binds the port before connecting to Discord.** A process that
  loses the race now dies without ever having claimed a gateway session, so it
  cannot accept an interaction it will not survive to answer. That failure is
  what leaves "Pendi is thinking…" standing until Discord expires it.

`apps/pendi/api` and `apps/admin/api` use the same watcher and show the same
`EADDRINUSE` crashes in their logs. It is less damaging there — a stale API
answers over HTTP and gets noticed — and neither has been changed.

Production does not use a watcher at all: it runs `start:prod`, which is plain
`node dist/main`.

## When a command never answers

"Pendi is thinking…" that never becomes anything is the bot's characteristic
failure, and it has to be read from the logs, because by construction the person
is told nothing: a slash command is answered by EDITING that placeholder, so a
handler that throws, a mint that is refused and an edit Discord rejects all look
identical from the outside. The pipeline catches all three and apologises
warmly — which is right for the person and, on its own, leaves an operator with
nothing.

So the runtime narrates itself through `BotLog`, the fourth seam in
`packages/ts/bot-core/src/ports.ts` (`createBotLog` in
`apps/discord/bot/src/runtime/bot-log.ts` is the Discord adapter's). One
invocation looks like this, oldest first:

```
[InteractionsService] /allowance received [user=… ephemeral=true]
[InteractionsService] /allowance deferred
[BotRuntime] started         [command=/allowance platform=discord user=… ms=0]
[BotRuntime] session resolved [command=/allowance … ms=41 linked=true]
[BotRuntime] allowance read   [command=/allowance … ms=180 entitled=true metered=true]
[BotRuntime] allowance card   [command=/allowance … ms=903 drawn=true]
[BotRuntime] handler answered [command=/allowance … ms=903]
[BotRuntime] reply sent       [command=/allowance … ms=1102]
```

**The diagnosis is the line the trail stops on**, and every line carries `ms`
since the command arrived, so the step something is stuck inside needs no
subtraction:

| Last line          | What is stuck                                                                                                                                                               |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| nothing at all     | the gateway never handed this process the interaction — check `Connected to Discord as …` and whether an older build still holds the port                                   |
| `received`         | `deferReply` itself failed; the person sees "the application did not respond" after three seconds                                                                           |
| `started`          | the token broker — `INTEGRATION_SERVICE_SECRET`, or the API's `/integrations/service/*`                                                                                     |
| `session resolved` | the handler's first API call. Every one has a 30s deadline (`api-fetch.ts`), so a hang longer than that is not the network                                                  |
| `handler answered` | the platform refused the reply. `reply rejected` is logged with Discord's own reason — an oversized embed, a malformed button URL, a card URL that is not a well-formed URL |

Two errors are worth knowing by name because neither reaches the person:

- **`card mint refused`** — the picture was declined and the command answered in
  words. Harmless once; on every call it means the API and `cards.ts` disagree
  about the spec, and the command has silently stopped drawing (see
  `cards.mirror.spec.ts`).
- **`reply rejected`** — the answer was built and Discord would not carry it.
  This is the one with no second message to apologise in: the placeholder simply
  stands. If a command is stuck for everybody, look here first.

Nothing logged carries a token or anything the person typed; a log outlives the
session in it.
