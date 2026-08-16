// The command registry, and the parse that guards every handler.
//
// Every invocation goes through `dispatchCommand`, and every handler therefore
// receives arguments that its OWN schema accepted. A platform's parsing is not
// trusted: Discord validates types but not ranges, a text bridge validates
// nothing at all, and the handler should not have to know which one it is
// talking to.

import { z } from "zod";
import { copy } from "../copy";
import type { BotCtx } from "../ctx";
import type { Reply } from "../replies";
import type { CommandDescriptor, CommandSpec, SubcommandSpec } from "../spec";
import { describeCommand } from "../spec";
import { compareCommand } from "./compare.command";
import { dayCommand } from "./day.command";
import { focusCommand } from "./focus.command";
import { freeCommand } from "./free.command";
import { hangoutCommand } from "./hangout.command";
import { allowanceCommand } from "./allowance.command";
import { balanceCommand } from "./balance.command";
import { linkCommand } from "./link.command";
import { pendiCommand } from "./pendi.command";
import { playlistCommand } from "./playlist.command";
import { progressCommand } from "./progress.command";
import { projectCommand } from "./project.command";
import { releasesCommand } from "./releases.command";
import { remindCommand } from "./remind.command";
import { todoCommand } from "./todo.command";
import { trackCommand } from "./track.command";

/**
 * Every command, in the order a help listing should read them: connect first,
 * then the everyday verbs, then the conversational one.
 *
 * Within the middle, related pairs sit together — `/releases` beside
 * `/playlist` because one is what the other has been waiting for, `/project`
 * beside `/progress` because they log against the same steps, `/hangout` beside
 * `/free` because both answer "when are we all around". A help listing is read
 * top to bottom by somebody who does not yet know what any of it does, and
 * neighbours are the cheapest explanation there is.
 */
export const BOT_COMMANDS: CommandSpec[] = [
  linkCommand,
  todoCommand,
  trackCommand,
  compareCommand,
  playlistCommand,
  releasesCommand,
  progressCommand,
  projectCommand,
  dayCommand,
  balanceCommand,
  freeCommand,
  hangoutCommand,
  focusCommand,
  remindCommand,
  allowanceCommand,
  pendiCommand,
];

const byName = new Map(BOT_COMMANDS.map((c) => [c.name, c]));

/** Every command flattened for registration. Computed once at module load, so
 *  an argument built without `arg.*` throws where a developer sees it rather
 *  than on somebody's first invocation. */
export const BOT_COMMAND_DESCRIPTORS: CommandDescriptor[] =
  BOT_COMMANDS.map(describeCommand);

export function findCommand(name: string): CommandSpec | undefined {
  return byName.get(name);
}

/** Resolve a command (and subcommand) to the leaf that will run. */
export function resolveLeaf(
  command: string,
  subcommand?: string,
): { spec: CommandSpec; leaf: SubcommandSpec | CommandSpec } | undefined {
  const spec = byName.get(command);
  if (!spec) return undefined;
  if (!spec.subcommands) return { spec, leaf: spec };
  // A bare group falls back to its default branch where it declares one, so
  // `/link` keeps meaning what it has always meant now that `/link unlink`
  // exists beside it.
  const wanted = subcommand ?? spec.defaultSubcommand;
  const leaf = spec.subcommands.find((s) => s.name === wanted);
  return leaf ? { spec, leaf } : undefined;
}

/**
 * Parse and run one invocation.
 *
 * A validation failure becomes a warm usage line rather than a stack trace or a
 * dump of zod's issue array. The line names the fields that were wrong and what
 * they should be, because that is the only part the person can act on.
 */
export async function dispatchCommand(
  ctx: BotCtx,
  command: string,
  subcommand: string | undefined,
  raw: unknown,
): Promise<Reply> {
  const found = resolveLeaf(command, subcommand);
  // Not a stale BUTTON — nobody pressed anything. Somebody typed a command that
  // does not exist, or a group without its subcommand, and the useful answer is
  // what they could have typed instead. Built from the registry, so it cannot
  // list a command this build does not have.
  if (!found) return { text: unknownCommandReply(command) };

  const { leaf } = found;
  const schema = leaf.args;
  if (!schema || !leaf.handler) return { text: unknownCommandReply(command) };

  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) {
    return { text: copy.general.usage(usageLine(parsed.error)) };
  }
  return leaf.handler(ctx, parsed.data as Record<string, unknown>);
}

/**
 * What to say when a typed command does not resolve.
 *
 * A known group missing its subcommand gets that group's branches; anything
 * else gets the top-level list. Both are read off the registry rather than
 * written out, so a command added tomorrow appears here without anyone
 * remembering to add it.
 */
export function unknownCommandReply(command: string): string {
  const group = byName.get(command);
  if (group?.subcommands) {
    const names = group.subcommands.map((s) => `/${command} ${s.name}`);
    return copy.general.usageOptions(`/${command} needs one of`, names);
  }
  return copy.general.usageOptions(
    "I don't know that one. Here's what I can do",
    BOT_COMMANDS.map((c) => `/${c.name}`),
  );
}

/**
 * Turn a ZodError into one short sentence.
 *
 * Zod's own messages are precise and unreadable in a chat window ("Expected
 * number, received nan at amount"). What a person needs is the field name and
 * the rule, joined into something they can act on in one read.
 */
export function usageLine(error: z.ZodError): string {
  const parts = error.issues.slice(0, 3).map((issue) => {
    const field = issue.path.join(".") || "that";
    switch (issue.code) {
      case "invalid_type":
        return `${field} should be a ${describeExpected(issue)}`;
      case "too_small":
        return `${field} needs to be at least ${issue.minimum}`;
      case "too_big":
        return `${field} can be at most ${issue.maximum}`;
      case "invalid_value":
        return `${field} isn't one of the options`;
      default:
        return `${field} doesn't look right`;
    }
  });
  return `${parts.join(", and ")}.`;
}

function describeExpected(issue: z.core.$ZodIssueInvalidType): string {
  return issue.expected === "number" ? "number" : String(issue.expected);
}
