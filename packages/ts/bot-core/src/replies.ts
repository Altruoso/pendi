// What a command answers with, and how it survives a platform that can't draw
// it.
//
// Every reply carries `text`. Not "text when there's no card" — ALWAYS. That is
// the IRC floor: the poorest surface we are willing to serve still gets a
// complete answer, so a reply is never a caption for a card that didn't render.
// Everything else (a card, buttons, a select, a form) is an ENRICHMENT that a
// richer platform may draw instead, and `degrade` is the one place that decides
// how each of them collapses.
//
// Writing a handler, the rule is: say the whole thing in `text`, then add the
// affordances. If you find yourself writing "see above" or "pick one below",
// the text isn't carrying its own weight yet.

import type { AppearanceAccent } from "@pendi/types";
import type { BotAction } from "./actions/types";
// copy.ts imports nothing, so this edge cannot close a cycle.
import { copy } from "./copy";
import { CONSERVATIVE_LIMITS, limit, type PlatformLimits } from "./limits";

/**
 * Who sees this reply.
 *
 * **Absent means private, and that is load-bearing.** A person's day, their
 * to-dos and their trackers are theirs; a bot that answers in a channel by
 * default has published somebody's life to a room. Making `channel` the value
 * you have to REACH FOR means a handler that forgets, and an adapter that
 * forgets to look, both fail closed. The runtime still fills this in
 * explicitly, so what an adapter receives is never ambiguous.
 */
export type ReplyAudience = "private" | "channel";

/** One `label: value` row on a card. */
export interface BotCardField {
  label: string;
  value: string;
}

/**
 * How much room a picture is asking for.
 *
 * The axis is PROMINENCE — how much of the card the image claims, and therefore
 * whether a list of them still scans as a list. Discord happens to call these
 * `thumbnail` and `image`, but the decision is the same one on every surface
 * that draws pictures at all, so the names here are the decision rather than
 * one vendor's nouns.
 *
 * - `inset` — small, set beside the card's words. Ten of these still read as
 *   ten rows, which is what a list of tracked titles needs.
 * - `hero` — large, full width. One thing, shown properly. Ten of these are not
 *   a list any more, they are ten posters with captions.
 *
 * A platform that cannot draw pictures ignores both; see {@link degrade}.
 */
export type BotImageProminence = "inset" | "hero";

/**
 * A picture on a card — a poster, cover art, a preview.
 *
 * `prominence` is REQUIRED, deliberately. It is the whole difference between a
 * list that scans and a wall of posters, and a default would make that choice
 * on behalf of an author who never considered it. There is no guess that is
 * right more often than it is wrong, so the model asks.
 *
 * `alt` is what a platform with alternative text should use, and what the text
 * tier prints beside the URL so the link isn't naked. Absent means the URL
 * stands on its own — still legible, just less kind.
 */
export interface BotCardImage {
  url: string;
  prominence: BotImageProminence;
  alt?: string;
}

