// What a command answers with, and how it survives a platform that can't draw
// it. Argued in docs/BOT.md § "The reply model".
//
// **Every reply carries `text` — ALWAYS, not "text when there's no card".**
// Everything else is an ENRICHMENT a richer platform may draw instead, and
// {@link degrade} is the one place that decides how each collapses. Writing a
// handler: say the whole thing in `text`, then add the affordances. "See above"
// or "pick one below" means the text is not carrying its own weight yet.

import type { AppearanceAccent } from "@pendi/types";
import type { BotAction } from "./actions/types";
// copy.ts imports nothing, so this edge cannot close a cycle.
import { copy } from "./copy";
import { CONSERVATIVE_LIMITS, limit, type PlatformLimits } from "./limits";

/** Who sees this reply. **Absent means PRIVATE**, so a handler that forgets and
 *  an adapter that forgets to look both fail closed — `channel` is the value
 *  you have to reach for. The runtime fills this in explicitly, so what an
 *  adapter receives is never ambiguous. */
export type ReplyAudience = "private" | "channel";

/** One `label: value` row on a card. */
export interface BotCardField {
  label: string;
  value: string;
}

/**
 * How much room a picture is asking for — how much of the card it claims, and
 * therefore whether a list of them still scans as a list.
 *
 * - `inset` — small, beside the card's words. Ten still read as ten rows.
 * - `hero` — large, full width. Ten are not a list any more, they are ten
 *   posters with captions.
 *
 * A platform that cannot draw pictures ignores both; see {@link degrade}.
 */
export type BotImageProminence = "inset" | "hero";

/**
 * A picture on a card. `prominence` is REQUIRED deliberately: there is no guess
 * right more often than it is wrong, and a default would make the
 * list-or-poster-wall choice for an author who never considered it.
 *
 * `alt` is what a platform with alternative text uses, and what the text tier
 * prints beside the URL. Absent means the URL stands on its own.
 */
export interface BotCardImage {
  url: string;
  prominence: BotImageProminence;
  alt?: string;
}

// **Colour crosses as a NAME, on the reply, and never as a value on a card** —
// argued in docs/BOT.md § "The reply model". Three rules fall out of it:
//
//  1. Core never learns a colour. `accent` is the `AppearanceAccent` enum and
//     each adapter maps it into its own palette; a hex here would be a brand
//     constant in the road of every future platform.
//  2. An `accent` must be the accent of the appearance the reply's PICTURE was
//     drawn in — one value used twice, so image and chrome cannot disagree.
//     cards.ts is the only producer.
//  3. It sits on {@link Reply}, never on {@link BotCard}: an accent is a fact
//     about the PERSON, uniform across one answer, and a per-card slot is an
//     invitation to tint rows by state.
//
// **Absent is not "no colour" — it is "no opinion", and an adapter's own
// constant answers it.** `cards.ts`'s `appearanceFor` still returns
// `DEFAULT_APPEARANCE` for everybody (no client method, no controller yet), so
// the field carries the SEAM rather than a difference anybody can see; it starts
// differing the day that lookup lands.

/**
 * What a card IS relative to the reply's own words, which settles who owns
 * `Reply.text`. A semantic, not a layout hint.
 *
 * - `answer` — the card IS the reply, so a platform whose container holds prose
 *   may put `text` inside it.
 * - `entry` — the card is one item in a list, and `text` is the heading OVER
 *   the list. Folded in, that heading becomes the item's own blurb and the
 *   reader is told Frieren is called "In your playlist".
 *
 * **Absent means `answer`** — what every card meant before this field existed.
 * A platform with no containers keeps the other half of the distinction: see
 * {@link cardToLines}.
 */
export type BotCardRole = "answer" | "entry";

/** The structured summary a rich platform draws as an embed. A card never says
 *  anything `text` didn't — it re-says it in a shape that scans. */
