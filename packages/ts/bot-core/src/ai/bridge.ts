// One conversational turn, folded into one editable message: every stream event
// updates a running `Reply`, which goes through a throttle into
// `ctx.reply.update`, and the last one to `finish`.
//
// **`lookups: false` is not optional politeness.** The server can delegate a
// media search back over the stream, expecting the CLIENT to run it (keyless,
// on the user's own IP) and answer via `POST /chat/lookup`. A bot has no
// browser and no user IP, and a caller that consumes the stream without a
// lookup handler and does not pass `false` leaves the turn waiting on an answer
// that never arrives — it STALLS instead of degrading.
//
// **A preview card is an offer, not a change.** Pendi's chat gates mutations
// behind a per-card confirm, so a preview becomes Confirm / Not now and nothing
// is written until the person presses.

import { PendiAiError, PendiApiError } from "@pendi/client";
import type { ChatCard } from "@pendi/types";
import { copy } from "../copy";
import type { BotCtx } from "../ctx";
import { capLimit } from "../replies";
import type { BotButton, BotCard, Reply } from "../replies";
import { clientClock } from "../time";
import { UpdateThrottle } from "./throttle";

/**
 * Read the HTTP status out of whatever `chatStream` threw.
 *
 * **It does NOT throw a `PendiApiError` for anything but 402/429**: every other
 * status becomes a plain `Error` reading `Pendi API <status> <statusText> for
 * /chat`, because the client's `chatStream` builds that string by hand instead
 * of going through `apiError`. So `err instanceof PendiApiError && err.status
 * === 409` never fires.
 *
 * Matching the message is unlovely and is what the client actually throws. The
 * `PendiApiError` arm stays first so this gets better the day `chatStream`
 * starts using `apiError()` like every other route.
 */
function chatErrorStatus(err: unknown): number | undefined {
  if (err instanceof PendiApiError) return err.status;
  if (err instanceof Error) {
    const m = /^Pendi API (\d{3})\b/.exec(err.message);
    if (m) return Number(m[1]);
  }
  return undefined;
}

/** Run one turn and stream it into `ctx.reply`. Returns the final reply as well
 *  as finishing it, so a caller wanting to log or post-process does not have to
 *  intercept the port. */
export async function runAiTurn(ctx: BotCtx, query: string): Promise<Reply> {
  const throttle = new UpdateThrottle<Reply>((r) => ctx.reply.update(r));

  let text = "";
  /** The tool currently running, cleared the moment it finishes — a bot still
   *  saying "searching…" after the search is a bot that is lying. */
  let activity: string | undefined;
  const previews: { card: Extract<ChatCard, { kind: "preview" }> }[] = [];
  const pickers: Extract<ChatCard, { kind: "media_picker" }>[] = [];
  const planDates: string[] = [];

  const frame = (): Reply => {
    const lines: string[] = [];
    if (text.trim()) lines.push(text.trim());
    else if (!activity) lines.push(copy.ai.thinking());
    if (activity) lines.push(copy.ai.working(activity));
    for (const d of planDates) lines.push(copy.ai.planUpdated(d));
    return { text: lines.join("\n\n") || copy.ai.thinking() };
  };

  try {
    for await (const ev of ctx.api.chatStream(query, ctx.signal, undefined, {
      lookups: false,
      client:
        clientClock(ctx.zone.timezone, new Date(ctx.zone.nowMs())) ?? null,
    })) {
      switch (ev.type) {
        case "text":
          text += ev.delta;
          throttle.push(frame());
          break;

        case "tool_start":
          activity = humanise(ev.name) ?? copy.ai.workingGeneric();
          throttle.push(frame());
          break;

        case "tool_result": {
          activity = undefined;
          if (ev.card?.kind === "preview") previews.push({ card: ev.card });
          else if (ev.card?.kind === "media_picker") pickers.push(ev.card);
          // A finished tool changed what the message shows — flush now rather
          // than letting a card sit invisible for the rest of the interval.
          throttle.push(frame());
          throttle.flushNow();
          break;
        }

        case "plan_updated":
          for (const d of ev.dates) {
            if (!planDates.includes(d)) planDates.push(d);
          }
          throttle.push(frame());
          break;

        case "lookup":
          // We asked for `lookups: false`, so this should not arrive —
          // answering would need a browser we do not have, and the server's own
          // timeout moves the turn on.
          break;

        case "error":
          text = text.trim()
            ? `${text.trim()}\n\n${copy.ai.streamError()}`
            : copy.ai.streamError();
          throttle.push(frame());
          break;

        case "done":
          throttle.flushNow();
          break;
      }
    }
  } catch (err) {
    await throttle.settle();
    const failure = await errorReply(ctx, err);
    await ctx.reply.finish(failure);
    return failure;
  }

  await throttle.settle();

  const final = frame();
  const followUps: Reply[] = [];

  // One preview rides on the main message and the rest become follow-ups.
  // `inlineTaken` rather than "does `final.actions` exist": a commit-less
  // legacy card has NO actions, so it takes the slot while leaving `actions`
  // undefined, and the next preview then overwrites it.
  let inlineTaken = false;
  for (const p of previews) {
    const row = await previewRow(ctx, p.card);
    if (!inlineTaken && row.actions && row.actions.length > 0) {
      final.card = row.card;
      final.actions = row.actions;
      inlineTaken = true;
    } else {
      followUps.push(row);
    }
  }

  for (const picker of pickers) {
    followUps.push(await pickerReply(ctx, picker));
  }

  if (followUps.length > 0) final.followUps = followUps;

  await ctx.reply.finish(final);
  return final;
}

