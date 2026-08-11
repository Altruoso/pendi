import { Injectable, Logger } from '@nestjs/common';
import { createHttpTokenBroker, type TokenBroker } from '@pendi/bot-core';
import { DiscordBotConfig } from '../config/discord-bot.config';

/** Beyond this many remembered handles the oldest are dropped. A label is a
 *  nicety; holding one forever for somebody who ran one command in March is
 *  not. */
const MAX_HANDLES = 5000;

/**
 * The first-party broker, wired from the environment.
 *
 * `createHttpTokenBroker` is the one that holds `INTEGRATION_SERVICE_SECRET`,
 * and it is the right one HERE and almost nowhere else: this bot runs inside
 * the same network as the API it talks to, and the secret belongs to that
 * deployment's operator (docs/BOT.md § "Third-party bots"). Anybody embedding
 * `@pendi/bot-core` against somebody else's Pendi wants the device-auth broker
 * instead, which holds nothing.
 *
 * **There is no cache in front of this.** `SessionCache` inside the runtime
 * already holds a minted session until a minute before it expires, drops it on
 * a 401, and drops it on unlink — and `ctx.unlink()` is bound to THAT cache. A
 * second cache here would have no hook to either event, so it would keep
 * answering "still connected" to somebody who had just disconnected, for as
 * long as its TTL ran. The one cache that can be invalidated is the only cache
 * worth having.
 */
@Injectable()
export class TokenBrokerService {
  private readonly log = new Logger(TokenBrokerService.name);
  private readonly handles = new Map<string, string>();
  private readonly instance: TokenBroker | null;

  constructor(private readonly config: DiscordBotConfig) {
    const backend = config.pendi();
    if (!backend) {
      this.log.warn(
        'INTEGRATION_SERVICE_SECRET is not set — the bot cannot mint sessions, ' +
          'so no command can act for anybody. Set it here AND on the API.',
      );
      this.instance = null;
      return;
    }
    this.instance = createHttpTokenBroker({
      apiBaseUrl: backend.apiBaseUrl,
      serviceSecret: backend.serviceSecret,
      // What the approval page shows beside the request, so somebody can see
      // WHICH account is asking to be connected. The broker only knows a
      // snowflake; the handle is something we learn when they use a command.
      label: (_platform, platformUserId) => this.handles.get(platformUserId),
    });
  }

  /** The broker, or null when this deployment holds no service secret. */
  get broker(): TokenBroker | null {
    return this.instance;
  }

  /**
   * Remember what Discord showed for somebody, for the approval page.
   *
   * Called on every interaction, before anything is dispatched — the handle is
   * on the interaction and nowhere else, and by the time the broker wants it
   * the interaction is gone. Nothing else reads this: it is display text for a
   * page the person is about to look at, never an identity.
   */
  noteHandle(platformUserId: string, handle: string): void {
    // Re-insert so the most recently seen handle is the youngest key; Map
    // preserves insertion order, which makes the eviction below a real LRU.
    this.handles.delete(platformUserId);
    this.handles.set(platformUserId, handle);
    while (this.handles.size > MAX_HANDLES) {
      const oldest = this.handles.keys().next();
      if (oldest.done) break;
      this.handles.delete(oldest.value);
    }
  }
}