// **Colour crosses as a NAME, on the reply, and never as a value on a card.**
//
// This file used to say colour was a platform constant full stop, and gave
// three reasons. Two of them still hold exactly as written and are what shape
// {@link Reply.accent}; the third has been overtaken by a record that did not
// exist when it was written. Kept in order, because the two survivors are the
// whole design and a reader deserves to see which one moved.
//
//  1. **A colour VALUE on an agnostic path is the mistake limits.ts exists to
//     undo.** `oklch(0.68 0.16 55)` is a fact about Pendi's web theme, and a hex
//     on a reply would be a brand constant sitting in the road every future
//     platform has to walk down. STILL TRUE — which is why `accent` is the
//     `AppearanceAccent` enum and each adapter maps that name into its own
//     palette (Discord into an embed's `color` int, a terminal into whatever it
//     has). Core never learns what any of them look like.
//  2. **"A bot rendering a card has no such preference in hand."** No longer
//     true IN PRINCIPLE, and docs/CARD_IMAGES.md records why: appearance is a
//     stored, server-side record now (`AppearancePrefs`,
//     `appearance_prefs:⟨userId⟩`), so naming it here could not be a second
//     source of truth — there is a real one to read. That is what unblocked the
//     field. **It is not yet what happens**: `cards.ts`'s `appearanceFor`
//     returns `DEFAULT_APPEARANCE` for everybody, because `PendiClient` has no
//     appearance method and the API has no appearance controller. A gap, not a
//     decision, and the single line that closes it is named there.
//     The rule that replaces the old silence holds either way, and is stricter
//     than it: **an `accent` must be the accent of the appearance the reply's
//     picture was actually drawn in.** One value, used twice, so a card image
//     and the chrome around it cannot disagree — which is true of a default
//     exactly as it will be true of a preference. See cards.ts, the only
//     producer.
//  3. **A list whose rows each pick their own colour is a status board**, and
//     "these are comfort cues, not alarms" is the line that rules it out. STILL
//     TRUE, and it is why this sits on {@link Reply} and not on {@link BotCard}:
//     an accent is a fact about the PERSON, uniform across every card in one
//     answer, and a per-card slot is an invitation to tint rows by state.
//
// **Absent is not "no colour" — it is "no opinion", and an adapter's own
// constant answers it.** Every reply written before this field existed says
// nothing, and the Discord adapter draws Clementine, which is what
// `DEFAULT_APPEARANCE.accent` resolves to anyway. So while the producer is
// still handing out the default, a present `accent` and an absent one draw the
// same edge — the field is carrying the SEAM rather than a difference anybody
// can see yet. It starts differing the day `appearanceFor` gains its reader.
//
// If a real need for a per-card tint ever arrives, energy and kinds-of-time are
// the only candidates DESIGN.md names, and it arrives the same way this did — as
// a semantic enum each adapter maps. Never as a colour.

/**
 * What a card IS, relative to the reply's own words.
 *
 * The axis is whether the card stands for the whole answer or for one of
 * several things the answer is ABOUT — which settles who owns `Reply.text`.
 * That question has the same answer on every surface, so this is a semantic and
 * not a layout hint; each platform decides for itself what it looks like.
 *
 * - `answer` — the card IS the reply. `text` is this card's own words, so a
 *   platform whose container holds prose (a Discord embed's description, a
 *   Slack section) may put them inside it.
 * - `entry` — the card is one item in a list. `text` is the heading OVER the
 *   list — "In your playlist:" — so it belongs above the entries and never
 *   inside one. Folded in, a heading becomes the item's own blurb, and the
 *   reader is told that Frieren is called "In your playlist".
 *
 * **Absent means `answer`.** That is what every card meant before this field
 * existed and stays right for most of them: a card is normally the answer, and
 * a list is the case that has to say so out loud.
 *
 * An enum rather than a boolean because this is an axis that can grow — a
 * summary card standing over a list is the obvious next value — and a new kind
 * of card should be a new VALUE here rather than a second boolean every adapter
 * has to learn to check.
 *
 * A platform with no containers at all — IRC, SMS — has no "inside the card" to
 * fold anything into, so the distinction it keeps is the other one: consecutive
 * entries need a visible seam or they read as a single paragraph. See
 * {@link cardToLines}.
 */
export type BotCardRole = "answer" | "entry";

/**
 * The structured summary a rich platform draws as an embed.
 *
 * A card never says anything `text` didn't — it re-says it in a shape that
 * scans. The row count is clamped at render time to the platform's own
 * `cardFields` limit (see limits.ts), never to a number this file invents.
 */