/** A preview's Confirm / Not now pair. The commit payload is a `{ tool, input }`
 *  object, far past any button id budget, so it is stored and referenced by
 *  nonce. */
async function previewRow(
  ctx: BotCtx,
  card: Extract<ChatCard, { kind: "preview" }>,
): Promise<Reply> {
  if (!card.commit) {
    // Nothing to press: shown as a statement rather than with buttons that
    // could not work.
    return { text: card.title, card: previewCard(card) };
  }
  const nonce = await ctx.store.put(card.commit);
  const actions: BotButton[] = [
    {
      label: copy.ai.confirmButton,
      style: "primary",
      action: { kind: "ai.commit", nonce },
      // A nonce cannot be TYPED, so the fallback is the conversational door
      // rather than a wire id: with no buttons, you confirm by saying so.
      textFallback: `/pendi yes — ${card.title}`,
    },
    {
      label: copy.ai.dismissButton,
      style: "secondary",
      action: { kind: "ai.dismiss", nonce },
      textFallback: `/pendi not that one`,
    },
  ];
  return { text: card.title, card: previewCard(card), actions };
}

function previewCard(card: Extract<ChatCard, { kind: "preview" }>): BotCard {
  return {
    title: card.title,
    subtitle: `${card.action} · ${card.anchor}`,
    fields: card.fields.map((f) => ({ label: f.label, value: f.value })),
    // One change previewed on its own, so its art gets the full width rather
    // than the inset a row of several would need.
    ...(card.imageUrl
      ? {
          image: {
            url: card.imageUrl,
            prominence: "hero" as const,
            alt: card.title,
          },
        }
      : {}),
  };
}

/**
 * A media picker becomes a select — one row per tile, each carrying its own
 * commit payload — with the same tiles drawn as cards above it.
 *
 * Bounded BEFORE the loop, because every option offered costs a pending-store
 * entry, and by two DIFFERENT numbers: options to what a select takes, cards to
 * what the platform draws. Clamping them together costs somebody a way to pick
 * a title in order to avoid showing a row without a picture.
 */
