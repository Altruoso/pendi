import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { Client, Events } from 'discord.js';
import { DiscordBotConfig } from '../config/discord-bot.config';

/**
 * The gateway connection, and the decision to ask for nothing on it.
 *
 * **`intents: []` is the whole security posture of this process, in one line.**
 * Interactions — slash commands, buttons, selects, modal submissions — are
 * delivered to every application regardless of intents; they are things a
 * person deliberately did TO the bot. Message content, member lists, presences
 * and typing are all gated behind intents, and this bot wants none of them: it
 * never reads a channel, never sees a message it was not addressed in, and
 * cannot become a way to observe a server. Anything a person wants from Pendi,
 * they ask for.
 *
 * Adding `GatewayIntentBits.Guilds` would be defensible one day (it is what
 * lets a bot cache channels rather than fetching them), but it is a deliberate
 * decision to make in the open, not something to reach for because a snippet
 * had it.
 */
@Injectable()
export class DiscordClientProvider
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly log = new Logger(DiscordClientProvider.name);
  private readonly instance: Client | null;
  private loggedIn = false;

  constructor(private readonly config: DiscordBotConfig) {
    this.instance = config.discord() ? new Client({ intents: [] }) : null;
  }

  /**
   * The connected client, or null when this deployment has no Discord
   * credentials.
   *
   * Null rather than a throw: an unconfigured bot still serves `/_health` and
   * still restarts cleanly, and an operator gets one warm line naming the
   * variable instead of a crash loop that names a stack.
   */
  get client(): Client | null {
    return this.instance;
  }

  async onApplicationBootstrap(): Promise<void> {
    const credentials = this.config.discord();
    if (!this.instance || !credentials) {
      this.log.warn(
        'DISCORD_BOT_TOKEN / DISCORD_APPLICATION_ID are not set — the bot is idle. ' +
          'Health checks answer; no commands are registered and no interactions are served.',
      );
      return;
    }

    this.instance.once(Events.ClientReady, (ready) => {
      this.log.log(`Connected to Discord as ${ready.user.tag}`);
    });

    await this.instance.login(credentials.token);
    this.loggedIn = true;
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.instance || !this.loggedIn) return;
    // Close the socket on SIGTERM rather than letting the container die with it
    // open: Discord holds a session for a disconnected client, and a rolling
    // deploy that leaves them behind reconnects into its own rate limit.
    await this.instance.destroy();
  }
}
