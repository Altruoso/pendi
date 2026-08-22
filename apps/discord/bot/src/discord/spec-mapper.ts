// A `BOT_COMMAND_DESCRIPTORS` entry and Discord's application-command JSON, in
// BOTH directions, in one file on purpose: registration and invocation are the
// same mapping read forwards and backwards. Split across two files, an adapter
// registers a `userRef` as a USER option and reads it back as a string — each
// half right on its own, and nothing failing until somebody tags a friend. Kept
// together, a new `ArgKind` is one switch that will not compile until both
// directions know about it.
//
// Nothing here talks to the network or to discord.js's client, which is why the
// tests need no gateway.

import {
  ApplicationCommandOptionType,
  ApplicationIntegrationType,
  InteractionContextType,
  type APIApplicationCommandBasicOption,
  type APIApplicationCommandOption,
  type RESTPostAPIChatInputApplicationCommandsJSONBody,
} from 'discord.js';
import type { ArgDescriptor, CommandDescriptor } from '@pendi/bot-core';
import { DISCORD_LAYOUT } from '../render/discord-limits';

/** Where Pendi can be used, stamped on every command. All three deliberately:
 *  the two DM contexts are where the bot is most useful, and `Guild` stays
 *  because that is where people already are. */
const CONTEXTS = [
  InteractionContextType.Guild,
  InteractionContextType.BotDM,
  InteractionContextType.PrivateChannel,
];

/** How Pendi can be installed. **The USER install is the one that matters for a
 *  day planner:** it travels with the person into every DM and every server,
 *  without an admin adding a bot to somewhere they do not run. */
const INTEGRATION_TYPES = [
  ApplicationIntegrationType.GuildInstall,
  ApplicationIntegrationType.UserInstall,
];

/** Discord's own limits, named so a violation reads as what it is. These are
 *  REGISTRATION limits: a slash command's argument cap and a select menu's row
 *  cap are both 25 today and are not the same number. */
const NAME_PATTERN = new RegExp(
  `^[-_a-z0-9]{1,${DISCORD_LAYOUT.commandNameLength}}$`,
);
const DESCRIPTION_MAX = DISCORD_LAYOUT.commandDescriptionLength;
const MAX_OPTIONS = DISCORD_LAYOUT.commandOptions;
const MAX_CHOICES = DISCORD_LAYOUT.commandChoices;

/** `UserRef.display`'s max in @pendi/bot-core (args.ts). Duplicated as a number
 *  because the core exports the schema and not the bound; if it ever exports
 *  the constant, import it instead. */
const USER_REF_DISPLAY_MAX = 80;

/** Thrown when a command cannot be expressed as Discord JSON. Fires during the
 *  boot-time sync, BEFORE anything is PUT, so an unacceptable argument shape is
 *  a startup failure naming the offender rather than an HTTP 400 whose body
 *  says `options[2].name`. */
export class UnmappableCommandError extends Error {
  constructor(what: string, why: string) {
    super(`Cannot register ${what}: ${why}`);
    this.name = 'UnmappableCommandError';
  }
}

/**
 * Where a set of commands is being registered. `contexts` and
 * `integration_types` are only meaningful for a GLOBAL command — a guild
 * command is already scoped to the server that installed it, so Discord neither
 * wants nor echoes them there, and a body carrying fields the response omits
 * can never compare equal. That re-PUTs the whole set on every boot.
 */
export type CommandScope = 'global' | 'guild';

/** Map every core command, in the core's own order — which is the order a help
 *  listing reads in. */
export function toApplicationCommands(
  descriptors: readonly CommandDescriptor[],
  scope: CommandScope = 'global',
): RESTPostAPIChatInputApplicationCommandsJSONBody[] {
  return descriptors.map((descriptor) =>
    toApplicationCommand(descriptor, scope),
  );
}

