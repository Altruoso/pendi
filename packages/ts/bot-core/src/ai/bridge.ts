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
import { capLimit } from "../replies";
import type { BotButton, BotCard, Reply } from "../replies";
import { UpdateThrottle } from "./throttle";

/**
 * Read the HTTP status out of whatever `chatStream` threw.
 *
 * It does NOT throw a `PendiApiError` for anything but 402/429: every other
 * status becomes a plain `Error` whose message is
 * `Pendi API <status> <statusText> for /chat` (see the client's `chatStream`,
 * which builds that string by hand instead of going through `apiError`). So a
 * branch written as `err instanceof PendiApiError && err.status === 409` never
 * fires, and the "one sec, still mid-thought" reply was dead code.
 *
 * Matching the message is unlovely, and it is what the client actually throws.
 * The `PendiApiError` arm is kept first so this keeps working — and gets
 * better — the day `chatStream` starts using `apiError()` like every other
 * route. That fix is recorded for post-merge; it is not ours to make here.
 */
function chatErrorStatus(err: unknown): number | undefined {
  if (err instanceof PendiApiError) return err.status;
  if (err instanceof Error) {
    const m = /^Pendi API (\d{3})\b/.exec(err.message);
    if (m) return Number(m[1]);
  }
  return undefined;
}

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

  // A Reply has exactly ONE card slot, so exactly one preview can ride on the
  // main message and the rest become follow-ups. Two things have to be true to
  // take it, and the second one is the bug this replaced: a commit-less legacy
  // card has no actions, so it used to occupy the slot while leaving
  // `final.actions` undefined — and the next preview, seeing no actions, took
  // the slot again and overwrote it. Two changes offered, one shown.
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
      // A nonce cannot be typed, so the fallback is the conversational door
      // rather than a wire id: on a surface with no buttons, you confirm by
      // saying so, and /pendi is a real command that carries it.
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
    // One change, previewed on its own — so its art gets the full width rather
    // than the inset a row of several would need. The server sends this for
    // media previews and it used to be dropped on the floor here, which is how
    // "add Frieren to your playlist" arrived as a wall of words about a show
    // with a poster nobody saw.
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
 * commit payload — with the same tiles drawn as cards above it, so the pictures
 * the server sent are actually visible while you choose.
 *
 * Bounded before the loop the way `/playlist add` is, and by two different
 * numbers. Every option offered costs a pending-store entry, so the OPTIONS are
 * held to what a select will take; the CARDS are held to what the platform will
 * draw, which is smaller. Clamping them together would cost somebody a way to
 * pick a title in order to avoid showing a row without a picture — and a
 * picture is the thing we are allowed to run out of.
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
        // A tile is one row of the picker, not the answer to the question —
        // `text` here is "Which one?", the heading OVER the tiles, and folding
        // it into one would caption that title with somebody else's question.
        // Said out loud rather than inferred from the poster, because a picker
        // whose items happen to have no artwork is still a picker.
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
  if (chatErrorStatus(err) === 409) return { text: copy.ai.busy() };
  return { text: copy.ai.streamError() };
}

/**
 * Tool names are snake_case identifiers; the person sees a verb.
 *
 * An unmapped tool falls back to a warm generic rather than to its own name
 * with the underscores swapped. `set_understanding_narrative` de-underscored is
 * still `set understanding narrative` — an internal identifier wearing a thin
 * disguise, which is exactly the backend leaking into the UI that DESIGN.md's
 * "show, don't tell" rules out. This line is on screen for under a second; it
 * does not need to be specific, it needs to be human.
 */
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
  // Single-use: a double tap finds nothing the second time, which is exactly
  // the protection we want against committing twice.
  const payload = await ctx.store.take(nonce);
  if (!payload) return { text: copy.ai.cardGone() };
  const result = await ctx.api.commitToolCard(
    payload as { tool: string; input: Record<string, unknown> },
  );
  const lines = [copy.ai.committed(result.summary)];
  // `planUpdated` is a bare boolean — it says A plan moved, never WHICH day's.
  // Naming today here was a guess, and wrong for every commit that shifted
  // tomorrow. The date-less line says exactly what we know.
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
