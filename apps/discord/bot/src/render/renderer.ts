// A core `Reply`, drawn as Discord — the only file in this adapter holding an
// opinion about what Pendi looks like in a chat window. What the answer SAYS is
// `@pendi/bot-core`'s; this is that in Discord's vocabulary.
//
// Three rules it is built around:
//
// **`degrade` is called exactly once, here** — at the top of `renderReply`, on
// the whole tree including its follow-ups. Folding again downstream would be
// harmless (it is idempotent) and would still be a second place deciding what
// Discord can do.
//
// **Nothing ticks.** A countdown is a Discord timestamp the CLIENT re-renders
// on its own; editing a message once a second spends the whole rate limit to
// say what one character already says, and stops when the process restarts.
//
// **An answer with a card is ONE thing, not two.** Where a card can hold the
// answer's words it holds them — the alternative is not "no embed" but "an
// embed that says half of what is already above it". {@link bodyCard} is the
// one question that decides it.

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
  pagePosition,
  replyCards,
  type AppearanceAccent,
  type BotButton,
  type BotCard,
  type BotCardField,
  type BotCardImage,
  type BotPaging,
  type PendingActionStore,
  type Reply,
  type ReplyCapabilities,
} from '@pendi/bot-core';
import { chunkText, chunkWithHead } from './chunk';
import { CHOICE_MENU_ID, customIdFor } from './custom-id';
import {
  DISCORD_LAYOUT,
  DISCORD_LIMITS,
  DISCORD_TEXT_LIMITS,
  PLATFORM_LIMITS,
} from './discord-limits';

/** Discord's two default embed grounds — what an edge is actually seen against.
 *  **Both, always:** an embed is posted into a CHANNEL and rendered once per
 *  reader in whatever Discord theme THEY chose, so there is no single ground to
 *  tune for and the honest target is the worse of the two. */
export const DISCORD_GROUND = { light: '#F2F3F5', dark: '#2B2D31' } as const;

/** The floor an edge must clear on BOTH of {@link DISCORD_GROUND}. 3:1 is
 *  DESIGN.md's own number for a graphical object, borrowed rather than picked
 *  to spare the values already shipped. Every accent clears it by lightness
 *  alone (the ceiling is ~3.5), so it costs no hue and no chroma. */
export const EDGE_FLOOR = 3;

/**
 * Each `data-accent` preset as an embed edge, in the sRGB Discord wants — the
 * adapter's palette, which is the one place a colour may live and the only
 * place this one CAN be decided, since core hands over a name and cannot know
 * Discord's chrome.
 *
 * **Derived, not chosen.** Each is the `--primary` of the matching
 * `:root[data-accent='…']` block in `@pendi/ui`'s app.css, taken through
 * `@pendi/engine`'s `ensureContrast` to {@link EDGE_FLOOR} against whichever of
 * {@link DISCORD_GROUND} it contrasts with least, then quantised by the same
 * `formatRgba` `@pendi/card-images` uses. `renderer.spec.ts` re-runs that
 * derivation against app.css every run and fails on drift, which is what keeps
 * a hand-transcribed table honest. Keying by `AppearanceAccent` makes a new
 * accent a compile error rather than a silent fallback.
 *
 * **Three of the seven are moved by the floor**: clementine (2.73 on the light
 * ground), honey (2.09), slate (2.30 on the dark ground, where a near-neutral
 * bar otherwise reads as an edge nobody set).
 *
 * **The light family's values, and only those.** app.css lifts five accents for
 * its dark themes, and a lifted colour gains contrast on Discord's dark ground
 * and loses more on its light one — clementine's lift measures 2.01 there,
 * below every value in this table.
 */
export const EMBED_EDGE: Readonly<Record<AppearanceAccent, number>> = {
  clementine: 0xd87109,
  sage: 0x5c8e67,
  terracotta: 0xb95c3a,
  sky: 0x3590bf,
  lavender: 0x8a70b8,
  honey: 0xb1860a,
  slate: 0x707682,
};

