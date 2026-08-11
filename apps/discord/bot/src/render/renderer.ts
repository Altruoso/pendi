// A core `Reply`, drawn as Discord.
//
// This is the whole of the adapter's opinion about what Pendi looks like in a
// chat window, and it is deliberately the only file that holds one. Everything
// upstream — what the answer SAYS, which buttons exist, what they do — belongs
// to `@pendi/bot-core`; everything here is "and this is what that looks like in
// Discord's vocabulary".
//
// Two rules the file is built around:
//
// **`degrade` is called exactly once, here.** The runtime hands back the
// richest reply it can build and does not know what this surface can draw, so
// the fold happens at render time — once, at the top of `renderReply`, on the
// whole tree including its follow-ups. Folding again downstream would be
// harmless (it is idempotent) and would still be a second place that decides
// what Discord can do.
//
// **Nothing ticks.** A focus card's countdown is drawn as a Discord timestamp,
// which the CLIENT renders and re-renders on its own. The alternative — editing
// the message once a second — spends the whole rate limit to say what one
// character already says, and stops the moment the process restarts.

import {
  ButtonStyle,
  ComponentType,
  TextInputStyle,
  type APIActionRowComponent,
  type APIButtonComponent,
  type APIEmbed,
  type APIComponentInMessageActionRow,
  type APIModalInteractionResponseCallbackData,
  type APISelectMenuOption,
  type APIStringSelectComponent,
} from 'discord.js';
import {
  degrade,
  type BotButton,
  type BotCard,
  type PendingActionStore,
  type Reply,
  type ReplyCapabilities,
} from '@pendi/bot-core';
import { chunkText } from './chunk';
import { CHOICE_MENU_ID, customIdFor } from './custom-id';
import {
  DISCORD_LAYOUT,
  DISCORD_LIMITS,
  DISCORD_TEXT_LIMITS,
} from './discord-limits';

/**
 * Clementine, Pendi's default accent, in the sRGB Discord wants.
 *
 * DESIGN.md defines it as `oklch(0.68 0.16 55)`; this is that colour converted,
 * not a hand-picked orange that looks close. One constant, because an embed
 * palette that varies by command is a palette nobody can recognise.
 */
export const CLEMENTINE = 0xe1791b;

/**
 * How many buttons this adapter admits to, which is one row fewer than Discord
 * allows.
 *
 * A message gets five component rows. A select menu, when a reply carries one,
 * takes a whole row to itself — so twenty is the count that fits WHATEVER else
 * the reply turns out to contain. Reserving the row unconditionally costs
 * nothing real (no core reply draws twenty buttons) and removes the only way
 * this renderer could be asked to draw something Discord would reject.
 */
export const MAX_BUTTONS =
  (DISCORD_LAYOUT.actionRows - 1) * DISCORD_LAYOUT.buttonsPerRow;

/** One Discord message, as raw API JSON. */
export interface DiscordMessage {
  content: string;
  embeds: APIEmbed[];
  components: APIActionRowComponent<APIComponentInMessageActionRow>[];
}

export interface RenderedReply {
  /** The message that becomes (or replaces) the interaction's response. */
  primary: DiscordMessage;
  /** Messages sent after it, in order: the rest of a long answer, then the
   *  reply's own follow-ups. They belong to the same answer. */
  followUps: DiscordMessage[];
  /** Present when the reply asked for input rather than said something. A
   *  modal is not a message — the caller opens it instead of sending. */
  modal?: APIModalInteractionResponseCallbackData;
}

/**
 * What this surface can draw.
 *
 * `ephemeral` is a privacy decision rather than a capability one, and the
 * caller has already made it: everywhere but the bot's own DM, because that is
 * the only Discord context with nobody else in it (see `isEphemeral` in
 * discord/interactions.service.ts, which is the one place that question is
 * answered).
 *
 * **`reply.audience` is deliberately not honoured yet, and the omission fails
 * closed.** The core marks a reply `private` (the default and the absent case)
 * or `channel`, and this adapter treats every reply as private — so a handler
 * that meant to answer the room gets an ephemeral message instead. That is the
 * safe direction of the two, and it is currently free: no core command sets
 * `channel`, so nothing is being suppressed. When one does, the change is here
 * and in the relay's target — the flag stops being a property of the CONTEXT
 * and becomes a property of the REPLY (`ephemeral && reply.audience !==
 * 'channel'`), and the follow-up path has to ask the same question per message
 * rather than once per interaction. Until then, deriving it from context alone
 * is honest, and inverting it later must not be a silent default.
 *
 * **This is the one place capabilities are built.** `@pendi/bot-core` is moving
 * the structural limits it currently hard-codes (the custom-id budget, the
 * select-option cap, the card-field cap, the form-field cap, the label length)
 * onto this object as adapter-supplied values with exported `DISCORD_*`
 * defaults; when that lands, they are added here and read from
 * `render/discord-limits.ts`, and nothing else in the app changes.
 */
