// One conversational turn, folded into one editable message.
//
// The chat stream is a sequence of events; a chat message is one thing that
// changes. This file is the fold between them: every event updates a running
// `Reply`, the running reply goes through a throttle into `ctx.reply.update`,
// and the last one goes to `finish`.
//
// Two things are load-bearing and easy to get wrong:
//
// **`lookups: false`.** The server can delegate a media search back over the
// stream, expecting the CLIENT to run it (keyless, on the user's own IP) and
// answer via `POST /chat/lookup`. A bot cannot: it has no browser and no user
// IP. Passing `false` tells the server not to ask — and it is not optional
// politeness. A caller that consumes the stream without a lookup handler and
// does NOT pass `false` leaves the turn waiting on an answer that will never
// arrive, and it stalls instead of degrading.
//
// **A preview card is an offer, not a change.** Pendi's chat gates mutations
// behind a per-card confirm, and the bot honours that exactly: a preview
// becomes Confirm / Not now, and nothing is written until the person presses.
// The commit payload is too big for a button id, so it goes to the pending
// store and the button carries a nonce.

import { PendiAiError, PendiApiError } from "@pendi/client";
import type { ChatCard } from "@pendi/types";
import { copy } from "../copy";
import type { BotCtx } from "../ctx";
import type { BotButton, Reply } from "../replies";
import { UpdateThrottle } from "./throttle";

/** How many preview cards get buttons on the main message before the rest move
 *  into follow-ups. Two rows is a message; six is a form. */
const PREVIEWS_INLINE = 2;

/**
 * Run one turn and stream it into `ctx.reply`.
 *
 * Returns the final reply as well as finishing it, so a caller that wants to
 * log or post-process the answer does not have to intercept the port.
 */
export async function runAiTurn(ctx: BotCtx, query: string): Promise<Reply> {
  const throttle = new UpdateThrottle<Reply>((r) => ctx.reply.update(r));

  let text = "";
  /** The tool currently running, shown as a transient activity line and
   *  cleared the moment it finishes — a bot that keeps saying "searching…"
   *  after the search is a bot that is lying. */
  let activity: string | undefined;
  const previews: { card: Extract<ChatCard, { kind: "preview" }> }[] = [];
  let pickers: Extract<ChatCard, { kind: "media_picker" }>[] = [];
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
    })) {
      switch (ev.type) {
        case "text":
          text += ev.delta;
          throttle.push(frame());
          break;

        case "tool_start":
          activity = humanise(ev.name);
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
          // We asked for `lookups: false`, so this should not arrive. If it
          // does, ignoring it is right: answering would need a browser we
          // don't have, and the server's own timeout will move the turn on.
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

  // Build the final message: the prose, then one button row per preview, with
  // the overflow (and every picker) as follow-ups.
  const final = frame();
  const followUps: Reply[] = [];

  for (const [i, p] of previews.entries()) {
    const row = await previewRow(ctx, p.card);
    if (i < PREVIEWS_INLINE && !final.actions) {
      final.card = previewCard(p.card);
      final.actions = row.actions;
    } else {
      followUps.push(row);
    }
  }

  for (const picker of pickers) {
    followUps.push(await pickerReply(ctx, picker));
  }
  pickers = [];

  if (followUps.length > 0) final.followUps = followUps;

  await ctx.reply.finish(final);
  return final;
}

/** A preview's Confirm / Not now pair. The commit payload is stored and
 *  referenced by nonce — it is a `{ tool, input }` object, far past any button
 *  id budget. */
async function previewRow(
  ctx: BotCtx,
  card: Extract<ChatCard, { kind: "preview" }>,
): Promise<Reply> {
  if (!card.commit) {
    // A legacy card with no commit payload has nothing to press; show it as a
    // statement rather than drawing buttons that could not work.
    return { text: card.title, card: previewCard(card) };
  }
  const nonce = await ctx.store.put(card.commit);
  const actions: BotButton[] = [
    {
      label: copy.ai.confirmButton,
      style: "primary",
      action: { kind: "ai.commit", nonce },
      textFallback: `Confirm: ${card.title}`,
    },
    {
      label: copy.ai.dismissButton,
      style: "secondary",
      action: { kind: "ai.dismiss", nonce },
      textFallback: `Skip: ${card.title}`,
    },
  ];
  return { text: card.title, card: previewCard(card), actions };
}

function previewCard(card: Extract<ChatCard, { kind: "preview" }>) {
  return {
    title: card.title,
    subtitle: `${card.action} · ${card.anchor}`,
    fields: card.fields.map((f) => ({ label: f.label, value: f.value })),
  };
}

/** A media picker becomes a select — one row per tile, each carrying its own
 *  commit payload. */
async function pickerReply(
  ctx: BotCtx,
  card: Extract<ChatCard, { kind: "media_picker" }>,
): Promise<Reply> {
  const options = [];
  for (const item of card.items) {
    const nonce = await ctx.store.put(item.commit);
    options.push({
      label: item.title.slice(0, 100),
      ...(item.subtitle ? { description: item.subtitle.slice(0, 100) } : {}),
      action: { kind: "ai.commit" as const, nonce },
      textFallback: `Add ${item.title}`,
    });
  }
  return {
    text: "Which one?",
    choices: { placeholder: copy.playlist.pickPlaceholder, options },
  };
}

/**
 * Map a thrown error to the right warm answer.
 *
 * The 402/429 split is the one that matters most. An entitlement miss gets an
 * upsell that names the doors that still work — because they DO all still work,
 * and a person who thinks the bot is broken will stop using the nine commands
 * that never needed AI. A quota miss gets no upsell at all: they are already
 * paying, and selling to somebody mid-sentence because they used the thing they
 * bought is exactly the pressure PRODUCT.md rules out.
 */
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
  if (err instanceof PendiApiError && err.status === 409) {
    return { text: copy.ai.busy() };
  }
  return { text: copy.ai.streamError() };
}

/** Tool names are snake_case identifiers; the person sees a verb. Unknown
 *  tools degrade to their own name un-mangled rather than to a generic
 *  "working…", which at least says something true. */
function humanise(tool: string): string {
  const known: Record<string, string> = {
    get_day_plan: "Reading your day",
    add_event: "Adding it to your day",
    search_media: "Searching",
    track_media: "Adding to your playlist",
    create_todo: "Writing that down",
    get_weather: "Checking the weather",
  };
  return known[tool] ?? tool.replace(/_/g, " ");
}

/** Commit one stored payload. Shared by the button and the picker, so both
 *  settle the same way. */
export async function commitStored(ctx: BotCtx, nonce: string): Promise<Reply> {
  // Single-use: a double tap finds nothing the second time, which is exactly
  // the protection we want against committing twice.
  const payload = await ctx.store.take(nonce);
  if (!payload) return { text: copy.ai.cardGone() };
  const result = await ctx.api.commitToolCard(
    payload as { tool: string; input: Record<string, unknown> },
  );
  const lines = [copy.ai.committed(result.summary)];
  if (result.planUpdated) lines.push(copy.ai.planUpdated(ctx.zone.today()));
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