/** What an answer with no accent draws. replies.ts: "Absent is not 'no colour'
 *  — it is 'no opinion', and an adapter's own constant answers it." Clementine
 *  is that constant because it is what `DEFAULT_APPEARANCE.accent` resolves to,
 *  so a reply saying nothing and a reply carrying the default draw the same
 *  edge. It is the FLOORED value, not app.css's raw one. */
export const CLEMENTINE = EMBED_EDGE.clementine;

/** The edge for an answer, whether or not it has an opinion about one. */
const edgeFor = (accent?: AppearanceAccent): number =>
  accent ? EMBED_EDGE[accent] : CLEMENTINE;

/** One row fewer than Discord allows. A message gets five component rows and a
 *  select menu takes a whole one, so twenty is the count that fits WHATEVER
 *  else the reply turns out to contain. Reserving the row unconditionally
 *  removes the only way this renderer could be asked to draw something Discord
 *  would reject. */
export const MAX_BUTTONS =
  (DISCORD_LAYOUT.actionRows - 1) * DISCORD_LAYOUT.buttonsPerRow;

/** One Discord message, as raw API JSON. */
export interface DiscordMessage {
  content: string;
  embeds: APIEmbed[];
  components: APIActionRowComponent<APIComponentInMessageActionRow>[];
}

/** What a caller can say about a reply that might ask for a modal. */
export interface RenderOptions {
  /** Set ONLY when a modal can still be opened, and equal to the action id just
   *  dispatched: Discord identifies a modal by the id it was opened with, and
   *  the core expects that id so the submission routes back to the same spec.
   *  Absent means the interaction is already acknowledged. */
  modalId?: string;
  /** One extra line for the folded case, naming the doors that DO work. The
   *  core's fallback says what is being asked for and cannot say how to supply
   *  it here, that being a fact about slash commands. */
  formNote?: string;
}

export interface RenderedReply {
  /** The message that becomes (or replaces) the interaction's response. */
  primary: DiscordMessage;
  /** Sent after it, in order: the rest of a long answer, then the reply's own
   *  follow-ups. They belong to the same answer. */
  followUps: DiscordMessage[];
  /** Present when the reply asked for input rather than said something. A modal
   *  is not a message — the caller OPENS it instead of sending. */
  modal?: APIModalInteractionResponseCallbackData;
}

/**
 * What this surface can draw. **The one place capabilities are built**, and the
 * one place the platform's limits reach the core — omitting `limits` is not
 * neutral, because `degrade` then falls back to the cramped
 * `CONSERVATIVE_LIMITS` and Discord draws ten select rows where twenty-five
 * fit.
 *
 * `ephemeral` is a privacy decision the caller has already made: everywhere but
 * the bot's own DM, the only Discord context with nobody else in it
 * (`isEphemeral`, discord/interactions.service.ts).
 *
 * **NOTE: `reply.audience` is deliberately not honoured yet, and the omission
 * fails closed** — every reply is treated as private, so a handler meaning to
 * answer the room gets an ephemeral message. Free today, since no core command
 * sets `channel`. Honouring it means the flag stops being a property of the
 * CONTEXT and becomes one of the REPLY (`ephemeral && reply.audience !==
 * 'channel'`), asked per message rather than once per interaction.
 *
 * `maxButtons` and `limits.buttons` are different numbers and both correct:
 * `limits.buttons` is Discord's raw 25, and `maxButtons` is this adapter's
 * COMPOSITION of it. The core has no concept of rows, and should not.
 */
export function capabilitiesFor(ephemeral: boolean): ReplyCapabilities {
  return {
    tier: 'rich',
    ephemeral,
    edits: true,
    // The composed number — see above. `degrade` clamps to this.
    maxButtons: MAX_BUTTONS,
    limits: PLATFORM_LIMITS,
  };
}

/** Fold a reply to what Discord can draw, then draw it. Async because a button
 *  whose payload will not fit inline spills to the pending store, which is a
 *  promise-shaped port. */
