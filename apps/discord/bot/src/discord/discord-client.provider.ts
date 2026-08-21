import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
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
export class DiscordClientProvider implements OnModuleDestroy {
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

  /**
   * Open the gateway connection. Called from `bootstrap` AFTER the HTTP port is
   * bound, and deliberately not from a Nest lifecycle hook.
   *
   * **A process that cannot own its port must never claim a gateway session.**
   * As an `onApplicationBootstrap` hook this ran inside `app.init()`, which is
   * to say before `app.listen()` — so a process that was about to die on
   * EADDRINUSE logged in first, and Discord then routed live interactions to it.
   * Whatever it had already deferred was answered by nobody, and "Pendi is
   * thinking…" stood until Discord expired it a quarter of an hour later. The
   * window is not hypothetical: `nest start --watch` respawns while the previous
   * process is still handing back its socket, so every rebuild opened one.
   *
   * Ordering this after the bind costs nothing, because nothing that comes up
   * before it needs the socket: the interaction listener attaches to this
   * client object (which exists from the constructor) rather than to a
   * connection, and command registration is a REST call that never touches the
   * gateway. Both are therefore READY when the first interaction can arrive,
   * which is the stronger guarantee — the old order had the connection live
   * while its listener was still being attached.
   */
  async connect(): Promise<void> {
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