export interface BotCard {
  title: string;
  subtitle?: string;
  fields?: BotCardField[];
  /** Where the title points; absent means plain words. A place to GO, never a
   *  thing to DO — anything with a verb in it is a {@link BotButton}, whose URL
   *  form every tier can fold into an instruction. A platform that cannot link
   *  a title drops this, and a lost link is not a lost action. */
  url?: string;
  /** A picture for this card; absent means a card of words, still a complete
   *  answer. Decoration in the sense {@link degrade} cares about — it carries
   *  no instruction, so a platform that cannot draw it loses nothing a person
   *  needed in order to act. */
  image?: BotCardImage;
  /** Whether this card is the answer or one row of a list; absent means the
   *  answer. **Said by the card rather than inferred by a renderer:** a card's
   *  role is not a fact about whether it happens to have a picture, and any
   *  proxy for it (`image.prominence`, a card count) fails on the day the list
   *  gets short. */
  role?: BotCardRole;
}

/** How a button reads. `danger` is reserved for a step that removes something
 *  (unlinking an account) — never for ordinary work. */
export type ButtonStyle = "primary" | "secondary" | "danger";

/**
 * A button. Exactly one of `action` (round-tripped through the codec) or `url`:
 * a URL button carries no custom id and never comes back to us, so an adapter
 * decoding one would be decoding a link.
 *
 * `textFallback` is what a text-only surface prints instead — an INSTRUCTION a
 * person can follow ("run /todo done buy milk"), never a description of the
 * button that isn't there ("the Done button").
 */
export type BotButton =
  | {
      label: string;
      style: ButtonStyle;
      action: BotAction;
      url?: never;
      textFallback: string;
    }
  | {
      label: string;
      style: ButtonStyle;
      url: string;
      action?: never;
      textFallback: string;
    };

/** One row of a select menu. */
export interface BotChoiceOption {
  label: string;
  description?: string;
  action: BotAction;
  /** What to type to pick this without the menu. Absent falls back to the
   *  numbered line alone, which is still readable but less actionable. */
  textFallback?: string;
}

/** A select menu — the right shape when there are more options than buttons
 *  can carry, or when the options are data rather than verbs. */
export interface BotChoices {
  placeholder: string;
  options: BotChoiceOption[];
}

/** A field in a modal form. `kind` stays deliberately tiny: a bot form asks for
 *  a couple of values, and anything richer belongs in the app. */
export interface BotFormField {
  key: string;
  label: string;
  kind: "text" | "number";
  required?: boolean;
  placeholder?: string;
}

/** A modal form — "an action that needed more input", not a concept with its
 *  own routing: the form's identity IS an encoded action (actions/codec.ts),
 *  handed back with the submitted values for the owning spec to validate. */
export interface BotForm {
  title: string;
  fields: BotFormField[];
}

/** Button slots {@link degrade} holds back for page controls. A fact about the
 *  MODEL rather than about a vendor — a linear sequence of pages has two
 *  directions to move in — which is why it is not on {@link PlatformLimits}.
 *  Exported so an adapter with different chrome sums against a named number. */
export const PAGE_CONTROL_SLOTS = 2;

/**
 * This reply is one page of a longer answer. The reply DECLARES where it sits
 * and how to ask for another; it never draws the affordance. Core supplies the
 * fact, each adapter supplies the gesture.
 *
 * **The button budget an adapter receives already pays for the page controls:**
 * {@link degrade} holds {@link PAGE_CONTROL_SLOTS} back before clamping
 * `actions`. A platform drawing MORE than two — first/last, a jump menu — is
 * over budget again, and passes a smaller `maxButtons` reflecting its chrome.
 */
export interface BotPaging {
  /** Which page this is, 1-based. {@link degrade} floors this and `pageCount`
   *  before an adapter sees them: a `page` of 0 drawn as "previous" encodes as
   *  -1, which `decodeAction` refuses — a freshly drawn button answering "that
   *  button is from an older Pendi". */
  page: number;
  /** How many pages there are in total. Required, and it means what it says: a
   *  command that cannot know its own total has a cursor rather than pages, and
   *  this model does not serve that shape yet — "page 2 of 3" over a list of
   *  forty is worse than no paging at all. A `pageCount` of 1 is not an error;
   *  {@link degrade} drops the whole affordance. */
  pageCount: number;
  /** The opaque handle a page turn carries back (the `page.turn` action).
   *  **Opaque to core, and small:** it rides inside a platform button id, and
   *  `pageCursorBudget()` is exactly what fits — past that the cursor spills to
   *  the pending store, where a TTL eventually expires the button. */
  cursor: string;
  /** What to TYPE to reach another page — `/playlist list page:3`. Required:
   *  at the text tier it is the only way to turn a page at all. Core cannot
   *  write it, because only the command knows its own argument names. */
  textFallback: string;
}

