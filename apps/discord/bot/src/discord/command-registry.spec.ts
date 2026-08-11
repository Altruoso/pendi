import { Logger } from '@nestjs/common';
import type { REST } from 'discord.js';
import { BOT_COMMAND_DESCRIPTORS } from '@pendi/bot-core';
import type { DiscordCredentials } from '../config/discord-bot.config';
import { sameCommands, syncCommands } from './command-registry.service';
import { toApplicationCommands } from './spec-mapper';

const CREDENTIALS: DiscordCredentials = {
  token: 'a-token',
  applicationId: 'app-1',
  skipCommandSync: false,
};

/** A REST double that remembers what was asked of it. */
class FakeRest {
  readonly gets: string[] = [];
  readonly puts: { route: string; body: unknown[] }[] = [];
  private readonly holdings = new Map<string, unknown[]>();

  hold(route: string, commands: unknown[]): void {
    this.holdings.set(route, commands);
  }

  async get(route: string): Promise<unknown> {
    this.gets.push(route);
    return this.holdings.get(route) ?? [];
  }

  async put(route: string, options: { body: unknown }): Promise<unknown> {
    this.puts.push({ route, body: options.body as unknown[] });
    this.holdings.set(route, options.body as unknown[]);
    return options.body;
  }

  asRest(): REST {
    return this as unknown as REST;
  }
}

const GLOBAL_ROUTE = '/applications/app-1/commands';
const GUILD_ROUTE = '/applications/app-1/guilds/guild-9/commands';

/** What Discord would echo back for a set we registered: our JSON plus the
 *  fields it fills in, and an absent `required` where we sent `false`. */
function asDiscordEchoes(commands: ReturnType<typeof toApplicationCommands>) {
  return commands.map((command, i) => ({
    ...command,
    id: `cmd-${i}`,
    application_id: 'app-1',
    version: `v-${i}`,
    type: 1,
    nsfw: false,
    default_member_permissions: null,
    name_localizations: null,
    description_localizations: null,
    options: (command.options ?? []).map((option) => {
      const echoed: Record<string, unknown> = { ...option };
      if (echoed.required === false) delete echoed.required;
      return echoed;
    }),
  }));
}

describe('syncCommands', () => {
  const log = new Logger('test');
  beforeEach(() => jest.spyOn(log, 'log').mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  it('registers globally when no dev guild is set', async () => {
    const rest = new FakeRest();
    const result = await syncCommands(CREDENTIALS, log, rest.asRest());

    expect(result).toEqual({
      scope: 'global',
      written: true,
      clearedGlobals: 0,
    });
    expect(rest.puts).toHaveLength(1);
    expect(rest.puts[0]?.route).toBe(GLOBAL_ROUTE);
    expect(rest.puts[0]?.body).toHaveLength(BOT_COMMAND_DESCRIPTORS.length);
  });

  it('writes nothing when Discord already holds exactly this set', async () => {
    const rest = new FakeRest();
    rest.hold(
      GLOBAL_ROUTE,
      asDiscordEchoes(toApplicationCommands(BOT_COMMAND_DESCRIPTORS)),
    );

    const result = await syncCommands(CREDENTIALS, log, rest.asRest());

    // The endpoint is sharply rate-limited: a deploy that changed nothing must
    // spend nothing.
    expect(result.written).toBe(false);
    expect(rest.puts).toEqual([]);
  });

  it('writes when even one description has moved', async () => {
    const rest = new FakeRest();
    const stale = asDiscordEchoes(
      toApplicationCommands(BOT_COMMAND_DESCRIPTORS),
    );
    stale[0] = {
      ...stale[0],
      description: 'Something it used to say',
    } as never;
    rest.hold(GLOBAL_ROUTE, stale);

    const result = await syncCommands(CREDENTIALS, log, rest.asRest());

    expect(result.written).toBe(true);
    expect(rest.puts).toHaveLength(1);
  });

  it('registers to the dev guild, and clears stale globals', async () => {
    const rest = new FakeRest();
    rest.hold(GLOBAL_ROUTE, [{ id: 'old', name: 'day', description: 'stale' }]);

    const result = await syncCommands(
      { ...CREDENTIALS, devGuildId: 'guild-9' },
      log,
      rest.asRest(),
    );

    expect(result).toEqual({
      scope: 'guild',
      written: true,
      clearedGlobals: 1,
    });
    // Guild first, then the global wipe — two copies in the picker is a bug
    // that looks like one.
    expect(rest.puts.map((p) => p.route)).toEqual([GUILD_ROUTE, GLOBAL_ROUTE]);
    expect(rest.puts[1]?.body).toEqual([]);
  });

  it('leaves globals alone when there are none to clear', async () => {
    const rest = new FakeRest();
    const result = await syncCommands(
      { ...CREDENTIALS, devGuildId: 'guild-9' },
      log,
      rest.asRest(),
    );
    expect(result.clearedGlobals).toBe(0);
    expect(rest.puts.map((p) => p.route)).toEqual([GUILD_ROUTE]);
  });
});

describe('sameCommands', () => {
  it('ignores the order Discord returns them in', () => {
    const ours = toApplicationCommands(BOT_COMMAND_DESCRIPTORS);
    const shuffled = [...asDiscordEchoes(ours)].reverse();
    expect(sameCommands(shuffled, ours)).toBe(true);
  });

  it('notices a command that has been added or removed', () => {
    const ours = toApplicationCommands(BOT_COMMAND_DESCRIPTORS);
    expect(sameCommands(asDiscordEchoes(ours).slice(1), ours)).toBe(false);
  });
});
