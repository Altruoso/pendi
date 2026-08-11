// What a command IS, described once so every platform can register it.
//
// A spec is data plus one function. The data is enough for an adapter to build
// whatever registration payload its platform wants (Discord's JSON, a help
// string, a regex router); the function is the product logic, and it is the
// only part that ever changes when a feature does.

import type { z } from "zod";
import type { ArgDescriptor } from "./args";
import { walkArgs } from "./args";
import type { BotAction } from "./actions/types";
import type { BotCtx } from "./ctx";
import type { Reply } from "./replies";

/**
 * A command's argument schema: a FLAT `z.object` of `arg.*` fields.
 *
 * Flat is a platform constraint, not a style preference — a slash command has
 * no representation for a nested object, so a nested schema would validate here
 * and be unregisterable there. `walkArgs` enforces the `arg.*` half at load
 * time.
 */
export type ArgsSchema = z.ZodObject;

/** Parsed arguments as the registry sees them, once the authoring type has been
 *  erased. Every handler is invoked with the output of its OWN schema — see
 *  {@link defineSubcommand} for why that is sound. */
export type ParsedArgs = Record<string, unknown>;

/**
 * One leaf command — either a whole command (`/day`) or one branch of a group
 * (`/todo add`).
 *
 * `description` is held to 100 characters. Unlike every other cap in this
 * package that number is NOT on {@link ReplyCapabilities}, and deliberately
 * cannot be: a description is registration-time text on a STATIC registry, and
 * one `BOT_COMMANDS` serves every adapter in the process at once. There is no
 * per-adapter answer available — the same string is handed to a chat platform
 * and a text bridge simultaneously — so it is held to the tightest ceiling
 * among the surfaces we target rather than clamped per render.
 *
 * It is a good discipline regardless: a command whose purpose needs a paragraph
 * is probably two commands.
 */
export interface SubcommandSpec {
  name: string;
  description: string;
  args: ArgsSchema;
  handler(ctx: BotCtx, args: ParsedArgs): Promise<Reply>;
}

/**
 * A top-level command: either a leaf itself (`args` + `handler`) or a group of
 * subcommands. Never both — a platform that has to choose between "run the
 * group" and "run a subcommand" has an ambiguity we would have created.
 */
export type CommandSpec = {
  name: string;
  description: string;
  /**
   * Whether the person must be connected before this runs.
   *
   * Defaults to TRUE, and only `/link` sets it false. Defaulting the other way
   * would mean a new command is unguarded until somebody remembers — and the
   * failure mode of forgetting is a handler calling the API with no session,
   * which is a crash instead of a warm prompt.
   */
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
      /**
       * Which branch a bare invocation means.
       *
       * Discord will not let anybody type a group without a subcommand, so on
       * that platform this never fires. Everywhere else it does: a text bridge,
       * an IRC relay or a help listing can all say `/link`, and answering "that
       * needs one of: /link status, /link unlink" to somebody who typed the
       * command exactly as it is documented would be the bot being pedantic
       * about its own internal shape.
       */
      defaultSubcommand?: string;
    }
);

/**
 * Author a leaf command with its arguments fully typed.
 *
 * **The erasure here is the only cast of its kind in the package, and it is
 * sound for one reason: dispatch parses the invocation with `spec.args` and
 * calls the handler with THAT result.** So the value a handler receives is
 * always `z.infer<S>` for its own `S`, whatever the registry's erased type
 * says. Doing it here, once, is what keeps the same cast from appearing in
 * every command file — where each copy would be a separate opportunity to
 * pass the wrong schema.
 */
export function defineSubcommand<S extends ArgsSchema>(spec: {
  name: string;
  description: string;
  args: S;
  handler(ctx: BotCtx, args: z.infer<S>): Promise<Reply>;
}): SubcommandSpec {
  return spec as unknown as SubcommandSpec;
}

/** The same erasure for a top-level leaf command. See
 *  {@link defineSubcommand} for the soundness argument. */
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

/**
 * A command flattened for registration: every leaf, with its arguments already
 * walked.
 *
 * An adapter builds its platform payload from this rather than from the spec,
 * so the reflection over zod happens once at load instead of once per adapter.
 */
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
 *  built without `arg.*`, at module load, where a developer can see it. */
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

// ── Actions ────────────────────────────────────────────────────────────────

/**
 * The handler for one button kind.
 *
 * Narrowed to its own action variant, so a spec cannot accidentally read a
 * field belonging to a different button.
 *
 * `submit` is how an action asks for more input: return a Reply carrying a form
 * whose id is this same action re-encoded, and the submission comes back here
 * with the values. That is why a form has no routing of its own — it IS an
 * action, mid-conversation.
 */
export interface ActionSpec<K extends BotAction["kind"] = BotAction["kind"]> {
  kind: K;
  run(ctx: BotCtx, action: Extract<BotAction, { kind: K }>): Promise<Reply>;
  /** Handle this action's form submission, when it draws one. `values` is raw
   *  from the platform; the spec validates it with its own schema, because only
   *  it knows what it asked for. */
  submit?(
    ctx: BotCtx,
    action: Extract<BotAction, { kind: K }>,
    values: Record<string, string>,
  ): Promise<Reply>;
}