/**
 * Where a page sits, in words — `Page 2 of 5`. The counterpart to
 * {@link BotPaging.textFallback}: the COMMAND supplies its own syntax, CORE
 * supplies where you are.
 *
 * **Exported so that half exists in exactly one place.** An adapter writing
 * `Page ${page} of ${pageCount}` by hand is a second author of a user-facing
 * string, free to drift from the one the text tier prints.
 *
 * Numbers are reported exactly as given — pass a `paging` that has been through
 * {@link degrade} and they are already floored.
 */
export function pagePosition(
  paging: Pick<BotPaging, "page" | "pageCount">,
): string {
  return copy.general.pagePosition(paging.page, paging.pageCount);
}

/** One answer from a command or an action. `followUps` belong to the SAME
 *  answer — the overflow of a button row, a second preview card — and an
 *  adapter sends them after the first; they are not a queue of unrelated
 *  messages. */
export interface Reply {
  /** The complete answer, in words. Always present — see the file header. */
  text: string;
  card?: BotCard;
  /** Further cards, drawn after {@link card}; absent means none. Additive
   *  because `card` is published with callers in the wild. The cards of a reply
   *  are always `[card, ...cards]` — read them with {@link replyCards} rather
   *  than re-deriving it, since two places deriving it differently is how a
   *  card goes missing on one platform only. */
  cards?: BotCard[];
  actions?: BotButton[];
  choices?: BotChoices;
  form?: BotForm;
  /** Absent means private. See {@link ReplyAudience}. */
  audience?: ReplyAudience;
  /**
   * What colour this answer's chrome should be, said as a NAME — a value of
   * `AppearanceAccent`, the same `data-accent` axis the app renders from. See
   * the block above {@link BotCardRole}.
   *
   * **Absent means "no opinion", and the adapter's own constant answers it.**
   * Set only where a reply carries a picture drawn in a known appearance (see
   * cards.ts), which is the one place chrome and content can visibly disagree.
   */
  accent?: AppearanceAccent;
  /** Absent means this reply is the whole answer. See {@link BotPaging}. */
  paging?: BotPaging;
  followUps?: Reply[];
}

/** Every card on a reply, in draw order — the ONE place `card` and `cards` are
 *  flattened. An adapter that reads `reply.card` alone silently draws one row
 *  of a ten-row list. */
export function replyCards(reply: Reply): BotCard[] {
  return [...(reply.card ? [reply.card] : []), ...(reply.cards ?? [])];
}

/**
 * What a platform can actually draw. The three tiers are cumulative, poorest
 * first: `text` (words only), `buttons` (cards and buttons, no selects or
 * forms), `rich` (all of it).
 *
 * `ephemeral` says whether one person can be shown a message in a shared room.
 * A platform that CANNOT is why `audience` exists: a private reply then has to
 * move to a DM, and only the adapter knows how.
 */
export interface ReplyCapabilities {
  tier: "rich" | "buttons" | "text";
  ephemeral: boolean;
  /** Whether one logical response can be edited after it is sent — what lets
   *  the AI turn stream into a message instead of spraying new ones. */
  edits: boolean;
  /**
   * How many buttons fit on one message; overflow moves to `followUps`. Below 1
   * means the platform draws none and {@link degrade} folds them to their text
   * fallbacks. This is where an adapter's own composition reasoning goes — on
   * Discord, "a select menu occupies one of the five rows".
   *
   * **Nothing may read this field raw.** Absent is a real state, and
   * `n <= undefined` is false, which silently means "no buttons fit" where the
   * fallback would have allowed twenty-five. Go through {@link buttonBudget}.
   */
  maxButtons?: number;
  /** How much of everything else this platform accepts. Supplied by the
   *  ADAPTER, because these are facts about a vendor (limits.ts). Absent falls
   *  back to {@link CONSERVATIVE_LIMITS}, which fits everywhere. */
  limits?: Partial<PlatformLimits>;
}

