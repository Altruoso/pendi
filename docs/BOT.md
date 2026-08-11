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
3. bot          →  hands the person approveUrl (ephemerally, DM-only)
4. person       →  opens it, signed in
5. browser      →  GET  /api/integrations/request?code=…    → { platform, label? }
                   …so the page can say WHICH account is asking
6. browser      →  POST /api/integrations/approve           { code, timezone? }
                ←  the IntegrationLink row
7. anything     →  the identity now resolves to that user
```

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

| command     | what it does                                            |
| ----------- | ------------------------------------------------------- |
| `/link`     | start (or show) the account link                        |
| `/todo`     | add, list and complete to-dos                           |
| `/track`    | log a tracker by name — the atomic tap above            |
| `/playlist` | queue and browse the media list                         |
| `/progress` | log progress against a pursuit or project               |
| `/day`      | today's plan, as it stands right now                    |
| `/free`     | when you (or you and a friend) are free                 |
| `/focus`    | start, pause, resume and stop the live timer            |
| `/pendi`    | a conversational turn — the same agent the app talks to |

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
adapter interface — will live in `packages/ts/bot-core`'s README, which lands
with the package itself: `bot-core` is a publishable SDK, and its readers arrive
from npm rather than from this repository. Until then, this document is the
contract.
