# Pendi — Chat-platform bots (linking, sessions, and what a bot may do)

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
2. bot          →  POST /api/integrations/service/start   { platform, platformUserId, label? }
                ←  { approveUrl, expiresAt }
3. bot          →  hands the person approveUrl (ephemerally, DM-only)
4. person       →  opens it, signed in, sees WHICH account is asking
5. browser      →  POST /api/integrations/approve          { code, timezone? }
                ←  the IntegrationLink row
6. anything     →  the identity now resolves to that user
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
immediate: the next mint finds no link and refuses.

## Service auth: the secret, and how little it buys

The three service routes — `start`, `mint`, `lookup`, all under
`/api/integrations/service/*` — are authed by a shared secret in
`INTEGRATION_SERVICE_SECRET`, sent as the `x-integration-secret` header.

- **Unset ⇒ the routes 404.** Not 401, not 500: a deployment that has not
  configured a bot does not have these endpoints at all, and cannot be probed for
  whether it does. Self-hosters get the safe default by doing nothing.
- **The secret is never a session.** It buys the ability to ASK for a session on
  behalf of an identity that is **already linked**. It cannot link an account, it
  cannot enumerate users, and it cannot act on anyone who has not approved.
- **`PendiClient` has no methods for these routes**, deliberately. The client is
  user-session shaped and ships to browsers; giving it a secret-bearing method
  would put that secret one careless import away from a bundle. A bot raw-fetches
  them.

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
POST /api/integrations/service/mint   { platform, platformUserId }
  ← { token, expiresAt, userId, timezone? }
```

- **15-minute TTL.** The bot re-mints per burst of work rather than holding a
  session. A stolen token is a fifteen-minute problem.
- **Linked users only.** No link, no token — there is no path from a platform id
  to an account that has not approved it.
- **`lastUsedAt` is stamped on every mint**, so Settings can say "last acted for
  you 4 minutes ago". An audit line is the minimum a person is owed for a thing
  that acts in their name while they are elsewhere.

`GET /api/integrations/service/lookup?platform=…&platformUserId=…` answers the
cheap question — is this person on Pendi, and what do I call them — and answers
about OTHER people, so it says a name and nothing else.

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

**Compare-and-set on `version`.** Every mutation carries the version the caller
rendered. A device that has had the timer on screen for ten minutes must not be
able to pause a phase that already turned over, so the loser of a race is TOLD
rather than applied:

| code                     | status | means                                         |
| ------------------------ | ------ | --------------------------------------------- |
| `FOCUS_ALREADY_ACTIVE`   | 409    | a timer is running; ask, then send `replace`  |
| `FOCUS_VERSION_CONFLICT` | 409    | somebody moved first — re-render, don't retry |

**Both 409 bodies carry the fresh state**, so the correct response is to draw
what the server actually has. Retrying a conflict with the same stale version is
the one thing that is always wrong. `PendiApiError` exposes `status`, `code` and
`detail` for exactly this branch.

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

### Why there is no `pause_focus` LLM tool

The agent can start a focus session and stop one. It cannot pause or resume, and
that is deliberate.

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
adapter interface — lives in `packages/ts/bot-core`'s README, since `bot-core` is
a publishable SDK and its readers will arrive from npm rather than from this
repository.