export async function renderReply(
  reply: Reply,
  caps: ReplyCapabilities,
  store: PendingActionStore,
  opts: RenderOptions = {},
): Promise<RenderedReply> {
  let folded = degrade(reply, caps);

  if (folded.form && !opts.modalId) {
    // Folded by the CORE's own `degrade`, so the sentence is byte-for-byte the
    // one every text-only surface shows and the two cannot drift. On a reply
    // carrying nothing BUT text and form: handing over the whole thing would
    // fold away a select Discord draws perfectly well.
    const asWords = degrade(
      { text: folded.text, form: folded.form },
      { ...caps, tier: 'buttons' },
    );
    folded = { ...folded, text: asWords.text, form: undefined };
    if (opts.formNote) folded.text = `${folded.text}\n${opts.formNote}`;
  }

  const rendered = await renderFolded(folded, store);
  const modal = opts.modalId ? renderModal(folded, opts.modalId) : undefined;
  return modal ? { ...rendered, modal } : rendered;
}

/** Discord's small-text markdown, for a line that is a footnote to a message
 *  rather than part of it. The embed equivalent is an embed's `footer`. */
const SUBTEXT = '-# ';

/** Draw an already-folded reply. Internal, so `degrade` stays called once.
 *  `continuation` marks a reply that is the TAIL of an answer rather than the
 *  start of one, which is what tells {@link bodyCard} its text is a lead-in. */
async function renderFolded(
  reply: Reply,
  store: PendingActionStore,
  continuation = false,
): Promise<RenderedReply> {
  // `replyCards`, never `reply.card`: the second draws row one of a ten-row
  // list and calls it a playlist.
  const cards = replyCards(reply);
  const absorbing = bodyCard(cards, continuation);
  const paging = turnable(reply.paging);
  // Core's sentence, not ours: a copy written here is a second author of a
  // user-facing string, free to drift.
  const position = paging ? pagePosition(paging) : undefined;

  // Where the answer's words go: inside the card that can hold them, or in the
  // message's own content — and in that case, with no embed to carry the page
  // position, the first message cuts short by exactly the line appended below.
  let content = '';
  let rest: string[];
  let body: string | undefined;
  if (absorbing) {
    const fold = foldInto(absorbing, reply.text);
    body = fold.body;
    rest = fold.rest;
  } else if (position && cards.length === 0) {
    const split = chunkWithHead(
      reply.text,
      Math.max(
        1,
        DISCORD_TEXT_LIMITS.message - SUBTEXT.length - position.length - 1,
      ),
    );
    content = split.head;
    rest = split.rest;
  } else {
    const chunks = chunkText(reply.text);
    content = chunks[0] ?? '';
    rest = chunks.slice(1);
  }

  // Every follow-up carries the parent's accent (replies.ts inherits it when it
  // folds) and this recurses over them, so one answer's messages agree without
  // this line reaching across them.
  const embeds = cards.map((card, i) =>
    toEmbed(card, i === 0 ? body : undefined, reply.accent),
  );

  // Discord counts every embed on a message against ONE budget and refuses the
  // whole message over it, so rows are dealt into as many messages as they
  // need. The position's characters are held back from the first, because it is
  // attached below — after the deal, and so too late to be counted by it.
  const messages = packEmbeds(embeds, position ? position.length : 0);

  // Where you are, said once and quietly — Discord draws an embed footer small
  // and grey, the exact weight this line wants.
  //
  // On the FIRST message, and specifically not on the last embed of the whole
  // answer: only the first message carries components, so a footer travelling
  // with the final row leaves one message holding Previous and Next with no
  // idea where they lead, and another ending "Page 2 of 4" with nothing to act
  // on. With no embed to hold it, subtext markdown says the same line.
  if (position) {
    const first = messages[0];
    const last = first?.[first.length - 1];
    if (last) {
      last.footer = { text: clamp(position, DISCORD_TEXT_LIMITS.footerText) };
    } else {
      const line = `${SUBTEXT}${position}`;
      content = content ? `${content}\n${line}` : line;
    }
  }

  const primary: DiscordMessage = {
    content,
    embeds: messages[0] ?? [],
    components: await toComponents(reply, store),
  };

  // The rest of a long answer first — the same sentence continuing — then the
  // rows that did not fit, then the core's own follow-ups.
  const followUps: DiscordMessage[] = rest.map((text) => ({
    content: text,
    embeds: [],
    components: [],
  }));
  for (const spilled of messages.slice(1)) {
    followUps.push({ content: '', embeds: spilled, components: [] });
  }
  for (const next of reply.followUps ?? []) {
    const rendered = await renderFolded(next, store, true);
    followUps.push(rendered.primary, ...rendered.followUps);
  }

  return { primary, followUps };
}