export function capabilitiesFor(ephemeral: boolean): ReplyCapabilities {
  return {
    tier: 'rich',
    ephemeral,
    edits: true,
    maxButtons: MAX_BUTTONS,
  };
}

/**
 * Fold a reply to what Discord can draw, then draw it.
 *
 * Async because a button whose payload will not fit inline spills to the
 * pending store, and that store is a promise-shaped port.
 *
 * `actionId` is the id of the interaction being answered, and is only needed
 * when the reply might ask for a modal: Discord identifies a modal by the id it
 * was opened with, and the core expects that to be the action it just
 * dispatched, so the submission comes straight back to the same spec.
 */
export async function renderReply(
  reply: Reply,
  caps: ReplyCapabilities,
  store: PendingActionStore,
  actionId?: string,
): Promise<RenderedReply> {
  const folded = degrade(reply, caps);
  const rendered = await renderFolded(folded, store);
  const modal = actionId ? renderModal(folded, actionId) : undefined;
  return modal ? { ...rendered, modal } : rendered;
}

/** Draw an already-folded reply. Internal, so `degrade` stays called once. */
async function renderFolded(
  reply: Reply,
  store: PendingActionStore,
): Promise<RenderedReply> {
  const chunks = chunkText(reply.text);
  const primary: DiscordMessage = {
    content: chunks[0] ?? '',
    embeds: reply.card ? [toEmbed(reply.card)] : [],
    components: await toComponents(reply, store),
  };

  // The rest of a long answer first — it is the same sentence continuing — and
  // only then the follow-ups the core built.
  const followUps: DiscordMessage[] = chunks
    .slice(1)
    .map((content) => ({ content, embeds: [], components: [] }));
  for (const next of reply.followUps ?? []) {
    const rendered = await renderFolded(next, store);
    followUps.push(rendered.primary, ...rendered.followUps);
  }

  return { primary, followUps };
}

/**
 * Build the modal a reply asked for, identified by the action that drew it.
 *
 * The id is the caller's — "the action id you just dispatched" — so the
 * submission routes back to the same spec with no routing of its own. That is
 * why a form needs no action kind: it IS an action, mid-conversation.
 */
export function renderModal(
  reply: Reply,
  actionId: string,
): APIModalInteractionResponseCallbackData | undefined {
  if (!reply.form) return undefined;
  return {
    custom_id: actionId,
    title: clamp(reply.form.title, DISCORD_TEXT_LIMITS.modalTitle),
    components: reply.form.fields.map((field) => ({
      type: ComponentType.ActionRow as const,
      components: [
        {
          type: ComponentType.TextInput as const,
          custom_id: field.key,
          label: clamp(field.label, DISCORD_TEXT_LIMITS.inputLabel),
          // Discord has no numeric input, so a number is a short text box that
          // says what it wants. The owning spec validates the value either way.
          style: TextInputStyle.Short,
          required: field.required !== false,
          ...(field.placeholder || field.kind === 'number'
            ? {
                placeholder: clamp(
                  field.placeholder ?? 'A number',
                  DISCORD_TEXT_LIMITS.inputPlaceholder,
                ),
              }
            : {}),
        },
      ],
    })),
  };
}

// ── Cards ──────────────────────────────────────────────────────────────────

