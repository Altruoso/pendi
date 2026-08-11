import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Everything this process reads from the environment, grouped by the FEATURE
 * each group switches on — and each group returns `null` when it is not
 * configured, exactly like `NotificationsConfig` in the API.
 *
 * The null is the whole point. A bot with no Discord credentials, or no service
 * secret, must still boot and serve `/_health`: an orchestrator that restarts a
 * container which is deliberately unconfigured is an orchestrator in a loop,
 * and a crash on a missing variable tells an operator far less than one warm
 * log line naming the variable does. So nothing here throws; the callers log
 * once and idle.
 */
@Injectable()
export class DiscordBotConfig {
  constructor(private readonly cfg: ConfigService) {}

  /**
   * The Discord application's own credentials. Both halves are needed to do
   * anything at all — the token to connect, the application id to register
   * commands against — so they are one group rather than two.
   */
  discord(): DiscordCredentials | null {
    const token = this.trimmed('DISCORD_BOT_TOKEN');
    const applicationId = this.trimmed('DISCORD_APPLICATION_ID');
    if (!token || !applicationId) return null;
    return {
      token,
      applicationId,
      // Set while developing: commands registered to one guild appear there
      // within seconds, where global commands take up to an hour to propagate.
      devGuildId: this.trimmed('DISCORD_DEV_GUILD_ID'),
      skipCommandSync: this.flag('DISCORD_SKIP_COMMAND_SYNC'),
    };
  }

  /**
   * How this bot reaches Pendi, and how it proves it is the first-party bot.
   *
   * The secret authenticates the BOT and never a person (docs/BOT.md § "Service
   * auth"). Without it there is no way to mint a session for anybody, so every
   * command would answer with an apology — better to say so once at boot.
   */
  pendi(): PendiBackend | null {
    const serviceSecret = this.trimmed('INTEGRATION_SERVICE_SECRET');
    if (!serviceSecret) return null;
    return {
      serviceSecret,
      apiBaseUrl: this.apiBaseUrl(),
    };
  }

  /** The Pendi API root, matching what a `PendiClient` takes (`…/api`). */
  apiBaseUrl(): string {
    return (
      this.trimmed('PENDI_API_URL') ?? 'http://localhost:3000/api'
    ).replace(/\/+$/, '');
  }

  /**
   * The URLs the core's copy points people at. Derived from the one origin an
   * operator already sets for email links, so a self-hoster configures a
   * hostname once rather than three times.
   */
  links(): { upgradeUrl: string; appUrl: string } {
    const origin = this.webOrigin();
    return { upgradeUrl: `${origin}/plans`, appUrl: `${origin}/app` };
  }

  /**
   * Where the Pendi web app is served, with no trailing slash — the origin, not
   * a page within it.
   *
   * Separate from {@link links} because the two answer different questions. A
   * nudge's button opens a specific SURFACE (`/todos`, `/social/compare/:id`,
   * the day with a block focused), and those paths live at the root of this
   * origin; `links()` hands the core two fixed destinations for its own copy.
   * Building a deep link by appending to `appUrl` would put every one of them
   * under `/app`, which is not where any of them are.
   */
  webOrigin(): string {
    return (this.trimmed('PUBLIC_URL') ?? 'http://localhost:5173').replace(
      /\/+$/,
      '',
    );
  }

  /** The event bus, when one is configured. Absent = no live focus cards. */
  rabbitUrl(): string | undefined {
    return this.trimmed('RABBITMQ_URL');
  }

  port(): number {
    const raw = Number(this.trimmed('DISCORD_BOT_PORT'));
    return Number.isFinite(raw) && raw > 0 ? raw : 3002;
  }

  private trimmed(name: string): string | undefined {
    const value = this.cfg.get<string>(name)?.trim();
    return value ? value : undefined;
  }

  private flag(name: string): boolean {
    return (this.cfg.get<string>(name) ?? '').trim().toLowerCase() === 'true';
  }
}

export interface DiscordCredentials {
  token: string;
  applicationId: string;
  /** When set, commands register to this guild only — see `discord()`. */
  devGuildId?: string;
  /** Escape hatch for a deploy that must not touch the command list. */
  skipCommandSync: boolean;
}

export interface PendiBackend {
  apiBaseUrl: string;
  serviceSecret: string;
}