async function pickerReply(
  ctx: BotCtx,
  card: Extract<ChatCard, { kind: "media_picker" }>,
): Promise<Reply> {
  const items = card.items.slice(0, capLimit(ctx.caps, "choiceOptions"));
  const withCards = capLimit(ctx.caps, "cards");

  const options = [];
  const cards: BotCard[] = [];
  for (const item of items) {
    const nonce = await ctx.store.put(item.commit);
    options.push({
      label: item.title,
      ...(item.subtitle ? { description: item.subtitle } : {}),
      action: { kind: "ai.commit" as const, nonce },
      textFallback: `/playlist add ${item.title}`,
    });
    if (cards.length < withCards) {
      cards.push({
        title: item.title,
        ...(item.subtitle ? { subtitle: item.subtitle } : {}),
        // Said out loud rather than inferred from the poster: `text` is the
        // heading OVER the tiles, and a picker whose items happen to have no
        // artwork is still a picker.
        role: "entry" as const,
        ...(item.imageUrl
          ? {
              image: {
                url: item.imageUrl,
                prominence: "inset" as const,
                alt: item.title,
              },
            }
          : {}),
      });
    }
  }

  return {
    text: "Which one?",
    ...(cards.length > 0
      ? {
          card: cards[0],
          ...(cards.length > 1 ? { cards: cards.slice(1) } : {}),
        }
      : {}),
    choices: { placeholder: copy.playlist.pickPlaceholder, options },
  };
}

/** Map a thrown error to the right warm answer. **The 402/429 split matters
 *  most:** an entitlement miss gets an upsell naming the doors that still work,
 *  because a person who thinks the bot is broken stops using the commands that
 *  never needed AI. A quota miss gets NO upsell — they are already paying. */
async function errorReply(ctx: BotCtx, err: unknown): Promise<Reply> {
  if (err instanceof PendiAiError) {
    if (err.isEntitlement) {
      return {
        text: copy.ai.entitlement(),
        actions: [
          {
            label: copy.ai.upgradeButton,
            style: "primary",
            url: ctx.links.upgradeUrl,
            textFallback: `See plans: ${ctx.links.upgradeUrl}`,
          },
        ],
      };
    }
    if (err.isQuota) return { text: copy.ai.quota() };
  }
  if (chatErrorStatus(err) === 409) return { text: copy.ai.busy() };
  return { text: copy.ai.streamError() };
}

/** Tool names are snake_case identifiers; the person sees a verb. An unmapped
 *  one falls back to a generic rather than to its own name de-underscored,
 *  which is an internal identifier wearing a thin disguise. */
function humanise(tool: string): string | undefined {
  const known: Record<string, string> = {
    get_day_plan: "Reading your day",
    add_event: "Adding it to your day",
    search_media: "Searching",
    track_media: "Adding to your playlist",
    create_todo: "Writing that down",
    get_weather: "Checking the weather",
  };
  return known[tool];
}

/** Commit one stored payload. Shared by the button and the picker, so both
 *  settle the same way. */
export async function commitStored(ctx: BotCtx, nonce: string): Promise<Reply> {
  // Single-use: a double tap finds nothing the second time, which is the
  // protection against committing twice.
  const payload = await ctx.store.take(nonce);
  if (!payload) return { text: copy.ai.cardGone() };
  const result = await ctx.api.commitToolCard(
    payload as { tool: string; input: Record<string, unknown> },
    clientClock(ctx.zone.timezone, new Date(ctx.zone.nowMs())) ?? null,
  );
  const lines = [copy.ai.committed(result.summary)];
  // `planUpdated` is a bare boolean — A plan moved, never WHICH day's — so the
  // date-less line says exactly what we know.
  if (result.planUpdated) lines.push(copy.ai.planUpdatedSomewhere());
  return { text: lines.join("\n") };
}

/** Settle one stored payload without applying it. */
export async function dismissStored(
  ctx: BotCtx,
  nonce: string,
): Promise<Reply> {
  const payload = await ctx.store.take(nonce);
  if (!payload) return { text: copy.ai.cardGone() };
  await ctx.api.dismissToolCard(
    payload as { tool: string; input: Record<string, unknown> },
  );
  return { text: copy.ai.dismissed() };
}
