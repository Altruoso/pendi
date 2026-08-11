// `/remind` — the oldest idiom a chat bot has, and the one with the least room
// for error.
//
// Delivery is already solved: reminders are rows the API sweeps once a minute,
// so nothing here schedules anything. The whole job of this file is turning
// "tomorrow 9am" into the right instant, and being honest when it can't.
//
// ── Why the echo is not decoration ──────────────────────────────────────────
//
// Every other command in this package can be wrong on screen and corrected by
// running it again. This one cannot: a reminder filed for the wrong day is a
// message that never arrives, and the person finds out by missing the thing.
// So `set` replies with the moment it UNDERSTOOD, in words, in their own zone —
// "Wednesday 12 August at 09:00" — rather than "done". A misparse then costs
// somebody two seconds of reading instead of the thing they were reminding
// themselves about.
//
// That is also why commands/when.ts refuses rather than guesses, and why the
// refusals are four different sentences: "I couldn't read that" and "that's
// already gone" send a person to two different fixes, and collapsing them would
// make the interesting one invisible.
//
// ── No model in the loop ────────────────────────────────────────────────────
//
// A natural-language field is exactly where an LLM looks tempting. AI.md's rule
// settles it: AI is an accelerator, never the door. A reminder that only parses
// when a key is configured is a capability behind the LLM, so `<when>` is a
// deterministic grammar and stays one. `/pendi` remains free to set a reminder
// conversationally on top of the same endpoint — that is the accelerator, and
// this is the door.

import { z } from "zod";
import type { Reminder } from "@pendi/types";
import { arg } from "../args";
import { copy } from "../copy";
import { matchByName } from "../match";
import { subjectLabel } from "./labels";
import { defineSubcommand } from "../spec";
import type { CommandSpec } from "../spec";
import { buttonBudget, capLimit } from "../replies";
import type {
  BotButton,
  BotChoiceOption,
  Reply,
  ReplyCapabilities,
} from "../replies";
import type { BotCtx } from "../ctx";
import { localOf, nowFrom, parseWhen, type WhenRefusal } from "./when";

/** How many waiting reminders one message shows before deferring to the app.
 *  The same figure `/todo list` settled on, for the same reason: a chat message
 *  listing forty of anything is a wall somebody scrolls past. */
const LIST_CAP = 10;

/** Longest reminder text. `Reminder.message` has no ceiling of its own, and a
 *  chat argument is a place people paste things. */
const MAX_MESSAGE = 200;

/** Longest `when` expression. The grammar has no use for more, and bounding the
 *  input bounds the tokeniser that walks it. */
const MAX_WHEN = 60;

const setArgs = z.object({
  what: arg.string({
    desc: "What to nudge you about",
    min: 1,
    max: MAX_MESSAGE,
  }),
  when: arg.string({
    desc: 'When — "in 20 minutes", "tomorrow 9am", "friday", "18:30"',
    min: 1,
    max: MAX_WHEN,
  }),
});

const set = defineSubcommand({
  name: "set",
  description: "Ask Pendi to nudge you about something",
  args: setArgs,
  async handler(ctx, a): Promise<Reply> {
    const when = parseWhen(a.when, nowFrom(ctx.zone));
    if (!when.ok) return { text: refusal(when.reason, a.when) };

    const reminder = await ctx.api.createReminder({
      message: a.what,
      dueAt: when.instant,
      // Chat is the channel this one was set from, so it is the channel it
      // belongs on. Email is a separate preference and not one a slash command
      // should switch on somebody's behalf.
      email: false,
    });

    return {
      text: copy.remind.set(
        reminder.message,
        copy.when.moment(when.date, when.minutes),
      ),
      // The undo, offered where the mistake would be noticed. `/todo add` draws
      // its Done button for the same reason: the moment after a write is the
      // one moment the person is certain to still be looking.
      actions: [dismissButton(reminder, ctx.caps)],
    };
  },
});

const listArgs = z.object({});

const list = defineSubcommand({
  name: "list",
  description: "See what Pendi is holding for you",
  args: listArgs,
  async handler(ctx): Promise<Reply> {
    const waiting = sortByDue(await ctx.api.getReminders());
    if (waiting.length === 0) return { text: copy.remind.listEmpty() };

    const shown = waiting.slice(0, LIST_CAP);
    const lines = shown.map((r) => copy.remind.line(r.message, moment(r, ctx)));
    if (waiting.length > shown.length) {
      lines.push(copy.remind.andMore(waiting.length - shown.length));
    }

    const reply: Reply = {
      text: [
        copy.remind.listHeader(shown.length, waiting.length),
        ...lines,
      ].join("\n"),
    };

    // A handful gets a button each; more than that gets one select. Twelve
    // buttons is harder to read than a list plus a picker — the shape
    // `/todo list` arrived at, kept the same here so the two lists feel like
    // one product rather than two authors.
    if (shown.length <= buttonBudget(ctx.caps)) {
      reply.actions = shown.map((r) => dismissButton(r, ctx.caps));
    } else {
      reply.choices = {
        placeholder: copy.remind.pickPlaceholder,
        options: shown.map((r) => dismissOption(r, ctx)),
      };
    }
    return reply;
  },
});

