import {
  ApplicationCommandOptionType,
  ApplicationIntegrationType,
  InteractionContextType,
} from 'discord.js';
import {
  BOT_COMMAND_DESCRIPTORS,
  type CommandDescriptor,
} from '@pendi/bot-core';
import {
  argsFromOptions,
  normalizeCommand,
  toApplicationCommand,
  toApplicationCommands,
  UnmappableCommandError,
  type RawInteractionOption,
} from './spec-mapper';

const leaf = (over: Partial<CommandDescriptor> = {}): CommandDescriptor => ({
  name: 'demo',
  description: 'A demo command',
  requiresLink: true,
  args: [],
  ...over,
});

describe('toApplicationCommands — the real command set', () => {
  it('maps every core command without throwing', () => {
    const mapped = toApplicationCommands(BOT_COMMAND_DESCRIPTORS);
    expect(mapped).toHaveLength(BOT_COMMAND_DESCRIPTORS.length);
    expect(mapped.map((c) => c.name)).toEqual(
      BOT_COMMAND_DESCRIPTORS.map((c) => c.name),
    );
  });

  it('stamps both install contexts and all three surfaces on every command', () => {
    for (const command of toApplicationCommands(BOT_COMMAND_DESCRIPTORS)) {
      expect(command.integration_types).toEqual([
        ApplicationIntegrationType.GuildInstall,
        ApplicationIntegrationType.UserInstall,
      ]);
      expect(command.contexts).toEqual([
        InteractionContextType.Guild,
        InteractionContextType.BotDM,
        InteractionContextType.PrivateChannel,
      ]);
    }
  });

  it('surfaces every subcommand the core declares, with no list of its own', () => {
    // The proof that a new core branch reaches Discord without anybody editing
    // this adapter — `/link unlink`, `/playlist ep` and now `/playlist pursue`
    // arrived exactly this way. The last one is the carousel's "Start counting"
    // button spelled as a command: the button and the typed door are the same
    // capability, so the day the core grew one it had to grow both, and this
    // literal is the witness that the second half landed here for free.
    const mapped = toApplicationCommands(BOT_COMMAND_DESCRIPTORS);
    const branches = (name: string) =>
      (mapped.find((c) => c.name === name)?.options ?? [])
        .filter((o) => o.type === ApplicationCommandOptionType.Subcommand)
        .map((o) => o.name);

    expect(branches('link')).toEqual(['status', 'unlink']);
    expect(branches('playlist')).toEqual(['add', 'list', 'ep', 'pursue']);

    // …and every branch of every command, not just the two we went looking for.
    for (const descriptor of BOT_COMMAND_DESCRIPTORS) {
      expect(branches(descriptor.name)).toEqual(
        (descriptor.subcommands ?? []).map((s) => s.name),
      );
    }
  });

  it('registers the new /playlist ep argument as the core describes it', () => {
    const ep = (
      toApplicationCommands(BOT_COMMAND_DESCRIPTORS).find(
        (c) => c.name === 'playlist',
      )?.options ?? []
    ).find((o) => o.name === 'ep') as { options?: unknown[] };
    expect(ep.options?.[0]).toMatchObject({
      name: 'title',
      type: ApplicationCommandOptionType.String,
      required: true,
    });
  });

  it('omits both from a GUILD-scoped body', () => {
    // Discord does not echo them for a guild command — it has no say in where
    // an app may be installed — so sending them makes the registry's diff
    // permanently unequal. See command-registry.service.ts.
    for (const command of toApplicationCommands(
      BOT_COMMAND_DESCRIPTORS,
      'guild',
    )) {
      expect(command).not.toHaveProperty('contexts');
      expect(command).not.toHaveProperty('integration_types');
    }
  });

  it('is otherwise the same command in either scope', () => {
    const [globalFirst] = toApplicationCommands(BOT_COMMAND_DESCRIPTORS);
    const [guildFirst] = toApplicationCommands(
      BOT_COMMAND_DESCRIPTORS,
      'guild',
    );
    expect(guildFirst).toEqual({
      name: globalFirst?.name,
      description: globalFirst?.description,
      options: globalFirst?.options,
    });
  });

  it('never puts a required option after an optional one', () => {
    const walk = (
      options: readonly {
        type: number;
        required?: boolean;
        options?: unknown;
      }[],
    ) => {
      let seenOptional = false;
      for (const option of options) {
        if (option.type === ApplicationCommandOptionType.Subcommand) {
          walk((option.options ?? []) as never[]);
          continue;
        }
        if (option.required) expect(seenOptional).toBe(false);
        else seenOptional = true;
      }
    };
    for (const command of toApplicationCommands(BOT_COMMAND_DESCRIPTORS)) {
      walk((command.options ?? []) as never[]);
    }
  });
});

