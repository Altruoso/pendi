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

## Contents

- [Install](#install)
- [Quickstart: a discord.js bot in one file](#quickstart-a-discordjs-bot-in-one-file)
- [Choosing a token broker](#choosing-a-token-broker)
- [Capability tiers and `degrade`](#capability-tiers-and-degrade)
- [Replies, buttons and forms](#replies-buttons-and-forms)
- [Writing a custom platform adapter](#writing-a-custom-platform-adapter)
- [The live focus timer](#the-live-focus-timer)
- [Rules the core enforces for you](#rules-the-core-enforces-for-you)
- [Public API and semver](#public-api-and-semver)

## Install

```sh
npm install @pendi/bot-core
```

`@pendi/client` and `@pendi/types` come along as dependencies. Node 18+ (it uses
the global `fetch`).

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
  REST,
  Routes,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import {
  BOT_COMMAND_DESCRIPTORS,
  createBotRuntime,
  createDeviceAuthTokenBroker,
  decodeAction,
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

// What Discord can draw. Everything the core builds is folded to fit this.
const CAPS: ReplyCapabilities = {
  tier: "rich",
  ephemeral: true,
  edits: true,
  maxButtons: 5,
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

  return {
    content: r.text,
    embeds,
    components,
    // `audience` is private unless a handler said otherwise. Honour it.
    ephemeral: r.audience !== "channel",
  };
}

// ── Wiring the two entry points ────────────────────────────────────────────
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.on("interactionCreate", async (i) => {
  if (i.isChatInputCommand()) {
    await i.deferReply({ ephemeral: true });
    await runtime.handleCommand({
      platform: { kind: "discord", userId: i.user.id, channelId: i.channelId },
      command: i.commandName,
      subcommand: i.options.getSubcommand(false) ?? undefined,
      args: argsFrom(i),
      caps: CAPS,
      reply: {
        update: async (r) => void (await i.editReply(render(r))),
        finish: async (r) => void (await i.editReply(render(r))),
      },
    });
    return;
  }

  if (i.isButton()) {
    await i.deferReply({ ephemeral: true });
    // `decodeAction` returning null is handled INSIDE handleAction — it answers
    // "that button is from an older Pendi" for you.
    await runtime.handleAction({
      platform: { kind: "discord", userId: i.user.id, channelId: i.channelId },
      actionId: i.customId,
      caps: CAPS,
      reply: {
        update: async (r) => void (await i.editReply(render(r))),
        finish: async (r) => void (await i.editReply(render(r))),
      },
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

### `createDeviceAuthTokenBroker` — use this one

For anyone building against **hosted Pendi**, or against somebody else's
self-hosted instance. It needs no secret and no cooperation from the operator.

```ts
const broker = createDeviceAuthTokenBroker({
  apiBaseUrl: "https://pendi.io/api",
  clientId: "my-bot", // any stable string
  store: myRedisBackedGrantStore, // optional; see below
});
```

Each person authorises your bot **themselves**, in their own browser, per
account — and revokes it like any other session. `resolve` never blocks: it
answers immediately with a verification URL and a short code while a poll runs
in the background and picks the grant up when they finish.

The default grant store is in memory, so every user re-authorises when your bot
restarts. Supply a `DeviceGrantStore` backed by real storage if that matters.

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

## Capability tiers and `degrade`

`ReplyCapabilities.tier` describes what your platform can draw. The tiers are
cumulative, poorest first:

| tier      | draws                                    | example        |
| --------- | ---------------------------------------- | -------------- |
| `text`    | words only                               | IRC, SMS       |
| `buttons` | cards and buttons; no selects, no modals | simple bridges |
| `rich`    | cards, buttons, select menus, modals     | Discord, Slack |

`degrade(reply, caps)` folds a reply to fit, and it is **the adapter's job, not
the runtime's** — the same runtime process can serve a rich guild and a
text-only bridge, so the fold happens where the capabilities are actually known.
It is idempotent, so calling it twice is harmless.

What folding preserves is always the **instruction**, never a description of the
control that could not be drawn. A select becomes a numbered list plus the
command that picks each row; every button contributes its `textFallback` line.
Buttons past `maxButtons` move into `followUps` rather than being dropped.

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

```ts
if (i.isButton()) {
  const reply = await runtime.handleAction({
    ...ctx,
    actionId: i.customId,
    // A form is not a message — skip sending, and open the modal below.
    reply: {
      update: async () => {},
      finish: async (r) => {
        if (!r.form) await i.editReply(render(r));
      },
    },
  });
  if (reply.form) await i.showModal(buildModal(i.customId, reply.form));
}

if (i.isModalSubmit()) {
  await runtime.handleAction({
    ...ctx,
    actionId: i.customId, // the same string
    values: Object.fromEntries(
      i.fields.fields.map((f) => [f.customId, f.value]),
    ),
  });
}
```

A form is an action mid-conversation, which is why it needs no routing of its
own.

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
// NOTE: `kind` is a `ChatPlatformKind`, which today is just `"discord"`.
// A new platform is a new value on that enum in @pendi/types — one line —
// plus this adapter. Until it is added, this sketch will not typecheck.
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
const watcher = new FocusWatcher((pendiUserId) => clientFor(pendiUserId));

const stop = watcher.register(pendiUserId, message.id, async () => {
  const live = await api.getLiveFocus();
  await message.edit(render(live ? renderFocus(live) : { text: "No timer." }));
});
// …call stop() when the card goes away.
```

The watcher never renders — only your adapter knows which message to edit.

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

## Public API and semver

Everything exported from the package root is public and follows semver: a
breaking change to any of it is a major version.

`createBotRuntime`, `BOT_COMMANDS`, `BOT_COMMAND_DESCRIPTORS`, `BOT_ACTIONS`,
`arg`, `walkArgs`, `encodeAction`, `encodeActionRef`, `decodeAction`, `degrade`,
`MemoryPendingActionStore`, `createHttpTokenBroker`,
`createDeviceAuthTokenBroker`, `FocusWatcher`, `renderFocus`, `runAiTurn`,
`copy`, the time helpers — plus the types `CommandSpec`, `SubcommandSpec`,
`ArgDescriptor`, `Reply`, `BotButton`, `BotCard`, `ReplyCapabilities`,
`ReplyPort`, `BotCtx`, `BotAction`, `TokenBroker`, `LinkResolution`,
`PendingActionStore`, `BotRuntime`, and `ChatPlatformKind`.

Anything reached by a deep import (`@pendi/bot-core/dist/...`) is not public and
will move.

**The button wire format is versioned separately.** `encodeAction` stamps a
version, and `decodeAction` returns `null` for anything it does not recognise —
so a button drawn by an older deploy answers "that button is from an older
Pendi" instead of doing something surprising. Buttons do not survive a major
bump of the format; people press them anyway, which is why the answer is warm.

## The canonical adapter

`apps/discord/bot` in the Pendi repository is the reference implementation and
the largest example of everything above _(lands with the bot)_.

For the linking handshake, the service-auth posture and the live timer's design,
see [`docs/BOT.md`](https://github.com/Altruoso/pendi/blob/main/docs/BOT.md).