/** Build the modal a reply asked for. The id is the caller's — the action id it
 *  just dispatched — so the submission routes back to the same spec with no
 *  routing of its own: a form IS an action, mid-conversation. */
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
          // says what it wants. The owning spec validates it either way.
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

/** What separates a card's own line from the answer's words below it. */
const GAP = '\n\n';

/** The one mark this file makes when something has been cut short. */
const ELLIPSIS = '…';

/**
 * The card that takes `reply.text` as its body, or nothing when the text stays
 * in the message. Three questions, each ruling out a different way of
 * captioning the wrong thing.
 *
 * **Is this reply a CONTINUATION?** A follow-up's text is connective by
 * construction — `degrade` builds a card overflow as `{ text: "…and more:",
 * card }` — so folding it in makes a lead-in the last line inside the answer's
 * final embed, promising rows that are not coming. Asked about the reply's
 * POSITION, which is what actually makes the text connective.
 *
 * **One card, or several?** With several the text is the sentence over the
 * whole list, and folding it into the first row captions one title with the
 * list's own summary.
 *
 * **Is that one card a ROW?** The card STATES it (`role: "entry"`), and no
 * proxy for it survives the day the list gets short — `image.prominence` is
 * true of a list whose rows carry posters and silently false of one whose rows
 * do not, which a carousel turns from a rare failure into the ordinary case.
 */
function bodyCard(
  cards: BotCard[],
  continuation: boolean,
): BotCard | undefined {
  if (continuation || cards.length !== 1) return undefined;
  const only = cards[0];
  return only.role === 'entry' ? undefined : only;
}

/**
 * Cut `text` so the card's line and as much of it as fits share one
 * description, reporting what has to continue as messages after it.
 *
 * The two ceilings genuinely differ — 4096 in a description, 2000 in a message
 * — so a long answer keeps its shape rather than falling back to bare text the
 * moment it crosses a line. The room reserved for the subtitle is computed
 * before {@link descriptionFor} may drop it as a repeat; spending slightly less
 * of the description than was available is invisible.
 */
function foldInto(
  card: BotCard,
  text: string,
): { body: string; rest: string[] } {
  const lead = card.subtitle?.trim() ?? '';
  const room = Math.max(
    1,
    DISCORD_TEXT_LIMITS.embedDescription -
      (lead ? lead.length + GAP.length : 0),
  );
  const { head, rest } = chunkWithHead(
    withoutRepeatedTitle(text, card.title),
    room,
  );
  return { body: head, rest };
}

/**
 * Drop the body's first line when it is the card's title over again — folded,
 * the two stack into a title with an identical line directly underneath.
 *
 * **Exact line-equality after trimming, and nothing looser.** Partial overlap
 * must survive: "Focusing" over a body reading "Focusing — 12 min left" carries
 * a number the title does not. Only a line saying precisely what the title says
 * has nothing left to lose, which keeps this a fact about SHAPE rather than
 * about any one command.
 */
function withoutRepeatedTitle(text: string, title: string): string {
  const heading = title.trim();
  // Lossless only while the title survives intact, and {@link toEmbed} clamps
  // it: past the embed ceiling the title draws short, so dropping the body line
  // that said the whole thing takes the missing tail with it. Better a repeat
  // than a hole.
  if (heading.length > DISCORD_TEXT_LIMITS.embedTitle) return text;
  const newline = text.indexOf('\n');
  const first = (newline === -1 ? text : text.slice(0, newline)).trim();
  if (!first || first !== heading) return text;
  return newline === -1 ? '' : text.slice(newline + 1).trimStart();
}