/** Read one clamp off the caps, defended against a missing or nonsensical
 *  value ({@link limit}). Exported because a handler that does real WORK per
 *  option — `/playlist add` parks a store entry for every hit it offers — has
 *  to bound the loop BEFORE it runs. Presentational clamping is
 *  {@link degrade}'s. */
export function capLimit(
  caps: ReplyCapabilities,
  key: keyof PlatformLimits,
  floor = 1,
): number {
  return limit(caps.limits?.[key], CONSERVATIVE_LIMITS[key], floor);
}

/**
 * How many buttons this platform will take on one message — **the only
 * sanctioned way to ask.** `list.length <= ctx.caps.maxButtons` compares
 * against `undefined`, which is false, and so reads as "no buttons fit"
 * precisely where the fallback would have allowed twenty-five.
 *
 * The chain is `maxButtons` → `limits.buttons` → conservative default. Floor 0,
 * because "this platform draws no buttons" is an answer callers handle.
 */
export function buttonBudget(caps: ReplyCapabilities): number {
  return limit(caps.maxButtons, capLimit(caps, "buttons"), 0);
}

/** The seam between one entry and the next, where there are no containers to
 *  separate them. `•` and not a blank line or an indent: a blank line costs a
 *  line per entry on the surface least able to spare one, and leading
 *  whitespace is the first thing a transport eats. */
const ENTRY_BULLET = "• ";

/**
 * Render a card as plain lines — the shape `text` takes when no card can be
 * drawn. Exported for an adapter with a half-tier (a card but no fields).
 *
 * An `entry` card leads with {@link ENTRY_BULLET} because at this tier the
 * cards of a list are appended with nothing between them, and one paragraph
 * reading "Frieren / Kind: tv / Dungeon Meshi / Kind: tv" has no visible seam.
 * An `answer` card has no neighbour to be told apart from.
 */
export function cardToLines(card: BotCard, maxFields?: number): string[] {
  const lines = [
    card.role === "entry" ? `${ENTRY_BULLET}${card.title}` : card.title,
  ];
  if (card.subtitle) lines.push(card.subtitle);
  const cap = limit(maxFields, Number.MAX_SAFE_INTEGER);
  for (const f of (card.fields ?? []).slice(0, cap)) {
    lines.push(`${f.label}: ${f.value}`);
  }
  // Links last, after the substance. A URL is where to go once you have read
  // the thing, so it belongs at the bottom of the block rather than wedged
  // between the title and the rows.
  //
  // The image folds to its address rather than vanishing: at this tier a poster
  // is a link somebody may well want, and `alt` is the difference between a
  // labelled one and a naked URL. Above this tier it stays on the card and a
  // platform that can't draw pictures simply ignores it — nothing is folded to
  // text there, because a poster carries no instruction to lose.
  if (card.url) lines.push(card.url);
  if (card.image) {
    lines.push(
      card.image.alt ? `${card.image.alt}: ${card.image.url}` : card.image.url,
    );
  }
  return lines;
}

/** Trim a card's rows to the platform's cap, returning the card itself when
 *  there is nothing to trim so an untouched reply keeps its identity. */
function clampCardFields(card: BotCard, maxFields: number): BotCard {
  if (!card.fields || card.fields.length <= maxFields) return card;
  return { ...card, fields: card.fields.slice(0, maxFields) };
}

/** The lead-in on an overflow follow-up. One string for cards AND buttons: a
 *  person meeting both should not be told about it in two voices. */
const MORE = "…and more:";

function appendLines(text: string, lines: string[]): string {
  if (lines.length === 0) return text;
  return text ? `${text}\n${lines.join("\n")}` : lines.join("\n");
}

/** Trim a label to what the platform accepts. Labels are the one string a
 *  platform rejects the whole message over, so the clamp is unconditional. */