export interface BotCard {
  title: string;
  subtitle?: string;
  fields?: BotCardField[];
  /**
   * Where the title points. Absent means the title is plain words.
   *
   * This is a place to GO, not a thing to do — a title link is how somebody
   * reaches the film's page, and it is never how they act on it. Anything with
   * a verb in it is a {@link BotButton}, whose URL form exists for exactly that
   * and which every tier can fold into an instruction. A platform that cannot
   * link a title drops this; that is a link lost, not an action lost, which is
   * the reason the asymmetry is acceptable.
   */
  url?: string;
  /**
   * A picture for this card. Absent means a card of words, which is what every
   * card was before this field existed and still a complete answer.
   *
   * Decoration, in the precise sense `degrade` cares about: it carries no
   * instruction, so a platform that can't draw it loses nothing a person needed
   * in order to act.
   */
  image?: BotCardImage;
  /**
   * Whether this card is the answer or one row of a list. Absent means the
   * answer — see {@link BotCardRole}.
   *
   * **Why a card says this rather than a renderer inferring it.** The Discord
   * adapter used to read `image.prominence === "inset"` as "this is a row",
   * which is true of a list whose rows carry posters and silently false of one
   * whose rows don't. A page holding a single imageless title then captioned it
   * with the list's own heading. A card's role is not a fact about whether it
   * happens to have a picture, and any proxy for it fails on the day the list
   * gets short.
   */
  role?: BotCardRole;
}

/** How a button reads. `danger` is reserved for a step that removes something
 *  (unlinking an account) — never for ordinary work. */
export type ButtonStyle = "primary" | "secondary" | "danger";

/**
 * A button.
 *
 * Exactly one of `action` (a typed thing to run, round-tripped through the
 * codec) or `url` (somewhere to send the person). The union is deliberate: a
 * URL button carries no custom id and never comes back to us, so an adapter
 * that tries to decode one would be decoding a link.
 *
 * `textFallback` is what a text-only surface prints instead — an instruction a
 * person can actually follow ("run /todo done buy milk"), never a description
 * of the button that isn't there ("the Done button").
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

/**
 * A modal form.
 *
 * The form's identity IS an encoded action (see actions/codec.ts): the platform
 * hands the id back with the submitted values, and the owning action spec
 * validates them. So a form is "an action that needed more input", not a
 * separate concept with its own routing.
 */
export interface BotForm {
  title: string;
  fields: BotFormField[];
}

/**
 * Button slots {@link degrade} holds back for page controls, when a reply stays
 * paged.
 *
 * Two: previous and next. It is a fact about the model rather than about any
 * vendor — a linear sequence of pages has exactly two directions to move in —
 * which is why it lives here and not on {@link PlatformLimits}.
 *
 * Exported so an adapter with different chrome can do the sum against a named
 * number instead of a 2 copied out of prose, which is precisely the drift this
 * package keeps getting bitten by.
 */
export const PAGE_CONTROL_SLOTS = 2;

/**
 * This reply is one page of a longer answer.
 *
 * Neutral on purpose. The reply DECLARES where it sits and how to ask for
 * another page; it never draws the affordance, because "next" is a button on
 * Discord, a line of text on IRC, and something else again on the platform
 * nobody has written an adapter for yet. Core supplies the fact, each adapter
 * supplies the gesture.
 *
 * **The button budget you receive already pays for the page controls.** When
 * paging survives folding, {@link degrade} holds {@link PAGE_CONTROL_SLOTS}
 * buttons back before clamping `actions`, so an adapter drawing prev/next
 * alongside `reply.actions` fits without doing arithmetic of its own. A
 * platform that draws MORE than two page controls — first/last, or a jump menu
 * — is over its budget again, and the fix is the same one `maxButtons` exists
 * for: pass a smaller `maxButtons` reflecting what its own chrome costs.
 */