/** A card's line and the answer's words, without saying either twice. A card
 *  re-says the answer in a shape that scans, so a short reply and its own card
 *  subtitle routinely ARE the same sentence ("Focusing — 12 min left" over "12
 *  min left"): where one string contains the other, the longer carries both. */
function descriptionFor(card: BotCard, body?: string): string | undefined {
  const lead = card.subtitle?.trim() ?? '';
  const tail = body?.trim() ?? '';
  if (!lead && !tail) return undefined;
  const joined = !lead
    ? tail
    : !tail
      ? lead
      : tail.includes(lead)
        ? tail
        : lead.includes(tail)
          ? lead
          : `${lead}${GAP}${tail}`;
  return clamp(joined, DISCORD_TEXT_LIMITS.embedDescription);
}

/** Where a picture goes. Discord happens to have exactly the two slots the core
 *  models: `thumbnail` small and right-aligned, `image` full width.
 *
 *  **`alt` is dropped, for want of a field**: a Discord embed image carries no
 *  alternative text at all. The tiers that print the URL instead
 *  (`cardToLines`) are where it earns its keep. */
function imageFor(image: BotCardImage): Pick<APIEmbed, 'thumbnail' | 'image'> {
  return image.prominence === 'hero'
    ? { image: { url: image.url } }
    : { thumbnail: { url: image.url } };
}

/**
 * Whether a row reads better beside its neighbours than on a line of its own.
 *
 * **Neither the source nor the markup is what to measure** — what matters is
 * what Discord DRAWS, and for an instant the three numbers are unrelated:
 * `2026-08-11T14:32:00.000Z` is 24 characters, becomes 35 of `<t:…>` markup,
 * and renders as about 20. So an instant is recognised by IDENTITY —
 * {@link asTimestamp} changing the string is the same test that decided to
 * expand it. Measuring the source makes this a coincidence: a numeric offset
 * (`…+05:30`, 29 characters) draws identical markup and falls full width.
 *
 * The label is still measured plainly: a long one breaks the column however
 * short its value is.
 */
function toField(f: BotCardField) {
  const drawn = asTimestamp(f.value);
  const isInstant = drawn !== f.value;
  return {
    name: clamp(f.label, DISCORD_TEXT_LIMITS.fieldName),
    // Discord rejects an empty field value outright, and refusing to draw the
    // whole card over one row is worse than a dash.
    value: clamp(drawn || '—', DISCORD_TEXT_LIMITS.fieldValue),
    inline:
      f.label.trim().length <= DISCORD_LAYOUT.inlineFieldChars &&
      (isInstant || f.value.trim().length <= DISCORD_LAYOUT.inlineFieldChars),
  };
}

/** Every character Discord counts against a message's embed budget. */
function embedSize(embed: APIEmbed): number {
  return (
    (embed.title?.length ?? 0) +
    (embed.description?.length ?? 0) +
    (embed.footer?.text.length ?? 0) +
    (embed.fields ?? []).reduce((n, f) => n + f.name.length + f.value.length, 0)
  );
}

/** Clip a card Discord would reject even alone on a message. Reachable only
 *  through rows — a title and description cap out around 4400, but twenty-five
 *  fields clamped to Discord's own 256 and 1024 is 32000. Rows go from the end
 *  until it fits, and dropping all of them always fits, so this terminates. */
