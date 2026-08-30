import { Injectable } from '@nestjs/common';
import {
  createBotRuntime,
  MemoryPendingActionStore,
  type BotRuntime,
  type PendingActionStore,
} from '@pendi/bot-core';
import { withResponseDeadline } from '../api-fetch';
import { DiscordBotConfig } from '../config/discord-bot.config';
import { TokenBrokerService } from '../link/token-broker.service';
import { createBotLog } from './bot-log';

/**
 * The core runtime, built once for the process.
 *
 * The whole product lives behind this object: nine commands, their buttons, the
 * link handshake, the AI turn. Everything in this app that is not this service
 * is rendering and transport, which is the deal `@pendi/bot-core` offers and
 * the reason there is no product logic anywhere else in `apps/discord/bot`.
 */
@Injectable()
export class BotRuntimeService {
  /**
   * The pending store, shared between the runtime and the renderer.
   *
   * It must be the same instance on both sides: the renderer spills an
   * oversized button into it and draws a `ref`, and the runtime's dispatch
   * resolves that ref back before any spec runs. Two stores would mean every
   * spilled button answering "that button is from an older Pendi" the instant
   * it was pressed.
   *
   * In memory, and therefore single-process. See `LiveViewRegistry` for the
   * other half of that assumption.
   */
  readonly store: PendingActionStore = new MemoryPendingActionStore();

  private readonly instance: BotRuntime | null;

  constructor(
    config: DiscordBotConfig,
    private readonly brokers: TokenBrokerService,
  ) {
    const broker = brokers.broker;
    this.instance = broker
      ? createBotRuntime({
          broker,
          apiBaseUrl: config.apiBaseUrl(),
          store: this.store,
          links: config.links(),
          // Every call a handler makes gets a deadline, so an API that accepts
          // a connection and then says nothing becomes a throw the dispatcher
          // can answer — rather than a placeholder nobody ever replaces.
          fetch: withResponseDeadline(globalThis.fetch),
          // Without this the runtime is silent by construction, and a command
          // that answers nobody leaves no trace at all — see `bot-log.ts`.
          log: createBotLog(),
        })
      : null;
  }

  /** The runtime, or null when there is no service secret to mint with. */
  get runtime(): BotRuntime | null {
    return this.instance;
  }
}