const clearArgs = z.object({
  what: arg.string({
    desc: "Which one — part of the wording is enough",
    min: 1,
    max: MAX_MESSAGE,
  }),
});

/**
 * The typed door behind the Clear button.
 *
 * Every button in this package needs one — a text-only surface has no buttons,
 * so an affordance reachable only by tapping is a feature that silently does
 * not exist there.
 */
const clear = defineSubcommand({
  name: "clear",
  description: "Clear a reminder you no longer need",
  args: clearArgs,
  async handler(ctx, a): Promise<Reply> {
    const waiting = await ctx.api.getReminders();
    if (waiting.length === 0) return { text: copy.remind.listEmpty() };

    const hit = matchByName(waiting, a.what, (r) => r.message);
    if (hit.kind === "one") return dismissReminder(ctx, hit.item.id);
    if (hit.kind === "many") {
      return {
        text: copy.remind.pickPlaceholder,
        choices: {
          placeholder: copy.remind.pickPlaceholder,
          options: hit.items.map((r) => dismissOption(r, ctx)),
        },
      };
    }
    // Nothing matched. It may well have been cleared already, from the app or
    // another device, and "I can't find it" to somebody who dealt with it an
    // hour ago is a small insult — the same courtesy `/todo done` extends.
    return { text: copy.remind.alreadyGone() };
  },
});

/**
 * Clear one reminder by id, re-reading it first.
 *
 * Shared by the command and the button, and the re-read is the reason: a button
 * outlives the message it was drawn on, and a reminder cleared on a phone in the
 * meantime should produce a warm acknowledgement rather than a second write at a
 * row that has gone.
 */
export async function dismissReminder(
  ctx: BotCtx,
  reminderId: string,
): Promise<Reply> {
  const current = (await ctx.api.getReminders()).find(
    (r) => r.id === reminderId,
  );
  // Absent means dismissed (the API hides those) or deleted. Both are the same
  // event to the person: it is not waiting for them any more.
  if (!current) return { text: copy.remind.alreadyGone() };
  await ctx.api.dismissReminder(reminderId);
  return { text: copy.remind.dismissed(current.message) };
}

/** Which refusal, in words. One sentence each — see when.ts for why four. */
function refusal(reason: WhenRefusal, input: string): string {
  switch (reason) {
    case "ambiguous-date":
      return copy.when.ambiguousDate();
    case "past":
      return copy.when.past();
    case "too-far":
      return copy.when.tooFar();
    case "unclear":
      return copy.when.unclear(input);
  }
}

/**
 * Soonest first.
 *
 * Ascending by the instant, which puts anything already delivered-but-uncleared
 * at the top — and that is the useful end, because those are the rows a person
 * opened this list to deal with. No separate "overdue" bucket and no emphasis:
 * a reminder that has fired is a normal state, not a failure to be flagged.
 */
function sortByDue(reminders: Reminder[]): Reminder[] {
  return [...reminders].sort((a, b) => (a.dueAt < b.dueAt ? -1 : 1));
}

/** One reminder's moment, in the person's own zone. A raw ISO string would be
 *  the right instant shown as the wrong number for everyone outside UTC. */
function moment(r: Reminder, ctx: BotCtx): string {
  const local = localOf(r.dueAt, ctx.zone.timezone);
  // A row whose `dueAt` will not parse still deserves to be listed and cleared;
  // it simply cannot say when. Dropping it would hide a reminder the person can
  // see in the app, which is worse than a line without a time on it.
  return local ? copy.when.moment(local.date, local.minutes) : "";
}

/** Named, because a list of six reminders drawing six buttons all reading
 *  "Clear" is six coin flips. */
function dismissButton(r: Reminder, caps: ReplyCapabilities): BotButton {
  return {
    label: subjectLabel(
      copy.remind.dismissButton,
      r.message,
      capLimit(caps, "labelChars"),
    ),
    style: "secondary",
    action: { kind: "reminder.dismiss", reminderId: r.id },
    textFallback: `/remind clear ${r.message}`,
  };
}

function dismissOption(r: Reminder, ctx: BotCtx): BotChoiceOption {
  const at = moment(r, ctx);
  return {
    label: r.message,
    ...(at ? { description: at } : {}),
    action: { kind: "reminder.dismiss", reminderId: r.id },
    textFallback: `/remind clear ${r.message}`,
  };
}

export const remindCommand: CommandSpec = {
  name: "remind",
  description: "Ask Pendi to nudge you about something later",
  subcommands: [set, list, clear],
  // **No `defaultSubcommand`, and that is the considered choice.**
  //
  // Every other default in the registry points at a leaf whose arguments are
  // all optional, so a bare invocation is a complete one. `set` is the opposite:
  // it needs two strings, so defaulting to it turned a bare `/remind` into a
  // failed parse, and the failed parse into "Not quite — what should be a
  // string, and when should be a string" — zod's vocabulary, on a surface
  // copy.ts's own header forbids it on.
  //
  // Without the default, `unknownCommandReply` answers "/remind needs one of:
  // /remind set, /remind list, /remind clear", which is what that function is
  // for. An earlier revision justified the default by `/remind buy milk
  // tomorrow 9am`, which cannot work on any surface: `dispatchCommand` takes
  // structured arguments and nothing in this package splits free text into
  // `{what, when}`.
};