describe('toApplicationCommand — each argument kind', () => {
  it('maps a string with its length bounds', () => {
    const command = toApplicationCommand(
      leaf({
        args: [
          {
            name: 'title',
            kind: 'string',
            desc: 'What',
            required: true,
            min: 1,
            max: 80,
          },
        ],
      }),
    );
    expect(command.options?.[0]).toEqual({
      type: ApplicationCommandOptionType.String,
      name: 'title',
      description: 'What',
      required: true,
      min_length: 1,
      max_length: 80,
    });
  });

  it('maps integers and numbers to VALUE bounds, not length bounds', () => {
    const command = toApplicationCommand(
      leaf({
        args: [
          {
            name: 'count',
            kind: 'integer',
            desc: 'How many',
            required: true,
            min: 1,
            max: 9,
          },
          {
            name: 'ratio',
            kind: 'number',
            desc: 'How much',
            required: false,
            min: 0,
          },
        ],
      }),
    );
    expect(command.options?.[0]).toMatchObject({
      type: ApplicationCommandOptionType.Integer,
      min_value: 1,
      max_value: 9,
    });
    expect(command.options?.[1]).toMatchObject({
      type: ApplicationCommandOptionType.Number,
      min_value: 0,
    });
  });

  it('maps a choice to a string option with native choices', () => {
    const command = toApplicationCommand(
      leaf({
        args: [
          {
            name: 'kind',
            kind: 'choice',
            desc: 'Which kind',
            required: false,
            choices: ['book', 'film'],
          },
        ],
      }),
    );
    expect(command.options?.[0]).toEqual({
      type: ApplicationCommandOptionType.String,
      name: 'kind',
      description: 'Which kind',
      required: false,
      choices: [
        { name: 'book', value: 'book' },
        { name: 'film', value: 'film' },
      ],
    });
  });

  it('maps a date to a plain string and a userRef to a user picker', () => {
    const command = toApplicationCommand(
      leaf({
        args: [
          { name: 'day', kind: 'date', desc: 'Which day', required: false },
          { name: 'who', kind: 'userRef', desc: 'Who with', required: false },
        ],
      }),
    );
    expect(command.options?.[0]).toMatchObject({
      type: ApplicationCommandOptionType.String,
    });
    expect(command.options?.[1]).toMatchObject({
      type: ApplicationCommandOptionType.User,
    });
  });

  it('maps a group to subcommands, arguments and all', () => {
    const command = toApplicationCommand(
      leaf({
        name: 'todo',
        args: undefined,
        subcommands: [
          {
            name: 'add',
            description: 'Add one',
            args: [
              { name: 'title', kind: 'string', desc: 'What', required: true },
            ],
          },
        ],
      }),
    );
    expect(command.options?.[0]).toMatchObject({
      type: ApplicationCommandOptionType.Subcommand,
      name: 'add',
      options: [
        {
          type: ApplicationCommandOptionType.String,
          name: 'title',
          required: true,
        },
      ],
    });
  });
});

describe('toApplicationCommand — what it refuses', () => {
  it('throws on a name Discord will not accept', () => {
    expect(() => toApplicationCommand(leaf({ name: 'My Command' }))).toThrow(
      UnmappableCommandError,
    );
    expect(() => toApplicationCommand(leaf({ name: 'a'.repeat(33) }))).toThrow(
      UnmappableCommandError,
    );
  });

  it('throws on an empty or over-long description', () => {
    expect(() => toApplicationCommand(leaf({ description: '   ' }))).toThrow(
      UnmappableCommandError,
    );
    expect(() =>
      toApplicationCommand(leaf({ description: 'x'.repeat(101) })),
    ).toThrow(UnmappableCommandError);
  });

  it('throws past 25 options or 25 choices', () => {
    const many = Array.from({ length: 26 }, (_, i) => ({
      name: `a${i}`,
      kind: 'string' as const,
      desc: 'x',
      required: false,
    }));
    expect(() => toApplicationCommand(leaf({ args: many }))).toThrow(
      UnmappableCommandError,
    );

    const choices = Array.from({ length: 26 }, (_, i) => `c${i}`);
    expect(() =>
      toApplicationCommand(
        leaf({
          args: [
            {
              name: 'pick',
              kind: 'choice',
              desc: 'x',
              required: false,
              choices,
            },
          ],
        }),
      ),
    ).toThrow(UnmappableCommandError);
  });

  it('throws on an argument kind it has never heard of', () => {
    expect(() =>
      toApplicationCommand(
        leaf({
          args: [
            {
              name: 'mystery',
              // A future `ArgKind` this adapter has not learned — the whole
              // point of failing at sync time rather than dropping it.
              kind: 'colour' as never,
              desc: 'x',
              required: false,
            },
          ],
        }),
      ),
    ).toThrow(UnmappableCommandError);
  });
});