function trimToTotal(
  embed: APIEmbed,
  cap: number = DISCORD_TEXT_LIMITS.embedTotal,
): APIEmbed {
  if (embedSize(embed) <= cap) return embed;
  const fields = [...(embed.fields ?? [])];
  const trimmed: APIEmbed = { ...embed, fields };
  // One character held back for the mark below, so adding it cannot put the
  // card back over the cap it was just brought under.
  const room = cap - ELLIPSIS.length;
  while (fields.length > 0 && embedSize(trimmed) > room) fields.pop();
  // A reader who cannot see that rows went is a reader who thinks they are
  // looking at the whole card. A convention rather than a sentence: what to SAY
  // about a truncated answer is core's to write, not this adapter's.
  const last = fields[fields.length - 1];
  if (last) {
    fields[fields.length - 1] = { ...last, value: `${last.value}${ELLIPSIS}` };
  }
  if (fields.length === 0) delete trimmed.fields;
  return trimmed;
}

/** Deal the embeds into messages none of which Discord will refuse. The
 *  aggregate cap is a property of the MESSAGE: ten rows of four hundred
 *  characters is fine, ten of six hundred is over, and over means a 400 that
 *  shows the person nothing. Overflow moves to a follow-up rather than being
 *  dropped, as `degrade` already does one level up. */
function packEmbeds(embeds: APIEmbed[], firstReserve = 0): APIEmbed[][] {
  const messages: APIEmbed[][] = [];
  let current: APIEmbed[] = [];
  let used = 0;
  // The first message pays for the position footer, attached after this runs;
  // every message after it gets the whole budget.
  let budget = Math.max(1, DISCORD_TEXT_LIMITS.embedTotal - firstReserve);
  for (const raw of embeds) {
    // Trimmed against the smallest cap this embed could face — alone on the
    // first message. One starting a later message meets the full budget, which
    // is never tighter than what it was cut for.
    const first = messages.length === 0 && current.length === 0;
    const embed = trimToTotal(
      raw,
      first ? budget : DISCORD_TEXT_LIMITS.embedTotal,
    );
    const size = embedSize(embed);
    const full =
      used + size > budget || current.length >= PLATFORM_LIMITS.cards;
    if (current.length > 0 && full) {
      messages.push(current);
      current = [];
      used = 0;
      budget = DISCORD_TEXT_LIMITS.embedTotal;
    }
    current.push(embed);
    used += size;
  }
  if (current.length > 0) messages.push(current);
  return messages;
}

/** One card as one embed. `body` is the reply's text, for the card that takes
 *  it ({@link bodyCard}). `accent` is the ANSWER's, not the card's — a fact
 *  about the person, so every row of one answer draws the same edge. */
function toEmbed(
  card: BotCard,
  body?: string,
  accent?: AppearanceAccent,
): APIEmbed {
  const description = descriptionFor(card, body);
  return {
    title: clamp(card.title, DISCORD_TEXT_LIMITS.embedTitle),
    // A place to GO, on the title. Anything with a verb in it is a button.
    ...(card.url ? { url: card.url } : {}),
    ...(description ? { description } : {}),
    color: edgeFor(accent),
    ...(card.image ? imageFor(card.image) : {}),
    ...(card.fields?.length ? { fields: card.fields.map(toField) } : {}),
  };
}

const ISO_INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Draw an instant as a Discord timestamp instead of an ISO string. This is
 *  what makes a focus card count down without a single edit: `<t:…:R>` is
 *  rendered by every Discord CLIENT, in the reader's own zone, and keeps
 *  ticking after this process has stopped thinking about it. Applies to any
 *  card field carrying an instant, so a future card gets it for free. */
function asTimestamp(value: string): string {
  if (!ISO_INSTANT.test(value)) return value;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return value;
  const unix = Math.floor(ms / 1000);
  return `<t:${unix}:t> (<t:${unix}:R>)`;
}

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

  const actions: APIButtonComponent[] = [];
  for (const action of reply.actions ?? []) {
    actions.push(await toButton(action, store));
  }
  const controls = await pageControls(reply.paging, store);

  // Page controls go LAST and are never what gets cut. `degrade` has already
  // held `PAGE_CONTROL_SLOTS` back out of `maxButtons`, so these two fit in
  // room nobody else was given. The slice below is a guard against caps
  // composed wrongly upstream, not a policy: it decides WHICH buttons a message
  // over budget loses, and the answer is never the navigation — a missing verb
  // is an inconvenience, a missing "next" is a list with no end.
  const capacity =
    (DISCORD_LAYOUT.actionRows - rows.length) * DISCORD_LAYOUT.buttonsPerRow;
  const room = Math.max(0, capacity - controls.length);

  for (const row of packRows(actions.slice(0, room), controls)) {
    rows.push({ type: ComponentType.ActionRow, components: row });
  }

  return rows;
}