function clampLabel(label: string, max: number): string {
  return label.length > max
    ? `${label.slice(0, Math.max(1, max - 1))}…`
    : label;
}

function clampButton(button: BotButton, max: number): BotButton {
  return button.label.length > max
    ? { ...button, label: clampLabel(button.label, max) }
    : button;
}

function clampOption(
  option: BotChoiceOption,
  maxLabel: number,
  maxDescription: number,
): BotChoiceOption {
  const label = clampLabel(option.label, maxLabel);
  const description = option.description
    ? clampLabel(option.description, maxDescription)
    : undefined;
  if (label === option.label && description === option.description)
    return option;
  return {
    ...option,
    label,
    ...(description ? { description } : {}),
  };
}

/**
 * Fold a reply down to what `caps` can actually draw.
 *
 * **The adapter calls this, not the runtime**, because one runtime serves a
 * rich guild and a text-only bridge in the same process. Idempotent, so calling
 * it twice is harmless.
 *
 * What survives is always the INSTRUCTION, never the description: an undrawable
 * select becomes a numbered list plus the commands that pick each row, never
 * "use the dropdown above".
 */
export function degrade(reply: Reply, caps: ReplyCapabilities): Reply {
  const out: Reply = { ...reply };
  let text = out.text;

  const maxCardFields = capLimit(caps, "cardFields");
  const maxCards = capLimit(caps, "cards");
  const maxFormFields = capLimit(caps, "formFields");
  const maxChoices = capLimit(caps, "choiceOptions");
  const maxLabel = capLimit(caps, "labelChars");
  const maxDescription = capLimit(caps, "descriptionChars");
  // Floor 0, unlike the caps above: "this platform draws no buttons" is a real
  // answer, handled below, where a 0 on those would mean a list sliced into
  // empty pieces forever.
  const maxButtons = buttonBudget(caps);

  // `card` and `cards` are one sequence ({@link replyCards}), read flattened
  // and written back split. The two slots are `delete`d rather than set to
  // `undefined`, so a reply that never had a card does not come back wearing
  // `card: undefined` — enough to break a `toStrictEqual` or anything
  // enumerating keys.
  //
  // `role` is never folded above the `text` tier: whether the reply's words go
  // INSIDE a card is the adapter's decision, against containers this function
  // cannot see. What degrade owes it is that it SURVIVES clamping and chunking,
  // both of which rebuild cards — dropping it turns the tail of a list back
  // into a page of answers.
  let cardOverflow: BotCard[] = [];
  const cards = replyCards(out);
  if (caps.tier === "text") {
    for (const c of cards) {
      text = appendLines(text, cardToLines(c, maxCardFields));
    }
    delete out.card;
    delete out.cards;
  } else {
    const clamped = cards.map((c) => clampCardFields(c, maxCardFields));
    const kept = clamped.slice(0, maxCards);
    cardOverflow = clamped.slice(maxCards);
    if (kept.length > 0) out.card = kept[0];
    else delete out.card;
    if (kept.length > 1) out.cards = kept.slice(1);
    else delete out.cards;
  }

  // Below `rich` there is no modal, so the form becomes the ask in words.
  if (out.form) {
    if (caps.tier !== "rich") {
      const asks = out.form.fields
        .slice(0, maxFormFields)
        .map((f) => `${f.label}${f.required === false ? " (optional)" : ""}`);
      text = appendLines(text, [
        `${out.form.title} — tell me: ${asks.join(", ")}`,
      ]);
      out.form = undefined;
    } else if (out.form.fields.length > maxFormFields) {
      out.form = {
        ...out.form,
        fields: out.form.fields.slice(0, maxFormFields),
      };
    }
  }

  // A select needs `rich`. Anywhere else it becomes a numbered list, each row
  // carrying its own fallback so picking is still one action.
  if (out.choices) {
    if (caps.tier !== "rich") {
      const lines = [out.choices.placeholder];
      out.choices.options.slice(0, maxChoices).forEach((o, i) => {
        const desc = o.description ? ` — ${o.description}` : "";
        const how = o.textFallback ? `  → ${o.textFallback}` : "";
        lines.push(`${i + 1}. ${o.label}${desc}${how}`);
      });
      text = appendLines(text, lines);
      out.choices = undefined;
    } else {
      out.choices = {
        ...out.choices,
        options: out.choices.options
          .slice(0, maxChoices)
          .map((o) => clampOption(o, maxLabel, maxDescription)),
      };
    }
  }

  // Decided HERE, written last: whether paging survives has to be known before
  // buttons are clamped, since page controls come out of the same `maxButtons`
  // — and the line it folds to belongs UNDER those buttons' fallbacks.
  let pageLine: string | undefined;
  if (out.paging) {
    const page = limit(out.paging.page, 1);
    // A `pageCount` below the page we are on is nonsense from upstream;
    // believing the larger prints "page 3 of 3" rather than "page 3 of 1".
    const pageCount = Math.max(page, limit(out.paging.pageCount, 1));
    if (pageCount <= 1) {
      // One page is not paging. Dropped here rather than by every adapter, on
      // ANY tier, which is why this precedes the tier test.
      out.paging = undefined;
    } else if (caps.tier === "text" || maxButtons < 1) {
      // No buttons to turn a page with, so the turn becomes an instruction.
      pageLine = `${pagePosition({ page, pageCount })} — ${out.paging.textFallback}`;
      out.paging = undefined;
    } else {
      // The ADAPTER gets the same floored numbers the text line would have
      // printed. A raw `page` of 0, 1.7 or NaN draws "previous" as `page - 1`,
      // which `decodeAction` refuses as "from an older Pendi".
      out.paging = { ...out.paging, page, pageCount };
    }
  }

  // Page controls come out of the same budget, so a reply that stayed paged has
  // fewer slots for its own buttons. Without this an adapter holds a full row
  // AND a live `paging`, and has to find room nobody reserved.
  const actionBudget = out.paging
    ? Math.max(0, maxButtons - PAGE_CONTROL_SLOTS)
    : maxButtons;

  let overflow: BotButton[] = [];
  if (out.actions && out.actions.length > 0) {
    // A platform that draws no buttons is a text platform as far as buttons
    // are concerned. Folding here is what stops a budget of 0 — supplied, or
    // spent down to nothing by page controls — from chunking a list into empty
    // slices forever, which exhausts the heap in seconds.
    if (caps.tier === "text" || actionBudget < 1) {
      text = appendLines(
        text,
        out.actions.map((b) => `→ ${b.textFallback}`),
      );
      out.actions = undefined;
    } else {
      const clamped = out.actions.map((b) => clampButton(b, maxLabel));
      overflow = clamped.slice(actionBudget);
      out.actions = clamped.slice(0, actionBudget);
    }
  }

  if (pageLine) text = appendLines(text, [pageLine]);

  out.text = text;

  // Overflow becomes follow-ups rather than being dropped: the eleventh to-do
  // is not less real than the tenth. Both caps are ≥ 1 to reach here, so both
  // loops make progress. Cards before buttons, because a reader meeting
  // "…and more:" wants the next rows before the next verbs.
  //
  // A tail carries the parent's `accent` and `audience`, both being facts about
  // the ANSWER rather than about one message of it. Spread conditionally, so a
  // reply with no accent produces a follow-up with no such key at all.
  const tail: Reply[] = [];
  const inherited = out.accent ? { accent: out.accent } : {};
  while (cardOverflow.length > 0) {
    const chunk = cardOverflow.slice(0, maxCards);
    cardOverflow = cardOverflow.slice(maxCards);
    tail.push({
      text: MORE,
      card: chunk[0],
      ...(chunk.length > 1 ? { cards: chunk.slice(1) } : {}),
      audience: out.audience,
      ...inherited,
    });
  }
  while (overflow.length > 0) {
    const chunk = overflow.slice(0, actionBudget);
    overflow = overflow.slice(actionBudget);
    tail.push({
      text: MORE,
      actions: chunk,
      audience: out.audience,
      ...inherited,
    });
  }

  const existing = (out.followUps ?? []).map((r) => degrade(r, caps));
  const all = [...tail, ...existing];
  out.followUps = all.length > 0 ? all : undefined;

  return out;
}
