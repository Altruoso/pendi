// The translation layer between a `BOT_COMMAND_DESCRIPTORS` entry and Discord's
// application-command JSON — in BOTH directions, in one file on purpose.
//
// Registration and invocation are the same mapping read forwards and backwards.
// Splitting them across two files is how an adapter ends up registering a
// `userRef` as a USER option and then reading it back as a string: each half
// looks right on its own, and nothing fails until somebody tags a friend. Kept
// together, a new `ArgKind` is one switch that will not compile until both
// directions know about it.
//
// Nothing here talks to the network or to discord.js's client — it is plain
// data in, plain data out, which is why the tests need no gateway.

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

/**
 * Where Pendi can be used, stamped on every command.
 *
 * All three, deliberately. A person's day belongs to them, and the two DM
 * contexts are where the bot is most useful — the laptop is shut, the guild is
 * irrelevant, and the answer is nobody else's business. `Guild` stays because
 * that is where people already are.
 */
const CONTEXTS = [
  InteractionContextType.Guild,
  InteractionContextType.BotDM,
  InteractionContextType.PrivateChannel,
];

/**
 * How Pendi can be installed: onto a server, or onto a person.
 *
 * A user install is the one that matters for a day planner — it travels with
 * the person into every DM and every server, without an admin having to add a
 * bot to somewhere they do not run.
 */
const INTEGRATION_TYPES = [
  ApplicationIntegrationType.GuildInstall,
  ApplicationIntegrationType.UserInstall,
];

/**
 * Discord's own limits, named so a violation reads as what it is.
 *
 * These are REGISTRATION limits and live in `DISCORD_LAYOUT` beside the
 * rendering ones — a slash command's argument cap and a select menu's row cap
 * are both 25 today and are not the same number. See render/discord-limits.ts.
 */
const NAME_PATTERN = new RegExp(
  `^[-_a-z0-9]{1,${DISCORD_LAYOUT.commandNameLength}}$`,
);
const DESCRIPTION_MAX = DISCORD_LAYOUT.commandDescriptionLength;
const MAX_OPTIONS = DISCORD_LAYOUT.commandOptions;
const MAX_CHOICES = DISCORD_LAYOUT.commandChoices;

/** `UserRef.display`'s max in @pendi/bot-core (args.ts). Duplicated as a number
 *  because the core exports the schema, not the bound; if it ever exports the
 *  constant, this should import it instead. */
const USER_REF_DISPLAY_MAX = 80;

/**
 * Thrown when a command cannot be expressed as Discord JSON.
 *
 * It fires during the boot-time sync, before anything is PUT — so an argument
 * shape Discord will not accept is a startup failure with the offending name in
 * it, rather than an HTTP 400 whose body says `options[2].name` and nothing
 * else.
 */
export class UnmappableCommandError extends Error {
  constructor(what: string, why: string) {
    super(`Cannot register ${what}: ${why}`);
    this.name = 'UnmappableCommandError';
  }
}

// ── Forwards: descriptors → Discord JSON ───────────────────────────────────

/**
 * Where a set of commands is being registered.
 *
 * `contexts` and `integration_types` describe where an app may be USED and how
 * it may be INSTALLED, which are only meaningful for a globally-registered
 * command. A guild command is already scoped to the one server that installed
 * it, so Discord neither wants nor echoes them there — and a body carrying
 * fields the response omits can never compare equal, which would re-PUT the
 * whole set on every boot of every dev machine.
 */
export type CommandScope = 'global' | 'guild';

/** Map every core command. The order is the core's, which is the order a help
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

/**
 * Map one leaf's arguments.
 *
 * **Required options are sorted to the front.** Discord rejects a command whose
 * required option follows an optional one, and the core's schemas are written
 * in the order that reads well rather than in the order Discord demands. A
 * stable sort keeps each group in its authored order, so the only thing that
 * moves is what has to.
 */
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
      // Rendered as the platform's native picker, so nobody has to spell a
      // value correctly — the label and the wire value are the same string
      // because the core's enums are already written for humans.
      return {
        ...base,
        type: ApplicationCommandOptionType.String,
        choices: choices.map((c) => ({ name: c, value: c })),
      };
    }

    case 'date':
      // A plain string. Discord has no date option, and the core validates the
      // `YYYY-MM-DD` shape with a warm usage line — turning it into a picker
      // here would mean picking a timezone, which is exactly what the core
      // refuses to do (bot-core args.ts, `arg.date`).
      return { ...base, type: ApplicationCommandOptionType.String };

    case 'userRef':
      // A native user picker. The value comes back as a snowflake, never as a
      // Pendi id — resolving one to a person is friendship-gated and happens
      // server-side (docs/BOT.md § "Resolving somebody a person tagged").
      return { ...base, type: ApplicationCommandOptionType.User };

    default: {
      // An `ArgKind` this adapter has not learned yet. Failing here, at sync
      // time, is the point: the alternative is a command registered without one
      // of its arguments.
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

// ── Backwards: a Discord interaction → the core's raw args ─────────────────

/**
 * The shape this file reads off an interaction.
 *
 * Structural rather than `CommandInteractionOption`, so the tests can hand in
 * plain objects and the mapping stays testable without a gateway connection. A
 * real discord.js option satisfies it.
 */
export interface RawInteractionOption {
  name: string;
  type: ApplicationCommandOptionType;
  value?: string | number | boolean;
  user?: { id: string; username: string };
  options?: readonly RawInteractionOption[];
}

/**
 * Read an invocation back into the flat object the core's zod schema parses.
 *
 * The core re-validates everything this produces, and that is not redundancy:
 * Discord enforces types but not ranges, and a `date` is a plain string to it.
 * The adapter's job is to name the fields; the schema's job is to judge them.
 */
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
      // A `UserRef`, never a Pendi id — see `mapArg`'s userRef case. The
      // display name is warmth for the reply and nothing more; absent is fine.
      args[opt.name] = {
        platformUserId: opt.user.id,
        // 80 is `UserRef.display`'s own max in @pendi/bot-core's args.ts. The
        // core re-validates this, so over-long would be a warm usage line
        // rather than a crash — but a usage line about a name the person never
        // typed would be nonsense, so it is clipped to fit here instead.
        display: opt.user.username.slice(0, USER_REF_DISPLAY_MAX),
      };
      continue;
    }
    if (opt.value !== undefined) args[opt.name] = opt.value;
  }

  return { ...(subcommand ? { subcommand } : {}), args };
}

// ── Comparison: is what Discord holds what we would register? ──────────────

/**
 * Reduce a command payload — ours or one Discord handed back — to the fields
 * that decide whether a re-registration is needed.
 *
 * Discord echoes commands with an id, a version, a guild id and a pile of
 * defaults it filled in. Comparing raw JSON would therefore differ on every
 * boot and re-PUT the whole set forever, which burns a sharply rate-limited
 * endpoint to change nothing.
 */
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