export interface BotPaging {
  /**
   * Which page this is, 1-based.
   *
   * {@link degrade} floors this (and `pageCount`) before an adapter sees it, so
   * what arrives is always a number the codec will accept. A `page` of 0 drawn
   * as "previous" would encode as page -1, which `decodeAction` refuses — a
   * freshly drawn button answering "that button is from an older Pendi".
   */
  page: number;
  /**
   * How many pages there are in total.
   *
   * Required, and it means what it says. If a command genuinely cannot know its
   * own total then it does not have pages, it has a cursor, and this model does
   * not serve that shape yet — say so rather than passing a number you guessed,
   * because "page 2 of 3" printed over a list of forty is worse than no paging
   * at all. A `pageCount` of 1 is not an error: {@link degrade} drops the whole
   * affordance, so a list that happened to fit draws no dead buttons.
   */
  pageCount: number;
  /**
   * The opaque handle a page turn carries back — see the `page.turn` action.
   *
   * **Opaque to core, and small.** Core never parses it; the command that
   * emitted it is the only thing that knows what it says. Small because it
   * rides inside a platform button id — `pageCursorBudget()` is the exact
   * number of characters that fit, and past it the cursor spills to the pending
   * store, where a TTL eventually turns an old page button into "that button is
   * from an older Pendi".
   */
  cursor: string;
  /**
   * What to TYPE to reach another page, in the command's own words —
   * `/playlist list page:3`.
   *
   * Required, because at the text tier this string is the only way to turn a
   * page at all, and a line reading "page 2 of 5" for somebody with no way to
   * reach page 3 is the "pick one below" failure this file's header warns
   * about. Core cannot write it: only the command knows its own argument names,
   * and a syntax invented here would print instructions that don't parse.
   */
  textFallback: string;
}

/**
 * Where a page sits, in words — `Page 2 of 5`.
 *
 * The counterpart to {@link BotPaging.textFallback}, and the division is the
 * one that type already draws: the COMMAND supplies its own syntax, because
 * only it knows its argument names, and CORE supplies where you are, because
 * that is the same sentence on every platform. {@link degrade} folds the two
 * together for a surface with no buttons; an adapter that draws page controls
 * needs the first half on its own, to label them with.
 *
 * Exported so that half exists in exactly one place. An adapter writing
 * `Page ${page} of ${pageCount}` by hand is a second author of a user-facing
 * string, free to drift from the one the text tier prints — which is how the
 * same list comes to describe itself two ways on two platforms.
 *
 * Pass a `paging` that has been through {@link degrade} and the numbers are
 * already floored; pass a raw one and this reports exactly what it was given.
 *
 * The sentence itself lives in copy.ts with every other user-facing string —
 * tone is reviewable only in aggregate — and this is the shape adapters call.
 */
export function pagePosition(
  paging: Pick<BotPaging, "page" | "pageCount">,
): string {
  return copy.general.pagePosition(paging.page, paging.pageCount);
}

/**
 * One answer from a command or an action.
 *
 * `followUps` are additional replies that belong to the same answer — the
 * overflow of a button row that didn't fit, or a second preview card. An
 * adapter sends them after the first; they are not a queue of unrelated
 * messages.
 */
export interface Reply {
  /** The complete answer, in words. Always present — see the file header. */
  text: string;
  card?: BotCard;
  /**
   * Further cards, drawn after {@link card}.
   *
   * A list of tracked titles is N rows each with its own poster, and one card
   * slot could never say that — which is why `/playlist list` shipped as text
   * bullets with a row of identical buttons underneath, none of them visibly
   * belonging to any title.
   *
   * Additive on purpose. `card` is a published field with callers in the wild,
   * so renaming it to `cards` would be a breaking change bought for nothing but
   * tidiness. The cards of a reply are always `[card, ...cards]` — read them
   * with {@link replyCards} rather than re-deriving that, because two places
   * deriving it differently is how a card goes missing on one platform only.
   *
   * Absent means "no further cards", which is exactly right for every caller
   * written before this field existed.
   */
  cards?: BotCard[];
  actions?: BotButton[];
  choices?: BotChoices;
  form?: BotForm;
  /** Absent means private. See {@link ReplyAudience}. */
  audience?: ReplyAudience;
  /**
   * What colour this answer's chrome should be, said as a NAME.
   *
   * `AppearanceAccent` is `data-accent` — the axis of the person's own choice,
   * stored in `AppearancePrefs` and resolved against the same stylesheet the app
   * renders from, so there is exactly one source of accent truth and this names
   * a value from it rather than inventing a second opinion. An adapter maps the
   * name into its own palette; core never learns a colour. The argument in full
   * is in the comment block above {@link BotCardRole}.
   *
   * **What actually arrives here today is `DEFAULT_APPEARANCE.accent` for
   * everybody.** The stored record exists; nothing can read it yet (no client
   * method, no controller), so `cards.ts`'s `appearanceFor` returns the default
   * and this field carries it. The seam is real and the plumbing is finished on
   * this side — only the lookup is missing.
   *
   * **Absent means "no opinion", and the adapter's own constant answers it** —
   * which is what every reply in this package said before this field existed and
   * still says. It is set only where a reply carries a picture drawn in a known
   * appearance (see cards.ts), because that is the one place chrome and content
   * can visibly disagree, and because reading a preference to tint a line of
   * text would be a request per invocation for nothing anybody asked for.
   */
  accent?: AppearanceAccent;
  /** Absent means this reply is the whole answer. See {@link BotPaging}. */
  paging?: BotPaging;
  followUps?: Reply[];
}