describe('argsFromOptions — reading an invocation back', () => {
  it('reads a flat command', () => {
    const options: RawInteractionOption[] = [
      {
        name: 'title',
        type: ApplicationCommandOptionType.String,
        value: 'Milk',
      },
      { name: 'count', type: ApplicationCommandOptionType.Integer, value: 2 },
      { name: 'all', type: ApplicationCommandOptionType.Boolean, value: false },
    ];
    expect(argsFromOptions(options)).toEqual({
      args: { title: 'Milk', count: 2, all: false },
    });
  });

  it('descends into a subcommand and names it', () => {
    const options: RawInteractionOption[] = [
      {
        name: 'add',
        type: ApplicationCommandOptionType.Subcommand,
        options: [
          {
            name: 'title',
            type: ApplicationCommandOptionType.String,
            value: 'Milk',
          },
        ],
      },
    ];
    expect(argsFromOptions(options)).toEqual({
      subcommand: 'add',
      args: { title: 'Milk' },
    });
  });

  it('descends through a subcommand GROUP as well', () => {
    const options: RawInteractionOption[] = [
      {
        name: 'list',
        type: ApplicationCommandOptionType.SubcommandGroup,
        options: [
          {
            name: 'open',
            type: ApplicationCommandOptionType.Subcommand,
            options: [
              {
                name: 'limit',
                type: ApplicationCommandOptionType.Integer,
                value: 5,
              },
            ],
          },
        ],
      },
    ];
    expect(argsFromOptions(options)).toEqual({
      subcommand: 'open',
      args: { limit: 5 },
    });
  });

  it('turns a user option into a platform UserRef, never a Pendi id', () => {
    const options: RawInteractionOption[] = [
      {
        name: 'who',
        type: ApplicationCommandOptionType.User,
        user: { id: '1234567890', username: 'sam' },
      },
    ];
    expect(argsFromOptions(options)).toEqual({
      args: { who: { platformUserId: '1234567890', display: 'sam' } },
    });
  });

  it('skips an option Discord sent with no value', () => {
    const options: RawInteractionOption[] = [
      { name: 'title', type: ApplicationCommandOptionType.String },
      { name: 'who', type: ApplicationCommandOptionType.User },
    ];
    expect(argsFromOptions(options)).toEqual({ args: {} });
  });

  it('round-trips a mapped command: what we register is what we can read', () => {
    // The whole reason both directions live in one file. Register `/todo add`,
    // then read back an invocation shaped the way Discord would send it.
    const command = toApplicationCommand(
      leaf({
        name: 'todo',
        args: undefined,
        subcommands: [
          {
            name: 'add',
            description: 'Add one',
            args: [
              { name: 'title', kind: 'string', desc: 'What', required: true },
              {
                name: 'who',
                kind: 'userRef',
                desc: 'Who with',
                required: false,
              },
            ],
          },
        ],
      }),
    );
    const sub = command.options?.[0] as {
      name: string;
      options: { name: string; type: ApplicationCommandOptionType }[];
    };
    const invocation: RawInteractionOption[] = [
      {
        name: sub.name,
        type: ApplicationCommandOptionType.Subcommand,
        options: sub.options.map((o) =>
          o.type === ApplicationCommandOptionType.User
            ? {
                name: o.name,
                type: o.type,
                user: { id: '42', username: 'sam' },
              }
            : { name: o.name, type: o.type, value: 'Milk' },
        ),
      },
    ];
    expect(argsFromOptions(invocation)).toEqual({
      subcommand: 'add',
      args: { title: 'Milk', who: { platformUserId: '42', display: 'sam' } },
    });
  });
});

describe('normalizeCommand', () => {
  it('ignores the fields Discord adds, so an unchanged set compares equal', () => {
    const ours = toApplicationCommand(
      leaf({
        args: [{ name: 'q', kind: 'string', desc: 'x', required: false }],
      }),
    );
    const theirs = {
      ...ours,
      id: '999',
      application_id: '111',
      version: '222',
      default_member_permissions: null,
      nsfw: false,
      dm_permission: true,
      name_localizations: null,
      // Discord echoes an absent `required` rather than `false`.
      options: [{ type: 3, name: 'q', description: 'x' }],
    };
    expect(normalizeCommand(theirs)).toEqual(normalizeCommand(ours));
  });

  it('still sees a real difference', () => {
    const a = toApplicationCommand(leaf({ description: 'A demo command' }));
    const b = toApplicationCommand(leaf({ description: 'A different one' }));
    expect(normalizeCommand(a)).not.toEqual(normalizeCommand(b));
  });
});
