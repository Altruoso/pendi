// What a command IS, described once so every platform can register it: data
// plus one function. The data is enough for an adapter to build whatever
// registration payload its platform wants; the function is the product logic.

import type { z } from "zod";
import type { ArgDescriptor } from "./args";
import { walkArgs } from "./args";
import type { BotAction } from "./actions/types";
import type { BotCtx } from "./ctx";
import type { Reply } from "./replies";

/** A command's argument schema: a FLAT `z.object` of `arg.*` fields. **Flat is
 *  a platform constraint, not a style preference** — a slash command has no
 *  representation for a nested object, so a nested schema validates here and is
 *  unregisterable there. `walkArgs` enforces the `arg.*` half at load. */
export type ArgsSchema = z.ZodObject;

/** Parsed arguments as the registry sees them, once the authoring type is
 *  erased. Every handler is invoked with the output of its OWN schema — see
 *  {@link defineSubcommand} for why that is sound. */
export type ParsedArgs = Record<string, unknown>;

/**
 * One leaf command — a whole command (`/day`) or one branch of a group.
 *
 * `description` is held to 100 characters, and unlike every other cap here that
 * number is NOT on `ReplyCapabilities` and cannot be: a description is
 * registration-time text on a STATIC registry, one `BOT_COMMANDS` serving every
 * adapter in the process at once. So it is held to the tightest ceiling among
 * the surfaces we target rather than clamped per render.
 */
export interface SubcommandSpec {
  name: string;
  description: string;
  args: ArgsSchema;
  handler(ctx: BotCtx, args: ParsedArgs): Promise<Reply>;
}

/** A top-level command: a leaf, or a group of subcommands. **Never both** — a
 *  platform choosing between "run the group" and "run a subcommand" has an
 *  ambiguity we created. */
export type CommandSpec = {
  name: string;
  description: string;
  /** Whether the person must be connected before this runs. **Defaults to
   *  TRUE**, only `/link` setting it false: the other way round, a new command
   *  is unguarded until somebody remembers, and forgetting means a handler
   *  calling the API with no session — a crash instead of a warm prompt. */
  requiresLink?: boolean;
} & (
  | {
      args: ArgsSchema;
      handler(ctx: BotCtx, args: ParsedArgs): Promise<Reply>;
      subcommands?: undefined;
    }
  | {
      args?: undefined;
      handler?: undefined;
      subcommands: SubcommandSpec[];
      /** Which branch a bare invocation means. Discord will not let anybody
       *  type a group without a subcommand, so it never fires there — but a
       *  text bridge or a help listing can say `/link`, and being pedantic
       *  about our own internal shape at somebody typing the command exactly
       *  as documented is not an answer. */
      defaultSubcommand?: string;
    }
);

/** Author a leaf command with its arguments fully typed. **The erasure is sound
 *  for one reason: dispatch parses the invocation with `spec.args` and calls
 *  the handler with THAT result**, so a handler always receives `z.infer<S>`
 *  for its own `S`. Done here once, so the cast does not appear in every
 *  command file as a separate chance to pass the wrong schema. */
export function defineSubcommand<S extends ArgsSchema>(spec: {
  name: string;
  description: string;
  args: S;
  handler(ctx: BotCtx, args: z.infer<S>): Promise<Reply>;
}): SubcommandSpec {
  return spec as unknown as SubcommandSpec;
}

/** The same erasure for a top-level leaf command. See {@link defineSubcommand}
 *  for the soundness argument. */
export function defineCommand<S extends ArgsSchema>(spec: {
  name: string;
  description: string;
  args: S;
  requiresLink?: boolean;
  handler(ctx: BotCtx, args: z.infer<S>): Promise<Reply>;
}): CommandSpec {
  return spec as unknown as CommandSpec;
}

/** True unless the spec explicitly opts out. */
export function requiresLink(spec: CommandSpec): boolean {
  return spec.requiresLink !== false;
}

/** A command flattened for registration. An adapter builds its platform payload
 *  from this rather than from the spec, so the reflection over zod happens once
 *  at load instead of once per adapter. */
export interface CommandDescriptor {
  name: string;
  description: string;
  requiresLink: boolean;
  /** Present when the command is a leaf. */
  args?: ArgDescriptor[];
  /** Present when the command is a group. */
  subcommands?: {
    name: string;
    description: string;
    args: ArgDescriptor[];
  }[];
}

/** Flatten one spec for an adapter. Throws (via `walkArgs`) on an argument
 *  built without `arg.*`, at MODULE LOAD, where a developer can see it. */
export function describeCommand(spec: CommandSpec): CommandDescriptor {
  const base = {
    name: spec.name,
    description: spec.description,
    requiresLink: requiresLink(spec),
  };
  if (spec.subcommands) {
    return {
      ...base,
      subcommands: spec.subcommands.map((s) => ({
        name: s.name,
        description: s.description,
        args: walkArgs(s.args),
      })),
    };
  }
  return { ...base, args: walkArgs(spec.args) };
}

/**
 * The handler for one button kind, narrowed to its own action variant so a spec
 * cannot read a field belonging to a different button.
 *
 * `submit` is how an action asks for more input: return a Reply carrying a form
 * whose id is this same action re-encoded, and the submission comes back here
 * with the values — which is why a form has no routing of its own.
 */
export interface ActionSpec<K extends BotAction["kind"] = BotAction["kind"]> {
  kind: K;
  run(ctx: BotCtx, action: Extract<BotAction, { kind: K }>): Promise<Reply>;
  /** Handle this action's form submission. `values` is RAW from the platform;
   *  the spec validates it with its own schema, because only it knows what it
   *  asked for. */
  submit?(
    ctx: BotCtx,
    action: Extract<BotAction, { kind: K }>,
    values: Record<string, string>,
  ): Promise<Reply>;
}