export function toApplicationCommand(
  descriptor: CommandDescriptor,
  scope: CommandScope = 'global',
): RESTPostAPIChatInputApplicationCommandsJSONBody {
  const name = requireName(descriptor.name, `command "${descriptor.name}"`);
  const description = requireDescription(
    descriptor.description,
    `command "${name}"`,
  );

  const options: APIApplicationCommandOption[] = descriptor.subcommands
    ? descriptor.subcommands.map((sub) => ({
        type: ApplicationCommandOptionType.Subcommand,
        name: requireName(sub.name, `subcommand "${name} ${sub.name}"`),
        description: requireDescription(
          sub.description,
          `subcommand "${name} ${sub.name}"`,
        ),
        options: mapArgs(sub.args, `${name} ${sub.name}`),
      }))
    : mapArgs(descriptor.args ?? [], name);

  if (options.length > MAX_OPTIONS) {
    throw new UnmappableCommandError(
      `command "${name}"`,
      `${options.length} options, over Discord's ${MAX_OPTIONS}`,
    );
  }

  return {
    name,
    description,
    options,
    // Global only — see {@link CommandScope}.
    ...(scope === 'global'
      ? { contexts: CONTEXTS, integration_types: INTEGRATION_TYPES }
      : {}),
  };
}

/** Map one leaf's arguments. **Required options are sorted to the front:**
 *  Discord rejects a command whose required option follows an optional one, and
 *  the core's schemas are written in the order that reads well. A stable sort
 *  keeps each group in its authored order. */
function mapArgs(
  args: readonly ArgDescriptor[],
  owner: string,
): APIApplicationCommandBasicOption[] {
  if (args.length > MAX_OPTIONS) {
    throw new UnmappableCommandError(
      `"${owner}"`,
      `${args.length} arguments, over Discord's ${MAX_OPTIONS} options`,
    );
  }
  const required = args.filter((a) => a.required);
  const optional = args.filter((a) => !a.required);
  return [...required, ...optional].map((a) => mapArg(a, owner));
}

function mapArg(
  a: ArgDescriptor,
  owner: string,
): APIApplicationCommandBasicOption {
  const where = `argument "${owner} ${a.name}"`;
  const base = {
    name: requireName(a.name, where),
    description: requireDescription(a.desc, where),
    required: a.required,
  };

  switch (a.kind) {
    case 'string':
      return {
        ...base,
        type: ApplicationCommandOptionType.String,
        ...(a.min != null ? { min_length: a.min } : {}),
        ...(a.max != null ? { max_length: a.max } : {}),
      };

    case 'integer':
      return {
        ...base,
        type: ApplicationCommandOptionType.Integer,
        ...(a.min != null ? { min_value: a.min } : {}),
        ...(a.max != null ? { max_value: a.max } : {}),
      };

    case 'number':
      return {
        ...base,
        type: ApplicationCommandOptionType.Number,
        ...(a.min != null ? { min_value: a.min } : {}),
        ...(a.max != null ? { max_value: a.max } : {}),
      };

    case 'boolean':
      return { ...base, type: ApplicationCommandOptionType.Boolean };

    case 'choice': {
      const choices = a.choices ?? [];
      if (choices.length === 0) {
        throw new UnmappableCommandError(where, 'a choice with no options');
      }
      if (choices.length > MAX_CHOICES) {
        throw new UnmappableCommandError(
          where,
          `${choices.length} choices, over Discord's ${MAX_CHOICES}`,
        );
      }
      // The label and the wire value are the same string, because the core's
      // enums are already written for humans.
      return {
        ...base,
        type: ApplicationCommandOptionType.String,
        choices: choices.map((c) => ({ name: c, value: c })),
      };
    }

    case 'date':
      // **Discord has no date option.** A picker here would mean picking a
      // TIMEZONE, which is what the core refuses to do (args.ts, `arg.date`);
      // the core validates the `YYYY-MM-DD` shape with a warm usage line.
      return { ...base, type: ApplicationCommandOptionType.String };

    case 'userRef':
      // The value comes back as a SNOWFLAKE, never a Pendi id — resolving one
      // to a person is friendship-gated and happens server-side (docs/BOT.md
      // § "Resolving somebody a person tagged").
      return { ...base, type: ApplicationCommandOptionType.User };

    default: {
      // An `ArgKind` this adapter has not learned. Failing at SYNC time is the
      // point: the alternative is a command registered without an argument.
      const unknown: never = a.kind;
      throw new UnmappableCommandError(
        where,
        `unknown argument kind ${String(unknown)}`,
      );
    }
  }
}

