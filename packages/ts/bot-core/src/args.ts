// Command arguments, described once and rendered everywhere. A platform has to
// be TOLD about them before anybody types one, so an argument is a zod schema
// that also CARRIES its own description; `walkArgs` reads that back out and an
// adapter turns the result into whatever its platform wants.
//
// **A command's args are a FLAT `z.object` of these constructors and nothing
// else.** Nesting has no representation in a slash command, so a nested object
// parses fine here and is unregisterable there — the flatness is the contract.
//
// **`userRef` bends that once and is not really an exception.** Its value is an
// object, but a platform still registers it as a SINGLE user-typed option and
// the adapter expands what comes back into that shape before dispatch. One
// option in, one option out. Nothing else in this file may follow it.

import { z } from "zod";

/** How an adapter should render an argument. Anything richer than this set is a
 *  `choice` in disguise. */
export type ArgKind =
  | "string"
  | "integer"
  | "number"
  | "boolean"
  | "choice"
  | "date"
  | "userRef";

/** The metadata an argument schema carries alongside its validation.
 *  `botArg: true` is the marker `walkArgs` looks for, which is how a command
 *  reaching for a bare `z.string()` fails LOUDLY at registration instead of
 *  silently registering an option with no description. */
export interface BotArgMeta {
  botArg: true;
  kind: ArgKind;
  /** One short line, shown in the platform's own argument hint. */
  desc: string;
  choices?: readonly string[];
  min?: number;
  max?: number;
  /** Zod's metadata registry is an open record, so this shape has to be one
   *  too. Present for assignability only — nothing reads it. */
  [extra: string]: unknown;
}

/** One argument, flattened for an adapter to register. `required` is COMPUTED
 *  from the schema rather than declared, so an argument that gains a
 *  `.optional()` cannot forget to say so in two places. */
export interface ArgDescriptor {
  name: string;
  kind: ArgKind;
  desc: string;
  required: boolean;
  choices?: readonly string[];
  min?: number;
  max?: number;
}

/** A reference to somebody on the PLATFORM — never a Pendi id. Turning a handle
 *  into a Pendi identity is a user-authed, friendship-gated lookup (docs/BOT.md
 *  § "Resolving somebody a person tagged"), and keeping the ARGUMENT
 *  platform-shaped is what stops a command quietly accepting a Pendi user id
 *  typed by hand — a people-search primitive with the gate off. */
export const UserRef = z.object({
  platformUserId: z.string().min(1).max(64),
  /** What the platform showed for them, for warm copy. Absent is fine: the
   *  reply says "them" rather than inventing a name. */
  display: z.string().max(80).optional(),
});
export type UserRef = z.infer<typeof UserRef>;

/** Options every constructor accepts; `desc` is the only required one, because
 *  an argument nobody can read is an argument nobody can use. */
interface BaseOpts {
  desc: string;
}

function tag<T extends z.ZodType>(schema: T, meta: BotArgMeta): T {
  return schema.meta(meta) as T;
}

/**
 * The argument constructors. Every command's schema is built from these and
 * nothing else — see the flatness rule at the top of this file.
 */