/**
 * Every card on a reply, in draw order.
 *
 * The ONE place `card` and `cards` are flattened into the sequence they
 * describe. Exported because an adapter needs the same list `degrade` used, and
 * an adapter that reads `reply.card` alone — as every adapter written before
 * `cards` existed does — silently draws one row of a ten-row list.
 */
export function replyCards(reply: Reply): BotCard[] {
  return [...(reply.card ? [reply.card] : []), ...(reply.cards ?? [])];
}

/**
 * What a platform can actually draw.
 *
 * The three tiers are cumulative, poorest first:
 *
 * - `text` — words only. IRC, SMS, a webhook that posts a string.
 * - `buttons` — cards and buttons, but no select menus and no modal forms.
 * - `rich` — all of it: cards, buttons, selects, forms.
 *
 * `ephemeral` says whether the platform can show a message to one person in a
 * shared room. A platform that CANNOT is the reason `audience` exists: with no
 * ephemeral channel, a private reply has to be moved to a DM rather than posted
 * where it was asked, and only the adapter knows how to do that.
 */
export interface ReplyCapabilities {
  tier: "rich" | "buttons" | "text";
  ephemeral: boolean;
  /** Whether one logical response can be edited after it is sent — what lets
   *  the AI turn stream into a message instead of spraying new ones. */
  edits: boolean;
  /**
   * How many buttons fit on one message. Overflow moves to `followUps`.
   *
   * This is where an adapter's own composition reasoning goes — on Discord, "a
   * select menu occupies one of the five rows, so twenty rather than
   * twenty-five". A value below 1 means the platform cannot draw buttons at
   * all, and `degrade` folds them to their text fallbacks.
   *
   * **Optional, and absent is a real state**: it falls back to
   * `limits.buttons`, then to {@link CONSERVATIVE_LIMITS}. Nothing may read
   * this field raw — an absent value read as a number is `undefined`, and
   * `n <= undefined` is false, which silently means "no buttons fit" where the
   * fallback would have allowed twenty-five. Go through {@link buttonBudget}.
   */
  maxButtons?: number;
  /**
   * How much of everything else this platform accepts.
   *
   * Supplied by the adapter — these are facts about a vendor, and the core has
   * no business guessing them (see limits.ts). Absent falls back to
   * {@link CONSERVATIVE_LIMITS}, which fits everywhere; the Discord adapter
   * passes {@link DISCORD_LIMITS}.
   */
  limits?: Partial<PlatformLimits>;
}

/**
 * Read one clamp off the caps, defended against a missing or nonsensical value.
 *
 * Exported because `degrade` is not the only place that needs one: a handler
 * that does real WORK per option — `/playlist add` parks a store entry for every
 * search hit it offers — has to bound the loop before it runs, not after. For
 * anything that is purely presentational, leave it to `degrade`.
 *
 * See {@link limit} for why every read goes through here.
 */
export function capLimit(
  caps: ReplyCapabilities,
  key: keyof PlatformLimits,
  floor = 1,
): number {
  return limit(caps.limits?.[key], CONSERVATIVE_LIMITS[key], floor);
}

