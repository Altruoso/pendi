import type { ConfigService } from '@nestjs/config';
import { DiscordBotConfig } from './discord-bot.config';

function configWith(env: Record<string, string | undefined>): DiscordBotConfig {
  return new DiscordBotConfig({
    get: (name: string) => env[name],
  } as unknown as ConfigService);
}

describe('DiscordBotConfig — the idle mode', () => {
  it('reports no Discord credentials when either half is missing', () => {
    expect(configWith({}).discord()).toBeNull();
    expect(configWith({ DISCORD_BOT_TOKEN: 't' }).discord()).toBeNull();
    expect(configWith({ DISCORD_APPLICATION_ID: 'a' }).discord()).toBeNull();
    // Whitespace is not configuration.
    expect(
      configWith({
        DISCORD_BOT_TOKEN: '  ',
        DISCORD_APPLICATION_ID: 'a',
      }).discord(),
    ).toBeNull();
  });

  it('reports credentials once both halves are there', () => {
    const config = configWith({
      DISCORD_BOT_TOKEN: ' a-token ',
      DISCORD_APPLICATION_ID: 'app-1',
    });
    expect(config.discord()).toEqual({
      token: 'a-token',
      applicationId: 'app-1',
      devGuildId: undefined,
      skipCommandSync: false,
    });
  });

  it('reads the dev guild and the sync escape hatch', () => {
    const config = configWith({
      DISCORD_BOT_TOKEN: 't',
      DISCORD_APPLICATION_ID: 'a',
      DISCORD_DEV_GUILD_ID: 'guild-9',
      DISCORD_SKIP_COMMAND_SYNC: 'TRUE',
    });
    expect(config.discord()).toMatchObject({
      devGuildId: 'guild-9',
      skipCommandSync: true,
    });
    // Anything but "true" leaves the sync on: an escape hatch you can trip over
    // is not an escape hatch.
    expect(
      configWith({
        DISCORD_BOT_TOKEN: 't',
        DISCORD_APPLICATION_ID: 'a',
        DISCORD_SKIP_COMMAND_SYNC: 'yes',
      }).discord()?.skipCommandSync,
    ).toBe(false);
  });

  it('reports no backend without a service secret', () => {
    expect(configWith({}).pendi()).toBeNull();
    expect(configWith({ INTEGRATION_SERVICE_SECRET: 's' }).pendi()).toEqual({
      serviceSecret: 's',
      apiBaseUrl: 'http://localhost:3000/api',
    });
  });
});

describe('DiscordBotConfig — the derived values', () => {
  it('trims a trailing slash off the API base', () => {
    expect(
      configWith({ PENDI_API_URL: 'http://api:3000/api/' }).apiBaseUrl(),
    ).toBe('http://api:3000/api');
  });

  it('derives both product links from one origin, at routes that exist', () => {
    // This test used to assert `/app` and `/plans`, and so locked in a bug: the
    // web app has neither route, no route group and no `paths.base`. Its root
    // page renders Today, so the app root IS the origin, and the upgrade
    // surface is `settings/subscription`. Both destinations sent people to a
    // client-side 404.
    expect(configWith({ PUBLIC_URL: 'https://pendi.io/' }).links()).toEqual({
      upgradeUrl: 'https://pendi.io/settings/subscription',
      appUrl: 'https://pendi.io',
    });
  });

  it('builds every destination from the one origin accessor', () => {
    // One builder, so a nudge's deep link and the core's copy can never point at
    // two different Pendis.
    const config = configWith({ PUBLIC_URL: 'https://pendi.io///' });
    expect(config.webOrigin()).toBe('https://pendi.io');
    expect(config.links().appUrl).toBe(config.webOrigin());
    expect(config.links().upgradeUrl.startsWith(config.webOrigin())).toBe(true);
  });

  it('falls back to 3002, and ignores a port that is not one', () => {
    expect(configWith({}).port()).toBe(3002);
    expect(configWith({ DISCORD_BOT_PORT: '4000' }).port()).toBe(4000);
    expect(configWith({ DISCORD_BOT_PORT: 'nope' }).port()).toBe(3002);
    expect(configWith({ DISCORD_BOT_PORT: '0' }).port()).toBe(3002);
  });
});
