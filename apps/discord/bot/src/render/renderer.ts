// A core `Reply`, drawn as Discord.
//
// This is the whole of the adapter's opinion about what Pendi looks like in a
// chat window, and it is deliberately the only file that holds one. Everything
// upstream — what the answer SAYS, which buttons exist, what they do — belongs
// to `@pendi/bot-core`; everything here is "and this is what that looks like in
// Discord's vocabulary".
//
// Three rules the file is built around:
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
//
// **An answer with a card is ONE thing, not two.** This file used to put
// `reply.text` in the message content and the card in an embed beside it, which
// is how `/day` came to print its whole schedule as bare text with a small box
// underneath repeating the date and adding a line. Where a card can hold the
// answer's words, it holds them — see {@link bodyCard} for the one question
// that decides it, and note that the alternative is not "no embed" but "an
// embed that says half of what is already above it".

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

/**
 * Discord's two default embed grounds, which is what an edge is actually seen
 * against.
 *
 * Both of them, always — and this is the fact the whole palette turns on. An
 * embed is posted into a CHANNEL, so it is rendered once per reader in whatever
 * Discord theme that reader chose. The minter's Pendi theme is not the reader's
 * Discord theme and does not predict it, so there is no single ground to tune
 * for and the honest target is the WORSE of the two.
 */
export const DISCORD_GROUND = { light: '#F2F3F5', dark: '#2B2D31' } as const;

/**
 * The floor an edge must clear on BOTH of {@link DISCORD_GROUND}.
 *
 * 3:1 is DESIGN.md's own number for a graphical object, borrowed rather than
 * invented — the alternative was picking a threshold that happened to spare the
 * values already shipped, which is a rule fitted to its answer and would not
 * survive the next accent. Every accent can clear it on both grounds by
 * lightness alone (the ceiling is ~3.5), so it costs no hue and no chroma.
 */
export const EDGE_FLOOR = 3;

/**
 * Each `data-accent` preset as an embed edge, in the sRGB Discord wants.
 *
 * **This is the adapter's palette, which is where a colour is allowed to
 * live** — and, more than that, the only place it CAN be decided: replies.ts
 * has core hand over a NAME because "each adapter maps that name into its own
 * palette", and Discord's chrome is the one thing core cannot know. Legibility
 * against that chrome is therefore this file's question to answer, not a
 * question it may pass along.
 *
 * **These are derived, not chosen.** Each is the `--primary` of the matching
 * `:root[data-accent='…']` block in `@pendi/ui`'s app.css, taken through
 * `@pendi/engine`'s `ensureContrast` to {@link EDGE_FLOOR} against whichever of
 * {@link DISCORD_GROUND} it contrasts with least, then quantised by the same
 * `formatRgba` that `@pendi/card-images` resolves a card's own colours with.
 * `renderer.spec.ts` re-runs that derivation against app.css on every test run
 * and fails on any drift, which is what keeps this table honest — app-css-tokens.ts
 * calls transcribing these by hand "a manual CASCADE EVALUATION, which is
 * exactly the kind of thing a person gets right once and never again", and it
 * is right. Keying the record by `AppearanceAccent` makes a new accent a
 * compile error here rather than a silent fallback.
 *
 * **Three of the seven are moved by the floor**: clementine (2.73 on the light
 * ground), honey (2.09) and slate (2.30 on the dark ground, where a
 * near-neutral bar otherwise reads as an edge nobody set). The other four
 * already cleared it and are untouched.
 *
 * **The light family's values, and only those.** app.css lifts five accents for
 * its dark themes, and carrying that lift here would make every one of them
 * WORSE by this measure, not better: a lifted colour gains contrast on
 * Discord's dark ground and loses more on its light one. Clementine's lift
 * measures 2.01 against the light ground, below every value in this table.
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

/**
 * What an answer with no accent on it draws.
 *
 * replies.ts: "Absent is not 'no colour' — it is 'no opinion', and an adapter's
 * own constant answers it." Clementine is that constant because it is what
 * `DEFAULT_APPEARANCE.accent` resolves to, so a reply that says nothing and a
 * reply carrying the default draw the same edge.
 *
 * It is no longer `0xe1791b`, which is what this file drew from the day it was
 * written until the floor above was applied to it. That value is app.css's
 * clementine exactly, and it measures 2.73:1 against Discord's light ground —
 * legible, but under the bar the other six are now held to, and keeping one
 * value out of the rule because it shipped first is how a palette acquires
 * exceptions nobody can restate later.
 */