/**
 * How many buttons this platform will take on one message.
 *
 * **The only sanctioned way to ask.** `caps.maxButtons` is optional, so reading
 * it raw yields `undefined`, and every comparison against `undefined` is false
 * — which reads as "no buttons fit" precisely where the fallback would have
 * allowed twenty-five. Three handlers had that bug, silently, by writing
 * `list.length <= ctx.caps.maxButtons`.
 *
 * The chain is `maxButtons` → `limits.buttons` → conservative default. Floor 0,
 * because a platform genuinely reporting "no buttons" is an answer callers
 * handle rather than an error.
 */
export function buttonBudget(caps: ReplyCapabilities): number {
  return limit(caps.maxButtons, capLimit(caps, "buttons"), 0);
}

/**
 * The seam between one entry and the next, at a tier with no containers to
 * separate them.
 *
 * `•` rather than a blank line or an indent: `/todo list` and `/track today`
 * already bullet their rows in exactly this character, so a folded card list
 * arrives looking like the lists this bot already writes. A blank line costs a
 * line per entry on the surface least able to spare one, and leading whitespace
 * is the first thing a transport eats.
 */
const ENTRY_BULLET = "• ";

/**
 * Render a card as plain lines — the shape `text` takes when no card can be
 * drawn. Exported because an adapter with a half-tier (a card but no fields)
 * may want the same folding for part of it.
 *
 * An `entry` card leads with {@link ENTRY_BULLET}, because at this tier the
 * cards of a list are appended one after another with nothing between them:
 * "Frieren / Kind: tv / Dungeon Meshi / Kind: tv" is one paragraph with no
 * visible seam, and the bullet is the seam. An `answer` card — which is every
 * card that does not say otherwise — has no neighbour to be told apart from,
 * and bulleting a lone card would be punctuation for a list of one.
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

/** The lead-in on an overflow follow-up. One string, because cards and buttons
 *  overflow for the same reason and a person meeting both should not be told
 *  about it in two different voices. */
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
 * **The adapter calls this, not the runtime.** Capabilities are a rendering
 * fact — the same runtime serves a rich Discord guild and a text-only bridge in
 * the same process — so the pipeline hands back the full reply and each adapter
 * degrades it at render time with the caps it is holding. Calling it twice is
 * harmless: folding is idempotent, because what it produces has nothing left to
 * fold.
 *
 * What survives is always the INSTRUCTION, never the description. A select menu
 * that can't be drawn becomes a numbered list plus the commands that pick each
 * row; it never becomes "use the dropdown above".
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
  // `maxButtons` is the total this message may carry, and an adapter's own
  // composition reasoning lives in it (on Discord, "a select eats one of the
  // five rows, so twenty rather than twenty-five"). Absent, it falls back to
  // the platform's raw ceiling on `limits.buttons` before the conservative
  // default — reaching straight past a supplied limit to the conservative one
  // made `PlatformLimits.buttons` dead in every caller that omitted
  // `maxButtons`.
  //
  // Floor 0 here, because "this platform draws no buttons" is a real answer we
  // handle below — unlike the caps above, where 0 would mean a list sliced into
  // empty pieces forever.
  const maxButtons = buttonBudget(caps);

  // ── Cards ───────────────────────────────────────────────────────────────
  // `card` and `cards` are one sequence (see replyCards), so this branch reads
  // them flattened and writes them back split. A reply carrying only `card` —
  // which is every reply written before `cards` existed — goes through here and
  // comes out byte-identical to what the single-card branch used to produce.
  // The two slots are `delete`d rather than set to `undefined` when empty, so a
  // reply that never had a card does not come back wearing `card: undefined`.
  // Every read in this package is truthiness-based and would not care, but the
  // claim above is "identical", and a key that only appears after folding is
  // enough to break a `toStrictEqual` or anything enumerating keys.
  //
  // `role` is handled differently at each tier, and both halves are deliberate.
  // At `text` it has already done its work by the time we get here: cardToLines
  // reads it and bullets an entry, which is the only distinction a surface with
  // no containers can keep. Above `text` there is nothing to fold, because the
  // decision role informs — whether the reply's words go INSIDE this card — is
  // the adapter's to make against containers this function cannot see; folding
  // it here would be guessing at someone else's layout. What degrade owes it on
  // that path is that it SURVIVES: clamping rows and chunking overflow both
  // rebuild cards, and a role dropped in either would turn the tail of a list
  // back into a page of answers.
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

  // ── Form ────────────────────────────────────────────────────────────────
  // Below `rich` there is no modal, so the form becomes the ask in words. The
  // person still knows exactly what is wanted and in what order.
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

  // ── Choices ─────────────────────────────────────────────────────────────
  // A select menu needs `rich`. Anywhere else it becomes a numbered list, with
  // each row's own fallback beside it so picking is still one action.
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

  // ── Paging ──────────────────────────────────────────────────────────────
  // Decided HERE but written last. Whether paging survives has to be known
  // before buttons are clamped, because page controls need slots out of the
  // same `maxButtons` the reply's own buttons are about to spend — and the line
  // it folds to has to land under those buttons' fallbacks rather than between
  // the list and the instructions for acting on it.
  let pageLine: string | undefined;
  if (out.paging) {
    const page = limit(out.paging.page, 1);
    // A `pageCount` below the page we are on is nonsense from somewhere
    // upstream; believing the larger of the two prints "page 3 of 3" instead of
    // the flatly impossible "page 3 of 1".
    const pageCount = Math.max(page, limit(out.paging.pageCount, 1));
    if (pageCount <= 1) {
      // One page is not paging. Dropping it here rather than asking every
      // adapter to check means a list that happened to fit never draws a dead
      // "next" button — on ANY tier, which is why this precedes the tier test.
      out.paging = undefined;
    } else if (caps.tier === "text" || maxButtons < 1) {
      // No buttons to turn a page with, so the turn becomes an instruction. The
      // command supplies its own syntax; core supplies only where you are.
      pageLine = `${pagePosition({ page, pageCount })} — ${out.paging.textFallback}`;
      out.paging = undefined;
    } else {
      // The surviving branch hands the ADAPTER the same floored numbers the
      // text line would have printed. Passing the caller's raw object through
      // was a real bug: a `page` of 0, 1.7 or NaN reached an adapter, which drew
      // "previous" as `page - 1`, and `decodeAction` then refused its own
      // freshly drawn button as "from an older Pendi". Sanitising for one tier
      // and not the other is worse than not sanitising at all, because it hides
      // where the bad value came from.
      out.paging = { ...out.paging, page, pageCount };
    }
  }

  // ── Actions ─────────────────────────────────────────────────────────────
  // Page controls come out of the same budget as everything else, so a reply
  // that stayed paged has fewer slots for its own buttons. Without this the
  // adapter was handed a full row of buttons AND a live `paging`, and had to
  // find room nobody reserved — which on Discord means the overflow row is
  // dropped silently and the page buttons simply vanish.
  const actionBudget = out.paging
    ? Math.max(0, maxButtons - PAGE_CONTROL_SLOTS)
    : maxButtons;

  let overflow: BotButton[] = [];
  if (out.actions && out.actions.length > 0) {
    // A platform that draws no buttons is a text platform as far as buttons are
    // concerned. Folding here rather than trying to fit them is what stops a
    // `maxButtons` of 0 from chunking a list into empty slices forever — which
    // it did, exhausting the heap in seconds. A budget spent down to nothing by
    // page controls lands in the same place, and for the same reason.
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

  // Overflow becomes follow-up replies rather than being dropped: the eleventh
  // to-do is not less real than the tenth. Each carries the same audience, and
  // is degraded in turn so its own overflow keeps chaining. Both caps are ≥ 1
  // to reach here, so both loops make progress.
  //
  // Cards before buttons, because cards are the answer and buttons are what you
  // do about it — a reader meeting "…and more:" wants the next rows before the
  // next verbs.
  //
  // Each tail carries the parent's `accent` as well as its `audience`, because
  // both are facts about the ANSWER rather than about one message of it: a
  // second message in a different colour from the first reads as a different
  // kind of thing. Spread conditionally rather than assigned like `audience`,
  // so a reply with no accent produces a follow-up with no such key at all —
  // the shape every caller written before this field had.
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