function requireName(name: string, where: string): string {
  const lowered = name.toLowerCase();
  if (!NAME_PATTERN.test(lowered)) {
    throw new UnmappableCommandError(
      where,
      `"${name}" is not a valid Discord name (lowercase a-z, 0-9, - and _, ` +
        `1-${DISCORD_LAYOUT.commandNameLength} chars)`,
    );
  }
  return lowered;
}

function requireDescription(description: string, where: string): string {
  const trimmed = description.trim();
  if (!trimmed || trimmed.length > DESCRIPTION_MAX) {
    throw new UnmappableCommandError(
      where,
      `a description must be 1-${DESCRIPTION_MAX} characters (got ${trimmed.length})`,
    );
  }
  return trimmed;
}

/** The shape this file reads off an interaction. Structural rather than
 *  `CommandInteractionOption`, so the tests hand in plain objects and the
 *  mapping stays testable without a gateway. A real discord.js option
 *  satisfies it. */
export interface RawInteractionOption {
  name: string;
  type: ApplicationCommandOptionType;
  value?: string | number | boolean;
  user?: { id: string; username: string };
  options?: readonly RawInteractionOption[];
}

/** Read an invocation back into the flat object the core's zod schema parses.
 *  **The core re-validates everything, and that is not redundancy:** Discord
 *  enforces types but not RANGES, and a `date` is a plain string to it. */
export function argsFromOptions(options: readonly RawInteractionOption[]): {
  subcommand?: string;
  args: Record<string, unknown>;
} {
  let leaves = options;
  let subcommand: string | undefined;

  // Descend through the group/subcommand wrappers Discord nests the real
  // options inside. Two levels is all the API has, and all the core needs.
  for (let depth = 0; depth < 2; depth++) {
    const wrapper = leaves.find(
      (o) =>
        o.type === ApplicationCommandOptionType.Subcommand ||
        o.type === ApplicationCommandOptionType.SubcommandGroup,
    );
    if (!wrapper) break;
    if (wrapper.type === ApplicationCommandOptionType.Subcommand) {
      subcommand = wrapper.name;
    }
    leaves = wrapper.options ?? [];
  }

  const args: Record<string, unknown> = {};
  for (const opt of leaves) {
    if (opt.type === ApplicationCommandOptionType.User) {
      if (!opt.user) continue;
      // A `UserRef`, never a Pendi id — see `mapArg`'s userRef case.
      args[opt.name] = {
        platformUserId: opt.user.id,
        // Clipped rather than left for the core to reject: it re-validates, so
        // over-long is a warm usage line — but a usage line about a name the
        // person never TYPED is nonsense.
        display: opt.user.username.slice(0, USER_REF_DISPLAY_MAX),
      };
      continue;
    }
    if (opt.value !== undefined) args[opt.name] = opt.value;
  }

  return { ...(subcommand ? { subcommand } : {}), args };
}

/** Reduce a command payload — ours or one Discord handed back — to the fields
 *  that decide whether a re-registration is needed. Discord echoes commands
 *  with an id, a version, a guild id and a pile of defaults it filled in, so
 *  comparing RAW JSON differs on every boot and re-PUTs the whole set forever,
 *  burning a sharply rate-limited endpoint to change nothing. */
export function normalizeCommand(command: unknown): unknown {
  const c = command as Record<string, unknown>;
  return {
    name: c.name,
    description: c.description,
    options: normalizeOptions(c.options),
    contexts: sortedNumbers(c.contexts),
    integration_types: sortedNumbers(c.integration_types),
  };
}

function normalizeOptions(options: unknown): unknown[] {
  if (!Array.isArray(options)) return [];
  return options.map((raw) => {
    const o = raw as Record<string, unknown>;
    return {
      type: o.type,
      name: o.name,
      description: o.description,
      required: o.required === true,
      choices: Array.isArray(o.choices)
        ? o.choices.map((c) => {
            const choice = c as Record<string, unknown>;
            return { name: choice.name, value: choice.value };
          })
        : [],
      min_value: o.min_value ?? null,
      max_value: o.max_value ?? null,
      min_length: o.min_length ?? null,
      max_length: o.max_length ?? null,
      options: normalizeOptions(o.options),
    };
  });
}

function sortedNumbers(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return [...(value as number[])].sort((a, b) => a - b);
}