export const arg = {
  string(opts: BaseOpts & { min?: number; max?: number }) {
    let s = z.string();
    if (opts.min != null) s = s.min(opts.min);
    if (opts.max != null) s = s.max(opts.max);
    return tag(s, {
      botArg: true,
      kind: "string",
      desc: opts.desc,
      ...(opts.min != null ? { min: opts.min } : {}),
      ...(opts.max != null ? { max: opts.max } : {}),
    });
  },

  integer(opts: BaseOpts & { min?: number; max?: number }) {
    let s = z.number().int();
    if (opts.min != null) s = s.min(opts.min);
    if (opts.max != null) s = s.max(opts.max);
    return tag(s, {
      botArg: true,
      kind: "integer",
      desc: opts.desc,
      ...(opts.min != null ? { min: opts.min } : {}),
      ...(opts.max != null ? { max: opts.max } : {}),
    });
  },

  number(opts: BaseOpts & { min?: number; max?: number }) {
    let s = z.number();
    if (opts.min != null) s = s.min(opts.min);
    if (opts.max != null) s = s.max(opts.max);
    return tag(s, {
      botArg: true,
      kind: "number",
      desc: opts.desc,
      ...(opts.min != null ? { min: opts.min } : {}),
      ...(opts.max != null ? { max: opts.max } : {}),
    });
  },

  boolean(opts: BaseOpts) {
    return tag(z.boolean(), {
      botArg: true,
      kind: "boolean",
      desc: opts.desc,
    });
  },

  /** A closed set. The adapter renders it as the platform's native picker, so
   *  the user never has to spell a value correctly. */
  choice<const T extends readonly [string, ...string[]]>(
    opts: BaseOpts & { choices: T },
  ) {
    return tag(z.enum(opts.choices), {
      botArg: true,
      kind: "choice",
      desc: opts.desc,
      choices: opts.choices,
    });
  },

  /** A calendar day as `YYYY-MM-DD` — the shape every Pendi date endpoint
   *  speaks. Validated as a pattern, not parsed into a `Date`: a bot that
   *  turns a day into an instant has already picked a timezone, and it is
   *  rarely the user's (see time.ts). */
  date(opts: BaseOpts) {
    return tag(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"), {
      botArg: true,
      kind: "date",
      desc: opts.desc,
    });
  },

  /** Somebody on this platform. See {@link UserRef} for why this is never a
   *  Pendi id. */
  userRef(opts: BaseOpts) {
    return tag(UserRef, { botArg: true, kind: "userRef", desc: opts.desc });
  },
};

/** Read an argument's metadata back, or null if the schema was never tagged. */
function readMeta(schema: z.ZodType): BotArgMeta | null {
  const meta = schema.meta() as Partial<BotArgMeta> | undefined;
  return meta?.botArg === true ? (meta as BotArgMeta) : null;
}

/**
 * Flatten a command's argument object into the list an adapter registers.
 *
 * Optionality is read from the schema (`safeParse(undefined)` succeeding is the
 * definition of optional, and it covers `.optional()`, `.default()` and unions
 * alike without this file having to know which wrapper was used).
 *
 * Throws on an untagged field. That is deliberate and it fires at module load,
 * where a developer sees it — the alternative is a command that registers an
 * option with an empty description and is rejected by the platform at deploy
 * time, or worse, accepted and shown blank to a user.
 */
export function walkArgs(schema: z.ZodObject): ArgDescriptor[] {
  const out: ArgDescriptor[] = [];
  for (const [name, field] of Object.entries(schema.shape)) {
    const inner = field as z.ZodType;
    // `.optional()`/`.default()` wrap the tagged schema, and zod does not carry
    // metadata through a wrapper — so look at the wrapper first, then unwrap.
    const meta = readMeta(inner) ?? readMeta(unwrap(inner));
    if (!meta) {
      throw new Error(
        `Argument "${name}" was not built with \`arg.*\` — every bot argument ` +
          `needs a description, so a platform can show one.`,
      );
    }
    out.push({
      name,
      kind: meta.kind,
      desc: meta.desc,
      required: !inner.safeParse(undefined).success,
      ...(meta.choices ? { choices: meta.choices } : {}),
      ...(meta.min != null ? { min: meta.min } : {}),
      ...(meta.max != null ? { max: meta.max } : {}),
    });
  }
  return out;
}

/** Peel `.optional()` / `.default()` / `.nullable()` down to the schema the
 *  metadata was attached to. */
function unwrap(schema: z.ZodType): z.ZodType {
  let cur = schema;
  for (let i = 0; i < 10; i++) {
    const def = (cur as { _zod?: { def?: { innerType?: z.ZodType } } })._zod
      ?.def?.innerType;
    if (!def) break;
    cur = def;
  }
  return cur;
}