function toEmbed(card: BotCard): APIEmbed {
  return {
    title: clamp(card.title, DISCORD_TEXT_LIMITS.embedTitle),
    ...(card.subtitle
      ? {
          description: clamp(
            card.subtitle,
            DISCORD_TEXT_LIMITS.embedDescription,
          ),
        }
      : {}),
    color: CLEMENTINE,
    ...(card.fields?.length
      ? {
          fields: card.fields.map((f) => ({
            name: clamp(f.label, DISCORD_TEXT_LIMITS.fieldName),
            // Discord rejects an empty field value outright, and a card row
            // with nothing in it is a row that should not have been built —
            // but refusing to draw the whole card over it would be worse.
            value: clamp(
              asTimestamp(f.value) || '—',
              DISCORD_TEXT_LIMITS.fieldValue,
            ),
            inline: true,
          })),
        }
      : {}),
  };
}

const ISO_INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Draw an instant as a Discord timestamp instead of an ISO string.
 *
 * This is what makes a focus card count down without a single edit: `<t:…:R>`
 * is rendered by every Discord client, in the reader's own zone, and keeps
 * ticking long after this process has stopped thinking about them. It also
 * fixes a smaller thing — `2026-08-11T14:32:00.000Z` is not a time anybody
 * reads — and it applies to any card field carrying an instant, so a future
 * card gets the same treatment without a rule naming it.
 */
function asTimestamp(value: string): string {
  if (!ISO_INSTANT.test(value)) return value;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return value;
  const unix = Math.floor(ms / 1000);
  return `<t:${unix}:t> (<t:${unix}:R>)`;
}

// ── Components ─────────────────────────────────────────────────────────────

async function toComponents(
  reply: Reply,
  store: PendingActionStore,
): Promise<APIActionRowComponent<APIComponentInMessageActionRow>[]> {
  const rows: APIActionRowComponent<APIComponentInMessageActionRow>[] = [];

  // The select first: it is the primary choice when a reply has one, and the
  // buttons beside it are secondary verbs.
  if (reply.choices?.options.length) {
    rows.push({
      type: ComponentType.ActionRow,
      components: [await toSelect(reply, store)],
    });
  }

  const buttons: APIButtonComponent[] = [];
  for (const action of reply.actions ?? []) {
    buttons.push(await toButton(action, store));
  }
  for (let i = 0; i < buttons.length; i += DISCORD_LAYOUT.buttonsPerRow) {
    if (rows.length >= DISCORD_LAYOUT.actionRows) break;
    rows.push({
      type: ComponentType.ActionRow,
      components: buttons.slice(i, i + DISCORD_LAYOUT.buttonsPerRow),
    });
  }

  return rows;
}

const STYLES = {
  primary: ButtonStyle.Primary,
  secondary: ButtonStyle.Secondary,
  danger: ButtonStyle.Danger,
} as const;

async function toButton(
  button: BotButton,
  store: PendingActionStore,
): Promise<APIButtonComponent> {
  const label = clamp(button.label, DISCORD_TEXT_LIMITS.buttonLabel);
  // `!== undefined` rather than a truthiness check: the union types the absent
  // side as `never`, which is what lets this narrow to the action branch below.
  if (button.url !== undefined) {
    // A link carries no custom id and never comes back to us, which is what
    // lets the connect button work before there is any session at all.
    return {
      type: ComponentType.Button,
      style: ButtonStyle.Link,
      label,
      url: button.url,
    };
  }
  return {
    type: ComponentType.Button,
    style: STYLES[button.style],
    label,
    custom_id: await customIdFor(button.action, store),
  };
}

async function toSelect(
  reply: Reply,
  store: PendingActionStore,
): Promise<APIStringSelectComponent> {
  const choices = reply.choices;
  if (!choices) throw new Error('toSelect called without choices');
  const options: APISelectMenuOption[] = [];
  for (const option of choices.options) {
    options.push({
      label: clamp(option.label, DISCORD_LIMITS.optionLabel),
      // The row's own action is the VALUE, not the menu's custom id — see
      // custom-id.ts. One menu, many actions, no second routing scheme.
      value: await customIdFor(option.action, store),
      ...(option.description
        ? { description: clamp(option.description, DISCORD_LIMITS.optionLabel) }
        : {}),
    });
  }
  return {
    type: ComponentType.StringSelect,
    custom_id: CHOICE_MENU_ID,
    placeholder: clamp(
      choices.placeholder,
      DISCORD_TEXT_LIMITS.selectPlaceholder,
    ),
    options,
  };
}

/** Trim to a limit with an ellipsis, so a clipped string looks clipped. */
function clamp(value: string, max: number): string {
  const text = value.trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
