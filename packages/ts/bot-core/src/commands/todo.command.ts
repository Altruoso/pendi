// `/todo` — add, list, complete.
//
// The list is capped at ten. That is not a rendering limit, it is a product
// one: a chat message listing forty to-dos is a wall somebody scrolls past, and
// the app is a better place to face forty of anything. Ten plus "and N more"
// tells the truth without turning a glance into a chore.

import { z } from "zod";
import type { Todo } from "@pendi/types";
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

/** How many open to-dos a list message shows before deferring to the app. */
const LIST_CAP = 10;
const addArgs = z.object({
  title: arg.string({ desc: "What needs doing", min: 1, max: 200 }),
  deadline: arg.date({ desc: "Due date (YYYY-MM-DD)" }).optional(),
  priority: arg
    .choice({
      desc: "How much it matters",
      choices: ["highest", "high", "normal", "low"],
    })
    .optional(),
});

/** The wire form is an int 0–3 (0 = most important); the words are for people.
 *  Absent leaves it unset, which the server defaults on its own. */
const PRIORITY_VALUE: Record<string, number> = {
  highest: 0,
  high: 1,
  normal: 2,
  low: 3,
};

const add = defineSubcommand({
  name: "add",
  description: "Add something to your to-do list",
  args: addArgs,
  async handler(ctx, args): Promise<Reply> {
    const todo = await ctx.api.createTodo({
      title: args.title,
      ...(args.deadline ? { deadline: args.deadline } : {}),
      ...(args.priority ? { priority: PRIORITY_VALUE[args.priority] } : {}),
      emailReminder: false,
    });
    return {
      text: copy.todo.added(todo.title),
      actions: [doneButton(todo, ctx.caps)],
    };
  },
});

const listArgs = z.object({});

const list = defineSubcommand({
  name: "list",
  description: "See what's still open",
  args: listArgs,
  async handler(ctx): Promise<Reply> {
    const open = sortOpen(await ctx.api.getTodos());
    if (open.length === 0) return { text: copy.todo.listEmpty() };

    const shown = open.slice(0, LIST_CAP);
    const lines = shown.map((t) => `• ${t.title}${deadlineNote(t)}`);
    if (open.length > shown.length) {
      lines.push(copy.todo.andMore(open.length - shown.length));
    }

    const reply: Reply = {
      text: [copy.todo.listHeader(shown.length, open.length), ...lines].join(
        "\n",
      ),
    };

    // A handful gets a button each; more than that gets one select, because a
    // dozen buttons is worse to read than a list plus a picker.
    if (shown.length <= buttonBudget(ctx.caps)) {
      reply.actions = shown.map((t) => doneButton(t, ctx.caps));
    } else {
      reply.choices = {
        placeholder: copy.todo.pickPlaceholder,
        options: shown.map(doneOption),
      };
    }
    return reply;
  },
});

const doneArgs = z.object({
  title: arg.string({
    desc: "Which one — part of the title is enough",
    min: 1,
  }),
});

const done = defineSubcommand({
  name: "done",
  description: "Tick something off",
  args: doneArgs,
  async handler(ctx, args): Promise<Reply> {
    const all = await ctx.api.getTodos();
    const open = sortOpen(all);
    const hit = matchByName(open, args.title, (t) => t.title);

    if (hit.kind === "one") return completeTodo(ctx, hit.item.id);

    if (hit.kind === "many") {
      return {
        text: copy.todo.ambiguous(args.title),
        choices: {
          placeholder: copy.todo.pickPlaceholder,
          options: hit.items.map(doneOption),
        },
      };
    }

    // Nothing open matched — but it may already be done, and saying "couldn't
    // find it" to somebody who finished it an hour ago is a small insult.
    const settled = matchByName(
      all.filter((t) => t.status === "done"),
      args.title,
      (t) => t.title,
    );
    if (settled.kind === "one") {
      return { text: copy.todo.alreadyDone(settled.item.title) };
    }
    return { text: copy.todo.notFound(args.title) };
  },
});

/**
 * Complete a to-do by id, re-reading it first.
 *
 * Shared by the command and the Done button, and the re-read is why: a button
 * can be pressed days after it was drawn, from a message that scrolled back,
 * long after the to-do was ticked off on a phone. Re-reading turns that into a
 * warm acknowledgement instead of a redundant write.
 */
export async function completeTodo(
  ctx: BotCtx,
  todoId: string,
): Promise<Reply> {
  const current = (await ctx.api.getTodos()).find((t) => t.id === todoId);
  if (!current) return { text: copy.todo.notFound(todoId) };
  if (current.status === "done") {
    return { text: copy.todo.alreadyDone(current.title) };
  }
  const updated = await ctx.api.updateTodo(todoId, { status: "done" });
  return { text: copy.todo.done(updated.title) };
}

/** Open only, most-pressing first: priority ascending (0 is highest), then
 *  soonest deadline, then oldest — so the top of the list is the thing most
 *  worth doing rather than the thing most recently typed. */
function sortOpen(todos: Todo[]): Todo[] {
  return todos
    .filter((t) => t.status !== "done")
    .sort((a, b) => {
      const pa = a.priority ?? 2;
      const pb = b.priority ?? 2;
      if (pa !== pb) return pa - pb;
      const da = a.deadline ?? "9999-12-31";
      const db = b.deadline ?? "9999-12-31";
      if (da !== db) return da < db ? -1 : 1;
      return a.createdAt < b.createdAt ? -1 : 1;
    });
}

/** A deadline is stated, never dramatised — no "overdue!", no red. The date is
 *  the whole message; the person knows what today is. */
function deadlineNote(t: Todo): string {
  return t.deadline ? ` — ${t.deadline}` : "";
}

/** Named, because a list of ten to-dos used to draw ten buttons all reading
 *  "Done ✓" — and the one you meant was somewhere among them. */
function doneButton(t: Todo, caps: ReplyCapabilities): BotButton {
  return {
    label: subjectLabel(
      copy.todo.doneButton,
      t.title,
      capLimit(caps, "labelChars"),
    ),
    style: "secondary",
    action: { kind: "todo.done", todoId: t.id },
    textFallback: `/todo done ${t.title}`,
  };
}

function doneOption(t: Todo): BotChoiceOption {
  return {
    label: t.title,
    ...(t.deadline ? { description: `Due ${t.deadline}` } : {}),
    action: { kind: "todo.done", todoId: t.id },
    textFallback: `/todo done ${t.title}`,
  };
}

export const todoCommand: CommandSpec = {
  name: "todo",
  description: "Add, list and complete to-dos",
  subcommands: [add, list, done],
};