export const CLEMENTINE = EMBED_EDGE.clementine;

/** The edge for an answer, whether or not it has an opinion about one. */
const edgeFor = (accent?: AppearanceAccent): number =>
  accent ? EMBED_EDGE[accent] : CLEMENTINE;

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

/** What a caller can say about a reply that might ask for a modal. */
export interface RenderOptions {
  /**
   * Set ONLY when a modal can still be opened, and equal to the action id just
   * dispatched — Discord identifies a modal by the id it was opened with, and
   * the core expects that id so the submission routes back to the same spec.
   * Absent means the interaction is already acknowledged, so the form is folded
   * into words instead.
   */
  modalId?: string;
  /**
   * One extra line for the folded case, naming the doors that DO work.
   *
   * The core's fallback says what is being asked for; it cannot say how to
   * supply it on this platform, because that is a fact about slash commands.
   * Supplied by whoever knows which command is being answered.
   */
  formNote?: string;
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
 * **This is the one place capabilities are built**, and the one place the
 * platform's limits are handed to the core. Omitting `limits` is not neutral:
 * `degrade` then falls back to `CONSERVATIVE_LIMITS`, a deliberately cramped
 * floor meant for a caller holding no platform at all, and Discord would draw
 * ten select rows where twenty-five fit.
 *
 * `maxButtons` and `limits.buttons` are deliberately different numbers and both
 * are correct. `limits.buttons` is Discord's raw ceiling — 25, five rows of
 * five — and the core keeps it as the honest platform fact. `maxButtons` is
 * this adapter's COMPOSITION of it: a select menu, when a reply carries one,
 * takes a whole row, so twenty is the count that fits whatever else the reply
 * turns out to contain. The core has no concept of rows, and should not; that
 * arithmetic belongs to whoever draws them.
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

/**
 * Fold a reply to what Discord can draw, then draw it.
 *
 * Async because a button whose payload will not fit inline spills to the
 * pending store, and that store is a promise-shaped port.
 *
 * See {@link RenderOptions} for the two things a caller can say about a form.
 */
export async function renderReply(
  reply: Reply,
  caps: ReplyCapabilities,
  store: PendingActionStore,
  opts: RenderOptions = {},
): Promise<RenderedReply> {
  let folded = degrade(reply, caps);

  if (folded.form && !opts.modalId) {
    // A form nobody can open has to become words, or the person is asked a
    // question with nothing to answer it in. The fold is done by the CORE's own
    // `degrade`, on a reply carrying nothing but the text and the form, at the
    // tier that has no modals — so the sentence is byte-for-byte the one every
    // text-only surface already shows, and the two cannot drift into two
    // different phrasings of the same ask. Handing it the whole reply instead
    // would also fold away a select menu that Discord can draw perfectly well.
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

/**
 * Draw an already-folded reply. Internal, so `degrade` stays called once.
 *
 * `continuation` marks a reply that is the TAIL of an answer rather than the
 * start of one — set only where this recurses over `followUps` below. It is
 * what tells {@link bodyCard} that this reply's text is a lead-in.
 */
async function renderFolded(
  reply: Reply,
  store: PendingActionStore,
  continuation = false,
): Promise<RenderedReply> {
  // `replyCards`, never `reply.card`: the second one draws row one of a ten-row
  // list and calls it a playlist.
  const cards = replyCards(reply);
  const absorbing = bodyCard(cards, continuation);
  const paging = turnable(reply.paging);
  // Core's sentence, not ours. The text tier prints this same half beside the
  // command that turns the page, and a copy written here would be a second
  // author of it — free to drift, so that the same list describes itself two
  // ways on two surfaces. The syntax half stays core's too (`textFallback`);
  // buttons make it unnecessary here.
  const position = paging ? pagePosition(paging) : undefined;

  // Where the answer's words go. Either inside the card that can hold them, or
  // in the message's own content — and in that second case, when there is no
  // embed to carry the page position, the first message cuts short by exactly
  // the length of the line about to be appended to it.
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
  // folds), and this recurses over them, so one answer's messages agree without
  // this line having to reach across them.
  const embeds = cards.map((card, i) =>
    toEmbed(card, i === 0 ? body : undefined, reply.accent),
  );

  // Discord counts every embed on a message against one budget and refuses the
  // whole message over it, so the rows are dealt into as many messages as they
  // need. Nearly always exactly one. The position's characters are held back
  // from the first message here, because it is attached below — after the deal,
  // and so too late to be counted by it.
  const messages = packEmbeds(embeds, position ? position.length : 0);

  // Where you are, said once and quietly. Discord draws an embed footer small
  // and grey, which is the exact weight this line wants.
  //
  // It goes on the FIRST message, and specifically not on the last embed of the
  // whole answer: only the first message carries components, so a footer that
  // travelled with the final row would leave one message holding Previous and
  // Next with no idea where they lead, and another ending "Page 2 of 4" with
  // nothing to act on. Attaching before the deal did exactly that as soon as
  // the rows were wordy enough to need two messages. With no embed to hold it,
  // the message's own subtext markdown is the same line in the same voice.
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

  // The rest of a long answer first — it is the same sentence continuing — then
  // the rows that did not fit beside the others, and only then the follow-ups
  // the core built.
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

/** What separates a card's own line from the answer's words below it. */
const GAP = '\n\n';

/** The one mark this file makes when something has been cut short. */
const ELLIPSIS = '…';

/**
 * The card that takes `reply.text` as its body, or nothing when the text stays
 * in the message.
 *
 * Three questions, each ruling out a different way of captioning the wrong
 * thing.
 *
 * **Is this reply a CONTINUATION?** A follow-up's text is connective by
 * construction: `degrade` builds a card overflow as `{ text: "…and more:", card
 * }`, so ANY tail of exactly one card arrives here — imageless ones included,
 * which is most of them (to-dos, trackers, day rows). Folded in, that lead-in
 * becomes the last line inside the final embed of the answer, promising rows
 * that are not coming. The question is therefore asked about the reply's
 * POSITION, which is what actually makes the text connective, rather than
 * inferred from a card field that has no opinion about it.
 *
 * **One card, or several?** With several, the text is not any one card's body —
 * it is the sentence over the whole list ("Three things you're watching"), and
 * folding it into the first row would caption one title with the list's own
 * summary. It stays as content, above the embeds, which is where a heading goes.
 *
 * **Is that one card a ROW?** The card says so itself. `role: "entry"` means it
 * is one item in a list, so `reply.text` is the heading OVER it — "In your
 * playlist:" — and folding that in would tell the reader that Frieren is called
 * "In your playlist". Absent means `answer`: the card IS the reply, its words
 * are its own, and they belong inside it. This is about a PRIMARY reply; a row
 * arriving in a tail is already covered above.
 *
 * That question used to be answered by a proxy — `image.prominence === "inset"`
 * — which is true of a list whose rows carry posters and silently false of one
 * whose rows do not. A carousel turns that rare failure into the ordinary case:
 * every page IS a single row, so a page holding one posterless title absorbed
 * the whole list's heading as its own blurb. No proxy survives the day the list
 * gets short, so the role is now a fact the card STATES, and `prominence` goes
 * back to meaning only how much room the picture claims.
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
 * description, and report what has to continue as messages after it.
 *
 * The two ceilings are genuinely different — 4096 in a description, 2000 in a
 * message — so a long answer keeps its shape instead of falling back to the
 * bare-text layout the moment it crosses a line. The alternative, "too long to
 * fold, so print it all as content", would hand `/day` exactly the terminal look
 * this file exists to remove, and only on the fullest days.
 *
 * The room reserved for the subtitle is computed before {@link descriptionFor} may
 * decide to drop it as a repeat; spending slightly less of the description than
 * was available is invisible, and the arithmetic stays a straight line.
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
 * Drop the body's first line when it is the card's title over again.
 *
 * A card re-says the answer, so a handler that writes a heading into `text` AND
 * the same heading onto the card has written that string twice. Beside each
 * other those were two boxes saying one thing, which is the complaint this file
 * answers; folded, they stack into a title with an identical line directly
 * underneath. The duplication has to be removed, not relocated.
 *
 * **Exact line-equality, after trimming, and nothing looser.** Partial overlap
 * must survive: the focus card is titled "Focusing" over a body reading
 * "Focusing — 12 min left", and the body carries a number the title does not.
 * Only a line saying precisely what the title says has nothing left to lose,
 * which also keeps this a fact about SHAPE rather than about any one command —
 * it holds for whatever the card's title turns out to be.
 */
function withoutRepeatedTitle(text: string, title: string): string {
  const heading = title.trim();
  // Lossless only while the title survives intact, and {@link toEmbed} clamps
  // it. Past the embed ceiling the title is drawn short, so dropping the body
  // line that said the whole thing would take the missing tail with it and
  // those characters would appear nowhere at all. Better a repeat than a hole.
  if (heading.length > DISCORD_TEXT_LIMITS.embedTitle) return text;
  const newline = text.indexOf('\n');
  const first = (newline === -1 ? text : text.slice(0, newline)).trim();
  if (!first || first !== heading) return text;
  return newline === -1 ? '' : text.slice(newline + 1).trimStart();
}

/**
 * A card's line and the answer's words, without saying either of them twice.
 *
 * The containment test is exact rather than fuzzy, and it earns its place: a
 * card is meant to re-say the answer in a shape that scans, so a short reply and
 * its own card subtitle routinely ARE the same sentence — the focus card says
 * "Focusing — 12 min left" and the card's line says "12 min left". Drawn
 * literally that is the repetition this whole change is about, one line further
 * down. When one string already contains the other, the longer one carries both.
 */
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

/**
 * Where a picture goes, from how much room it asked for.
 *
 * `inset` and `hero` are a decision about how much of the card an image claims,
 * and Discord happens to have exactly those two slots: `thumbnail` is small and
 * right-aligned, so a list of them still scans as a list, and `image` is full
 * width — one thing, shown properly.
 *
 * `alt` has nowhere to go: Discord's embed image carries no alternative text at
 * all. It is not dropped for want of a place so much as for want of a field,
 * and the tiers that print the URL instead (`cardToLines`) are where it earns
 * its keep.
 */
function imageFor(image: BotCardImage): Pick<APIEmbed, 'thumbnail' | 'image'> {
  return image.prominence === 'hero'
    ? { image: { url: image.url } }
    : { thumbnail: { url: image.url } };
}

/**
 * Whether a row reads better beside its neighbours than on a line of its own.
 *
 * Neither the source nor the markup is the thing to measure — what matters is
 * what Discord DRAWS, and for an instant those three numbers have nothing to do
 * with each other. `2026-08-11T14:32:00.000Z` is 24 characters, becomes 35 of
 * `<t:…>` markup, and renders as about 20. So an instant is recognised by
 * IDENTITY: {@link asTimestamp} changing the string is the same test that
 * decided to expand it, and every instant it expands renders to roughly the
 * same short line whatever the source spelled. Measuring the source instead
 * made this a coincidence — a numeric offset (`…+05:30`, 29 characters) drew
 * identical markup and fell full width, and trimming `inlineFieldChars` for
 * layout reasons would have quietly taken every timestamp with it.
 *
 * The label is still measured plainly: a long one breaks the column no matter
 * how short its value is.
 */
function toField(f: BotCardField) {
  const drawn = asTimestamp(f.value);
  const isInstant = drawn !== f.value;
  return {
    name: clamp(f.label, DISCORD_TEXT_LIMITS.fieldName),
    // Discord rejects an empty field value outright, and a card row with
    // nothing in it is a row that should not have been built — but refusing to
    // draw the whole card over it would be worse.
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

/**
 * Clip a card that would be rejected even alone on a message.
 *
 * Reachable only through rows: a title and a description together cap out
 * around 4400, but `cardFields` allows twenty-five of them and each is clamped
 * to Discord's own 256 and 1024, which is 32000 before anything unusual has
 * happened. Rows go from the end until it fits, and dropping all of them always
 * fits, so this terminates. A clipped card is still a card; the alternative is a
 * message Discord refuses, and then there is no card at all.
 */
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
  // A clipped string looks clipped everywhere else in this file, and a row is
  // more load-bearing than a character — a reader who cannot see that rows went
  // is a reader who thinks they are looking at the whole card. The ellipsis is
  // the same typographic convention `clamp` uses, and stays a convention rather
  // than a sentence: what to SAY about a truncated answer is core's to write,
  // not this adapter's.
  const last = fields[fields.length - 1];
  if (last) {
    fields[fields.length - 1] = { ...last, value: `${last.value}${ELLIPSIS}` };
  }
  if (fields.length === 0) delete trimmed.fields;
  return trimmed;
}

/**
 * Deal the embeds into messages none of which Discord will refuse.
 *
 * The aggregate is a property of the MESSAGE, so it only became reachable when
 * a reply started drawing more than one embed: ten rows of four hundred
 * characters is fine, ten of six hundred is over, and over means a 400 that
 * shows the person nothing. Overflow moves to a follow-up rather than being
 * dropped, which is what `degrade` already does one level up when there are
 * more cards than a platform draws — the eleventh row is not less real than the
 * tenth, and neither is the seventh when the first six were wordy.
 */
function packEmbeds(embeds: APIEmbed[], firstReserve = 0): APIEmbed[][] {
  const messages: APIEmbed[][] = [];
  let current: APIEmbed[] = [];
  let used = 0;
  // The first message pays for the position footer, which is attached to it
  // after this runs; every message after it gets the whole budget.
  let budget = Math.max(1, DISCORD_TEXT_LIMITS.embedTotal - firstReserve);
  for (const raw of embeds) {
    // Trimmed against the smallest cap this embed could face — alone on the
    // first message. One that ends up starting a later message meets the full
    // budget instead, which is never tighter than what it was cut for.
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
 *  it — see {@link bodyCard}. `accent` is the answer's, not the card's: it is a
 *  fact about the person, so every row of one answer draws the same edge. */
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

  const actions: APIButtonComponent[] = [];
  for (const action of reply.actions ?? []) {
    actions.push(await toButton(action, store));
  }
  const controls = await pageControls(reply.paging, store);

  // Page controls go LAST in the sequence and are never what gets cut.
  //
  // `degrade` has already held `PAGE_CONTROL_SLOTS` back out of `maxButtons`
  // when paging survived, so these two fit in room nobody else was given —
  // eighteen actions and two controls is twenty, which is four rows, which is
  // what is left once a select has taken the fifth. The slice below is a guard
  // against caps composed wrongly somewhere upstream, not a policy: it decides
  // WHICH buttons a message over its budget loses, and the answer is never the
  // navigation, because a missing verb is an inconvenience while a missing
  // "next" is a list you cannot get to the end of.
  //
  // This replaced a loop that stopped at the row cap and dropped whatever was
  // left, silently and from the tail — precisely where the page controls sit.
  const capacity =
    (DISCORD_LAYOUT.actionRows - rows.length) * DISCORD_LAYOUT.buttonsPerRow;
  const room = Math.max(0, capacity - controls.length);

  for (const row of packRows(actions.slice(0, room), controls)) {
    rows.push({ type: ComponentType.ActionRow, components: row });
  }

  return rows;
}

/**
 * Deal the buttons into rows, keeping the page controls together on one of them.
 *
 * Previous and Next are a PAIR, and Discord breaks a row every five buttons
 * wherever that happens to fall. Four per-item actions beside two controls is
 * six buttons, which a straight five-at-a-time deal draws as Previous marooned
 * at the end of row one and Next alone underneath it — two unrelated-looking
 * buttons where there is one control. A list of embeds could shrug that off; a
 * carousel cannot, because navigation is the whole interface. So when the
 * controls would straddle the break, they take a fresh row instead.
 *
 * **This costs no capacity**, which is what makes it safe rather than a trade.
 * The caller has already held `controls.length` back out of `room`, so the
 * fullest case is `rowsAvailable * buttonsPerRow - controls.length` actions —
 * and that leaves exactly `controls.length` free in the final row, so the
 * controls join it and no extra row is ever wanted. The jump fires only in the
 * middle of the range, where a row is going spare anyway. Nothing is dropped
 * here that the caller's slice kept.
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

/**
 * The paging this adapter can honestly offer, or nothing at all.
 *
 * ONE gate for both halves of the affordance — the buttons, and the line saying
 * where you are — because neither is honest without the other. An empty cursor
 * encodes to an id `decodeAction` refuses, so the buttons would be dead the
 * moment they were drawn; withholding only those leaves the other half of the
 * same failure standing, and core names it exactly: "a line reading 'page 2 of
 * 5' for somebody with no way to reach page 3". `degrade` sanitises `page` and
 * `pageCount` but cannot judge a cursor, because only the command that minted
 * it knows what it says. Unreachable from any command written today.
 */
function turnable(paging: BotPaging | undefined): BotPaging | undefined {
  return paging?.cursor.trim() ? paging : undefined;
}

/**
 * Previous and Next, drawn only where there is a page to reach.
 *
 * **Bounded, not disabled**, for two reasons that point the same way. DESIGN.md
 * removes chrome that has nothing to do, and the core already applies that one
 * level up — a list that fits on one page arrives with its paging dropped, so
 * no dead "next" is ever drawn. Doing the opposite at the ends of the range
 * would be the same dead button, one step in.
 *
 * The second reason is that a disabled button still needs a `custom_id`, and
 * the only honest one for "previous" on page 1 encodes page 0 — which
 * `decodeAction` refuses outright, so the message would answer "that button is
 * from an older Pendi" about a button it drew a second ago. The alternative,
 * encoding page 1 and calling it previous, is a lie on the wire. There is
 * nothing correct to put in a disabled control's id, which is a good sign it
 * should not exist.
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
