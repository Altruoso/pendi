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

import type { BotAction } from "./actions/types";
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
  actions?: BotButton[];
  choices?: BotChoices;
  form?: BotForm;
  /** Absent means private. See {@link ReplyAudience}. */
  audience?: ReplyAudience;
  followUps?: Reply[];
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

/** Render a card as plain lines — the shape `text` takes when no card can be
 *  drawn. Exported because an adapter with a half-tier (a card but no fields)
 *  may want the same folding for part of it. */
export function cardToLines(card: BotCard, maxFields?: number): string[] {
  const lines = [card.title];
  if (card.subtitle) lines.push(card.subtitle);
  const cap = limit(maxFields, Number.MAX_SAFE_INTEGER);
  for (const f of (card.fields ?? []).slice(0, cap)) {
    lines.push(`${f.label}: ${f.value}`);
  }
  return lines;
}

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

  // ── Card ────────────────────────────────────────────────────────────────
  if (out.card) {
    if (caps.tier === "text") {
      text = appendLines(text, cardToLines(out.card, maxCardFields));
      out.card = undefined;
    } else if (out.card.fields && out.card.fields.length > maxCardFields) {
      out.card = {
        ...out.card,
        fields: out.card.fields.slice(0, maxCardFields),
      };
    }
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

  // ── Actions ─────────────────────────────────────────────────────────────
  let overflow: BotButton[] = [];
  if (out.actions && out.actions.length > 0) {
    // A platform that draws no buttons is a text platform as far as buttons are
    // concerned. Folding here rather than trying to fit them is what stops a
    // `maxButtons` of 0 from chunking a list into empty slices forever — which
    // it did, exhausting the heap in seconds.
    if (caps.tier === "text" || maxButtons < 1) {
      text = appendLines(
        text,
        out.actions.map((b) => `→ ${b.textFallback}`),
      );
      out.actions = undefined;
    } else {
      const clamped = out.actions.map((b) => clampButton(b, maxLabel));
      overflow = clamped.slice(maxButtons);
      out.actions = clamped.slice(0, maxButtons);
    }
  }

  out.text = text;

  // Overflow buttons become follow-up replies rather than being dropped: the
  // eleventh to-do is not less real than the tenth. Each carries the same
  // audience, and is degraded in turn so its own overflow keeps chaining.
  // `maxButtons` is ≥ 1 to reach here, so this always makes progress.
  const tail: Reply[] = [];
  while (overflow.length > 0) {
    const chunk = overflow.slice(0, maxButtons);
    overflow = overflow.slice(maxButtons);
    tail.push({ text: "…and more:", actions: chunk, audience: out.audience });
  }

  const existing = (out.followUps ?? []).map((r) => degrade(r, caps));
  const all = [...tail, ...existing];
  out.followUps = all.length > 0 ? all : undefined;

  return out;
}