/**
 * Deal the buttons into rows, keeping the page controls together on one.
 *
 * Previous and Next are a PAIR, and **Discord breaks a row every five buttons**
 * wherever that falls: four actions beside two controls draws Previous marooned
 * at the end of row one and Next alone underneath. So when the controls would
 * straddle the break, they take a fresh row.
 *
 * **This costs no capacity.** The caller has already held `controls.length`
 * back out of `room`, so the fullest case leaves exactly that many free in the
 * final row and the controls join it; the jump fires only mid-range, where a
 * row is going spare anyway.
 */
function packRows(
  actions: APIButtonComponent[],
  controls: APIButtonComponent[],
): APIButtonComponent[][] {
  const rows: APIButtonComponent[][] = [];
  for (let i = 0; i < actions.length; i += DISCORD_LAYOUT.buttonsPerRow) {
    rows.push(actions.slice(i, i + DISCORD_LAYOUT.buttonsPerRow));
  }
  if (controls.length === 0) return rows;
  const last = rows[rows.length - 1];
  if (last && last.length + controls.length <= DISCORD_LAYOUT.buttonsPerRow) {
    last.push(...controls);
  } else {
    rows.push([...controls]);
  }
  return rows;
}

/** The paging this adapter can honestly offer. ONE gate for both halves — the
 *  buttons AND the line saying where you are — because neither is honest
 *  without the other: an empty cursor encodes to an id `decodeAction` refuses,
 *  so the buttons are dead the moment they are drawn, and withholding only
 *  those leaves "page 2 of 5" over no way to reach page 3. `degrade` sanitises
 *  the numbers but cannot judge a cursor only its minter understands. */
function turnable(paging: BotPaging | undefined): BotPaging | undefined {
  return paging?.cursor.trim() ? paging : undefined;
}

/**
 * Previous and Next, drawn only where there is a page to reach.
 *
 * **Bounded, not disabled.** DESIGN.md removes chrome with nothing to do, and a
 * disabled button still needs a `custom_id`: the only honest one for "previous"
 * on page 1 encodes page 0, which `decodeAction` refuses outright, so the
 * message answers "that button is from an older Pendi" about a button it drew a
 * second ago. Encoding page 1 and calling it previous is a lie on the wire.
 */
async function pageControls(
  raw: BotPaging | undefined,
  store: PendingActionStore,
): Promise<APIButtonComponent[]> {
  const paging = turnable(raw);
  if (!paging) return [];
  const buttons: APIButtonComponent[] = [];
  if (paging.page > 1) {
    buttons.push(await pageButton('Previous', paging, paging.page - 1, store));
  }
  if (paging.page < paging.pageCount) {
    buttons.push(await pageButton('Next', paging, paging.page + 1, store));
  }
  return buttons;
}

/** One page turn, encoded through the same wrapper as every other action —
 *  including its spill to the pending store when the cursor is too big. */
async function pageButton(
  label: string,
  paging: BotPaging,
  page: number,
  store: PendingActionStore,
): Promise<APIButtonComponent> {
  return {
    type: ComponentType.Button,
    // Secondary: turning a page is movement, not the thing the message is
    // asking you to do.
    style: ButtonStyle.Secondary,
    label,
    custom_id: await customIdFor(
      { kind: 'page.turn', cursor: paging.cursor, page },
      store,
    ),
  };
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
        ? {
            description: clamp(
              option.description,
              DISCORD_LIMITS.optionDescription,
            ),
          }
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
  return text.length > max
    ? `${text.slice(0, max - ELLIPSIS.length)}${ELLIPSIS}`
    : text;
}
