# @pendi/bot-core

Platform-agnostic bot core for [Pendi](https://pendi.io) — embed Pendi commands
in any chat bot.

This package holds the whole product: nine commands, the buttons they draw, the
account-linking handshake, the session cache, and the conversational turn. It
holds **no** platform code. An adapter's job is rendering and transport — turn a
`Reply` into your platform's message, and hand a pressed button back — and if
you find yourself writing product logic in an adapter, something belongs here
instead.

The bot is a **client**, not a second source of truth. It stores no user data,
runs no scheduling engine, and reaches the same HTTP API every other Pendi
client does.

> **Status: not yet published to npm.** It is built as a publishable SDK and
> documented as one, but today it lives inside the Pendi repository and its only
> consumer is the first-party Discord bot. **A license will be chosen at first
> publish; until then this is source-available within the Pendi repository
> only** — there is no grant to use it elsewhere yet. Everything below
> describing third-party embedding is written for that future, not a promise
> you can act on today.

## Contents

- [Install](#install)
- [Quickstart: a discord.js bot in one file](#quickstart-a-discordjs-bot-in-one-file)
- [Choosing a token broker](#choosing-a-token-broker)
- [Capability tiers, limits and `degrade`](#capability-tiers-limits-and-degrade)
- [Replies, buttons and forms](#replies-buttons-and-forms)
- [Writing a custom platform adapter](#writing-a-custom-platform-adapter)
- [The live focus timer](#the-live-focus-timer)
- [Rules the core enforces for you](#rules-the-core-enforces-for-you)
- [Public API and stability](#public-api-and-stability)

## Install

Once published, this will be:

```sh
npm install @pendi/bot-core
```

Inside this repository it is a workspace dependency (`"@pendi/bot-core":
"workspace:*"`).

The quickstart below also needs discord.js:

```sh
npm install discord.js
```

`@pendi/client` and `@pendi/types` come along as dependencies. **Node 18+** (it
uses the global `fetch`), and the Discord examples target **discord.js 14.19+**,
including 14.25 and later — see the note on reading modal values below.
(14.19.0 is the real floor: `deferReply({ flags })` needs 14.17, and passing an
`ActionRowBuilder` to `editReply`/`followUp` needs 14.19.0.)

## Quickstart: a discord.js bot in one file

This is complete and compiles. It registers one command, renders a reply, and
routes one button.

```ts
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  EmbedBuilder,
  GatewayIntentBits,
  MessageFlags,
  REST,
  Routes,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import {
  BOT_COMMAND_DESCRIPTORS,
  DISCORD_LIMITS,
  createBotRuntime,
  createDeviceAuthTokenBroker,
  degrade,
  encodeAction,
  type Reply,
  type ReplyCapabilities,
} from "@pendi/bot-core";

const API = "https://pendi.io/api";

const runtime = createBotRuntime({
  // No shared secret: each person authorises your bot themselves.
  broker: createDeviceAuthTokenBroker({ apiBaseUrl: API }),
  apiBaseUrl: API,
  links: { upgradeUrl: "https://pendi.io/plans", appUrl: "https://pendi.io/app" },
});

// What Discord can draw. Everything the core builds is folded to fit this —
// including the numeric limits, which are the ADAPTER's to supply. The core
// hard-codes none of them; `DISCORD_LIMITS` is the exported set of Discord's.
const CAPS: ReplyCapabilities = {
  tier: "rich",
  ephemeral: true,
  edits: true,
  maxButtons: DISCORD_LIMITS.buttons,
  limits: DISCORD_LIMITS,
};

// ── Registering commands ───────────────────────────────────────────────────
// `BOT_COMMAND_DESCRIPTORS` is every command already flattened: name,
// description, and each argument's kind/description/required/choices. Build
// your platform's payload from it rather than hand-listing commands.
const day = BOT_COMMAND_DESCRIPTORS.find((c) => c.name === "day")!;
const builder = new SlashCommandBuilder()
  .setName(day.name)
  .setDescription(day.description);
for (const a of day.args ?? []) {
  builder.addStringOption((o) =>
    o.setName(a.name).setDescription(a.desc).setRequired(a.required),
  );
}

await new REST()
  .setToken(process.env.DISCORD_TOKEN!)
  .put(Routes.applicationCommands(process.env.DISCORD_APP_ID!), {
    body: [builder.toJSON()],
  });

// ── Rendering a Reply ──────────────────────────────────────────────────────
function render(reply: Reply) {
  const r = degrade(reply, CAPS); // ALWAYS degrade before rendering.
  const embeds = r.card
    ? [
        new EmbedBuilder()
          .setTitle(r.card.title)
          .setDescription(r.card.subtitle ?? null)
          .addFields(
            (r.card.fields ?? []).map((f) => ({
              name: f.label,
              value: f.value,
            })),
          ),
      ]
    : [];

  const components = r.actions?.length
    ? [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          r.actions.map((b) => {
            const button = new ButtonBuilder().setLabel(b.label);
            // A URL button carries no custom id and never comes back to us.
            if (b.url) return button.setStyle(ButtonStyle.Link).setURL(b.url);
            return button
              .setStyle(
                b.style === "primary"
                  ? ButtonStyle.Primary
                  : b.style === "danger"
                    ? ButtonStyle.Danger
                    : ButtonStyle.Secondary,
              )
              // The action IS the custom id — that round trip is the routing.
              .setCustomId(encodeAction(b.action!));
          }),
        ),
      ]
    : [];

  // NOTE: no `ephemeral` here. `editReply` cannot change the visibility of an
  // interaction that was already deferred — passing it is silently ignored, and
  // a reply you believed was private is posted to the channel. Visibility is
  // decided at `deferReply` time; see `respond` below.
  return { content: r.text, embeds, components };
}

// ── Wiring the two entry points ────────────────────────────────────────────
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

/**
 * One editable response that honours `audience`.
 *
 * Discord makes you defer within three seconds — before any handler has run, so
 * before anything knows whether the answer is private. We therefore defer
 * EPHEMERAL always, which is the fail-safe direction, and post a public
 * follow-up in the rare case a handler asked for `channel`. Deferring public
 * and hoping would leak somebody's day into a room on every private reply.
 *
 * **`update` edits; only `finish` may post anything new.** `update` is called
 * repeatedly while an AI turn streams, so a `followUp` in there would post a
 * fresh message roughly once a second instead of revising one. Keep that split
 * in any port you write: update revises, finish concludes.
 */
function respond(
  i: ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction,
) {
  return {
    update: async (r: Reply) => {
      await i.editReply(render(r));
    },
    finish: async (r: Reply) => {
      await i.editReply(render(r));
      if (r.audience === "channel") {
        // The ephemeral flag is set at defer time and cannot be unset, so a
        // public answer is a SECOND message. Public-ness is the absence of the
        // flag — there is nothing to pass to make it public.
        await i.followUp(render(r));
      }
    },
  };
}

client.on("interactionCreate", async (i) => {
  if (i.isChatInputCommand()) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    await runtime.handleCommand({
      platform: { kind: "discord", userId: i.user.id, channelId: i.channelId },
      command: i.commandName,
      subcommand: i.options.getSubcommand(false) ?? undefined,
      args: argsFrom(i),
      caps: CAPS,
      reply: respond(i),
    });
    return;
  }

  if (i.isButton()) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    // An id this build cannot decode is handled INSIDE handleAction — it
    // answers "that button is from an older Pendi" for you, so there is no
    // decoding to do here.
    await runtime.handleAction({
      platform: { kind: "discord", userId: i.user.id, channelId: i.channelId },
      actionId: i.customId,
      caps: CAPS,
      reply: respond(i),
    });
  }
});

/** Read the declared options off the interaction, by name. */
function argsFrom(i: ChatInputCommandInteraction): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const opt of i.options.data) {
    if (opt.value !== undefined) out[opt.name] = opt.value;
  }
  return out;
}

client.login(process.env.DISCORD_TOKEN);
```

Two things that look optional and are not:

- **Call `degrade` before you render.** The core builds the richest reply it can
  and does not know what you can draw. See below.
- **Do not parse `customId` yourself.** Pass it to `handleAction` as-is;
  `decodeAction` is exported for the cases where you want to inspect one, not
  because routing needs it.

## Choosing a token broker

A broker turns a platform id into permission to act as that person. Which one
you want depends entirely on whose Pendi instance you are talking to.

### `createDeviceAuthTokenBroker` — the one to reach for

Once this package is published, this will be the broker for anyone building
against **hosted Pendi**, or against somebody else's self-hosted instance: it
needs no secret and no cooperation from the operator. It is also what the
first-party bot uses against any instance it does not itself operate.

```ts
const broker = createDeviceAuthTokenBroker({
  apiBaseUrl: "https://pendi.io/api",
  clientId: "my-bot", // any stable string
  store: myRedisBackedGrantStore, // optional; see below
});
```

Each person authorises the bot **themselves**, in their own browser, per
account — and revokes it like any other session. `resolve` never blocks: it
answers immediately with a verification URL and a short code while a poll runs
in the background and picks the grant up when they finish.

The grant is held for exactly as long as the server said it would live
(`expires_in`), and dropped the moment a request comes back 401 — so a session
revoked from Settings stops being used on the very next command rather than
lingering until a guessed expiry.

The default `DeviceGrantStore` is in memory, so every user re-authorises when
the bot restarts. Supply one backed by real storage if that matters.

### `createHttpTokenBroker` — only for your own instance

For the operator of a Pendi deployment running a bot **inside their own
network**. It holds `INTEGRATION_SERVICE_SECRET`.

```ts
const broker = createHttpTokenBroker({
  apiBaseUrl: "http://api.internal/api",
  serviceSecret: process.env.INTEGRATION_SERVICE_SECRET!,
  label: (_platform, id) => displayNameFor(id),
});
```

**The secret belongs to the instance operator and is never shared** — not with a
partner, not on request. If you are building a bot for other people's Pendi
accounts, this is not your broker. The secret buys exactly one thing: the
ability to ask for a session for an identity that has **already approved**. It
cannot link an account, enumerate users, or act for anyone who has not said yes.
Firewall `/api/integrations/service/*` to the host the bot runs on.

Both implement `TokenBroker`, so everything downstream is identical.

## Capability tiers, limits and `degrade`

`ReplyCapabilities.tier` describes what your platform can draw. The tiers are
cumulative, poorest first:

| tier      | draws                                    | example        |
| --------- | ---------------------------------------- | -------------- |
| `text`    | words only                               | IRC, SMS       |
| `buttons` | cards and buttons; no selects, no modals | simple bridges |
| `rich`    | cards, buttons, select menus, modals     | Discord, Slack |

**The numbers are yours, not ours.** How long an id may be, how many options fit
in a select, how many rows on a card — those are facts about one vendor, so the
core hard-codes none of them. Supply them on `limits`:

```ts
import { DISCORD_LIMITS, type PlatformLimits } from "@pendi/bot-core";

const MY_LIMITS: PlatformLimits = {
  actionIdChars: 96, // characters in a button's opaque id
  buttons: 5, // buttons on one message
  choiceOptions: 25, // options in one select
  cardFields: 25, // rows on one card
  formFields: 5, // inputs in one form
  labelChars: 80, // characters in a button/option label
  descriptionChars: 100, // characters in an option's second line
};
```

`DISCORD_LIMITS` is that set, already filled in. Omit `limits` and the core
falls back to `CONSERVATIVE_LIMITS` — the smallest of everything we know, so the
result fits anywhere and looks cramped on a platform that could have shown more.

`degrade(reply, caps)` folds a reply to fit, and it is **the adapter's job, not
the runtime's** — the same runtime process can serve a rich guild and a
text-only bridge, so the fold happens where the capabilities are actually known.
It is idempotent, so calling it twice is harmless.

What folding preserves is always the **instruction**, never a description of the
control that could not be drawn. A select becomes a numbered list plus the
command that picks each row; every button contributes its `textFallback` line.
Buttons past `maxButtons` move into `followUps` rather than being dropped, and
labels past `labelChars` are trimmed rather than rejected by the platform.

A `maxButtons` below 1 means "this platform draws no buttons": they fold to
their text fallbacks, exactly as at the `text` tier.

```ts
const forIrc = degrade(reply, {
  tier: "text",
  ephemeral: false,
  edits: false,
  maxButtons: 0,
});
// forIrc.card / .actions / .choices / .form are all undefined;
// forIrc.text carries everything, including "→ /track log water".
```

Send `reply.followUps` after the first message. They belong to the same answer.

## Replies, buttons and forms

Every `Reply` carries `text` — always, not just when there is no card. That is
the floor: the poorest surface still gets a complete answer.

`audience` is `'private'` unless a handler explicitly set `'channel'`, and
absent also means private. Honour it: a person's day and to-dos are theirs, and
a bot that answers in a channel by default has published somebody's life to a
room.

**Forms.** When a reply carries `form`, use **the action id you just
dispatched** as the modal's own id. The submission then comes straight back.

`handleCommand` / `handleAction` both return the final `Reply` as well as
passing it to your port, so a port that sees a `form` can decline to send a
message and let the caller open a modal instead:

**This `isButton()` branch REPLACES the one in the quickstart** — it is the same
branch, taught to handle a form. Discord refuses `showModal` on an interaction
that has already been deferred, so it can only defer once it knows the answer is
not a form. Use this version; do not add it alongside.

```ts
import {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
// The form shape is ours, not discord.js's.
import type { BotForm } from "@pendi/bot-core";

/** A Reply's `form`, as a Discord modal carrying the action id as its own. */
function buildModal(actionId: string, form: BotForm) {
  return new ModalBuilder()
    .setCustomId(actionId)
    .setTitle(form.title)
    .addComponents(
      form.fields.map((f) =>
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId(f.key)
            .setLabel(f.label)
            // Discord has no numeric input, so a `number` field is a short line
            // the owning action parses — but honour the distinction anyway:
            // a `text` field may want room to write in.
            .setStyle(
              f.kind === "number" ? TextInputStyle.Short : TextInputStyle.Paragraph,
            )
            .setRequired(f.required ?? false)
            .setPlaceholder(f.placeholder ?? ""),
        ),
      ),
    );
}

// A button, which may answer with a form.
if (i.isButton()) {
  const reply = await runtime.handleAction({
    platform: { kind: "discord", userId: i.user.id, channelId: i.channelId },
    actionId: i.customId,
    caps: CAPS,
    // `reply` is REQUIRED on every invocation. A form is not a message, so this
    // port sends nothing for one and lets the modal below carry the answer.
    reply: {
      update: async () => {},
      finish: async (r) => {
        if (!r.form) {
          await i.reply({ ...render(r), flags: MessageFlags.Ephemeral });
        }
      },
    },
  });
  // No deferReply on this path: Discord refuses showModal on a deferred
  // interaction, so a form-bearing button must answer within three seconds.
  if (reply.form) await i.showModal(buildModal(i.customId, reply.form));
}

// The submission comes back with the SAME id, so it routes itself.
if (i.isModalSubmit()) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  await runtime.handleAction({
    platform: {
      kind: "discord",
      userId: i.user.id,
      // ModalSubmitInteraction's channelId is nullable.
      channelId: i.channelId ?? undefined,
    },
    actionId: i.customId,
    caps: CAPS,
    // Read straight off the interaction: the submitted field ids ARE the keys
    // we set on the modal. Keys plus `getTextInputValue`, never the collection's
    // VALUES — the entry shape changed in discord.js 14.25.1 and `f.value`
    // breaks on it, while the accessor is stable.
    values: Object.fromEntries(
      [...i.fields.fields.keys()].map((key) => [
        key,
        i.fields.getTextInputValue(key),
      ]),
    ),
    reply: respond(i),
  });
}
```

A form is an action mid-conversation, which is why it needs no routing of its
own — and why the submission needs nothing remembered between the two halves.
The modal's field ids are read back off the interaction, so no `BotForm` has to
survive the round trip in your own state.

## Writing a custom platform adapter

An adapter implements three things. A Slack sketch:

```ts
import {
  createBotRuntime,
  createDeviceAuthTokenBroker,
  degrade,
  encodeAction,
  type Reply,
} from "@pendi/bot-core";

const CAPS = { tier: "rich", ephemeral: true, edits: true, maxButtons: 5 } as const;

// 1. Render a Reply into your platform's message shape.
function toBlocks(reply: Reply) {
  const r = degrade(reply, CAPS);
  const blocks: unknown[] = [
    { type: "section", text: { type: "mrkdwn", text: r.text } },
  ];
  if (r.actions?.length) {
    blocks.push({
      type: "actions",
      elements: r.actions.map((b) => ({
        type: "button",
        text: { type: "plain_text", text: b.label },
        ...(b.url ? { url: b.url } : { action_id: encodeAction(b.action!) }),
      })),
    });
  }
  return blocks;
}

// 2. Implement ReplyPort over one editable message.
const port = (respond: (body: unknown) => Promise<void>) => ({
  update: (r: Reply) =>
    respond({ replace_original: true, blocks: toBlocks(r) }),
  finish: (r: Reply) =>
    respond({
      replace_original: true,
      blocks: toBlocks(r),
      response_type: r.audience === "channel" ? "in_channel" : "ephemeral",
    }),
});

// 3. Route slash commands and block actions into the runtime.
// @readme-expect-error TS2322 slack
// `kind` is a `ChatPlatformKind`, which today is just `"discord"`. A new
// platform is a new value on that enum in @pendi/types — one line — plus this
// adapter. Until it is added, this sketch does not typecheck, and the README's
// own compile check asserts it fails with exactly that error: the day someone
// adds "slack", this comment stops being true and the check says so.
app.command("/pendi", async ({ command, ack, respond }) => {
  await ack();
  await runtime.handleCommand({
    platform: { kind: "slack", userId: command.user_id },
    command: "pendi",
    args: { query: command.text },
    caps: CAPS,
    reply: port(respond),
  });
});
```

Adding a platform is a new value on `ChatPlatformKind` in `@pendi/types` plus
one adapter. No row, route or event ever spells a vendor's name — that is the
provider-agnostic rule the whole codebase runs on.

**Register commands from `BOT_COMMAND_DESCRIPTORS`**, not from a hand-kept list.
Each descriptor carries `args` with `kind`, `desc`, `required`, and `choices` /
`min` / `max` where they apply, so a new argument reaches your platform without
you touching the adapter.

## The live focus timer

The timer is one row on the server, and every surface renders the same session —
a person can start a run in chat and pause it on their phone. Nothing ticks:
what to draw is derived from the row plus the local clock.

To keep a drawn card honest, register it with `FocusWatcher`. It opens a
realtime connection **per watched user** (the `focus.changed` event is
payload-less; which stream it arrived on is what identifies the person), and
only while at least one card is on screen.

```ts
import { FocusWatcher, renderFocus } from "@pendi/bot-core";
import type { PendiClient } from "@pendi/client";

// `clientFor` is yours: an authenticated PendiClient for that Pendi user —
// in practice the same construction the pipeline does, over the same session.
declare function clientFor(pendiUserId: string): PendiClient;

const watcher = new FocusWatcher(clientFor);

const stop = watcher.register(pendiUserId, message.id, async () => {
  const live = await clientFor(pendiUserId).getLiveFocus();
  await message.edit(
    render(
      live
        ? renderFocus(live, undefined, Date.now(), timezone)
        : { text: "No timer running." },
    ),
  );
});
// …call stop() when the card goes away.
```

The watcher never renders — only your adapter knows which message to edit.

**`pendiUserId` is not always available.** The service-secret broker reports it
on every resolve; the device-authorization broker cannot (a device grant has no
link row behind it), so `LinkResolution.pendiUserId` is optional and absent
there. A bot on that broker keys its watcher by whatever stable per-person
handle it already has, or fetches the id once and remembers it.

Pass the person's timezone to `renderFocus` — without it the "Ends" row is
rendered in UTC, which is the right moment shown as the wrong number for
everyone else.

## Rules the core enforces for you

Worth knowing, because they explain behaviour you might otherwise "fix":

- **The link gate runs before every handler.** An unlinked person gets a warm
  invitation with a URL button; your handler is never reached without a session.
- **Buttons carry stable ids and handlers re-read.** A button pressed three days
  later acts on the current row, not a remembered one — an already-done to-do
  answers "already done — nice ✓" rather than writing again.
- **A 401 mid-handler is never retried.** The session is dropped and the person
  is asked to repeat. A handler can be halfway through a write, and a blind
  retry would log the same thing twice.
- **Nothing cached but tokens and pending payloads.** No domain state, ever.
- **Days are bucketed in the person's timezone**, from the link's zone, then
  their profile's, then UTC with one gentle note.
- **AI is never a gate.** Every command works without an AI subscription; only
  `/pendi` needs one, and its 402 copy says so. A quota rejection never upsells.
- **`/free` gives "they haven't connected Pendi" and "you two aren't connected"
  the same answer**, deliberately: distinguishing them would turn the bot into a
  way to discover who has a Pendi account from a platform handle.

## Public API and stability

Everything exported from the package root is the public surface;
`src/index.ts` is the authoritative list. The `exports` map declares only `"."`,
so deep imports (`@pendi/bot-core/dist/…`) are refused by Node and by any
bundler that honours it — there is no unsupported-but-reachable back door to
warn you off.

**The API is unstable until 1.0.** At `0.x` a minor bump may break it. Pin an
exact version if you depend on it, and read the changelog before moving.

The surface includes, among others:

- **Runtime** — `createBotRuntime`, and the types `BotRuntime`, `BotCtx`,
  `CommandInvocation`, `ActionInvocation`, `RuntimeLinks`.
- **Commands** — `BOT_COMMANDS`, `BOT_COMMAND_DESCRIPTORS`, `dispatchCommand`,
  `resolveLeaf`, `usageLine`, `unknownCommandReply`, `defineCommand`,
  `defineSubcommand`, `describeCommand`, and the types `CommandSpec`,
  `SubcommandSpec`, `CommandDescriptor`.
- **Arguments** — `arg`, `walkArgs`, `UserRef`, and the type `ArgDescriptor`.
- **Actions** — `BOT_ACTIONS`, `dispatchAction`, `encodeAction`,
  `encodeActionRef`, `decodeAction`, `ActionTooLargeError`, and the types
  `BotAction`, `ActionSpec`.
- **Rendering** — `degrade`, `cardToLines`, `capLimit`, `DISCORD_LIMITS`,
  `CONSERVATIVE_LIMITS`, and the types `Reply`, `BotButton`, `BotCard`,
  `BotChoices`, `BotChoiceOption`, `BotForm`, `BotFormField`,
  `ReplyCapabilities`, `PlatformLimits`, `ReplyAudience`.
- **Ports and brokers** — `MemoryPendingActionStore`, `createHttpTokenBroker`,
  `createDeviceAuthTokenBroker`, `MemoryDeviceGrantStore`, and the types
  `TokenBroker`, `LinkResolution`, `PendingActionStore`, `ReplyPort`,
  `DeviceGrantStore`.
- **The timer and the turn** — `FocusWatcher`, `renderFocus`, `runAiTurn`,
  `commitStored`, `dismissStored`, `UpdateThrottle`.
- **Odds and ends** — `copy` (every string the bot can say), `matchByName`, the
  time helpers (`today`, `offsetMinutesFor`, `clockAt`, `addDays`, …), and
  `SessionCache`.

`ChatPlatformKind` is re-exported as a **value** — it is a zod schema, so
`ChatPlatformKind.options` lists the platforms this build knows — and as the
type of one of them.

**The button wire format is versioned separately.** `encodeAction` stamps a
version, and `decodeAction` returns `null` for anything it does not recognise —
so a button drawn by an older deploy answers "that button is from an older
Pendi" instead of doing something surprising. Buttons do not survive a bump of
the format; people press them anyway, which is why the answer is warm.

## The canonical adapter

`apps/discord/bot` in the Pendi repository will be the reference implementation
and the largest example of everything above, once it lands. It is being built
alongside this package and is not merged yet.

### What the design rests on

The linking handshake and the security posture behind it are specified in the
Pendi repository's `docs/BOT.md`, which is not public. The parts that constrain
anything you write here are summarised above and in the source comments; the
short version:

- **A bot never asserts an identity.** It starts a link; the PERSON approves it
  in their own browser, signed in as themselves. The one-time code is stored
  only as a hash, is single-use, and lapses in ten minutes.
- **The service secret buys one thing** — a short-lived session for an identity
  that has already approved. It cannot link an account, enumerate users,
  resolve a handle to a name, or act for anyone who has not said yes. Sessions
  last minutes, not days.
- **The live timer is a server-held row, never a countdown.** Every surface
  derives what to draw from the row plus its own clock, and every mutation is a
  compare-and-set on `version`; the loser of a race is told, not applied.
- **A tracker tap is a signed delta applied server-side**, never a rewrite of
  the series — which is what stops a widget, a browser tab and a bot logging the
  same second from losing one of the three.
