import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import {
  REALTIME_EMIT_CHANNEL,
  type RealtimeEmitEnvelope,
} from '@pendi/billing';
import type { Response } from 'express';
import type { RealtimeEvent } from '@pendi/types';

/**
 * The aggregate live-updates hub. Holds the open SSE connections per user and
 * fans domain events out to the right audience. Mirrors the sibling project
 * syren's "inject the hub, call emit after a mutation" pattern — but over an
 * SSE transport (one-way server→client push, reusing the chat SSE plumbing)
 * since clients only ever mutate through REST. A user may have several live
 * connections at once (multiple tabs / devices); each gets every event.
 */
@Injectable()
export class RealtimeService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(RealtimeService.name);
  private readonly clients = new Map<string, Set<Response>>();
  /** Dedicated ioredis SUBSCRIBER connection for the cross-process bridge. */
  private subscriber: Redis | null = null;

  constructor(private readonly config: ConfigService) {}

  /**
   * The receiving half of the realtime pub/sub bridge. When Valkey is
   * configured, subscribe to {@link REALTIME_EMIT_CHANNEL} and deliver each
   * published `{ userId, event }` to that user's LOCAL sockets. This is how an
   * entitlement change made in ANOTHER process (the admin API) reaches a user's
   * open SSE, and it makes the product API's own billing emits replica-safe (the
   * publisher fans out to whichever replica holds the socket). No Valkey → this
   * is inert and emits stay purely in-process (single-replica dev behaviour).
   */
  async onModuleInit(): Promise<void> {
    const url =
      this.config.get<string>('VALKEY_URL') ||
      this.config.get<string>('REDIS_URL');
    if (!url) return;
    const sub = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: null,
      connectTimeout: 4000,
      retryStrategy: (times) => Math.min(times * 500, 5000),
    });
    sub.on('error', (err) =>
      this.log.debug(`Realtime subscriber Valkey error: ${err.message}`),
    );
    sub.on('message', (channel, message) => {
      if (channel !== REALTIME_EMIT_CHANNEL) return;
      try {
        const { userId, event } = JSON.parse(message) as RealtimeEmitEnvelope;
        if (userId && event) this.emitToUser(userId, event);
      } catch (e) {
        this.log.debug(`Bad realtime bridge payload: ${String(e)}`);
      }
    });
    try {
      await sub.connect();
      await sub.subscribe(REALTIME_EMIT_CHANNEL);
      this.subscriber = sub;
      this.log.log(`Realtime bridge subscribed on ${REALTIME_EMIT_CHANNEL}.`);
    } catch (err) {
      this.log.warn(
        `Realtime bridge unavailable (${(err as Error).message}) — cross-process emits will not deliver.`,
      );
      sub.disconnect();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.subscriber?.quit().catch(() => undefined);
  }

  /** Register an open SSE response for a user. Returns an unregister fn. */
  register(userId: string, res: Response): () => void {
    let set = this.clients.get(userId);
    if (!set) {
      set = new Set();
      this.clients.set(userId, set);
    }
    set.add(res);
    return () => {
      const s = this.clients.get(userId);
      if (!s) return;
      s.delete(res);
      if (s.size === 0) this.clients.delete(userId);
    };
  }

  /** Push an event to every live connection of each (deduped) user. */
  emitToUsers(userIds: Iterable<string>, event: RealtimeEvent): void {
    const { type, ...data } = event;
    const frame = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    const seen = new Set<string>();
    for (const userId of userIds) {
      if (seen.has(userId)) continue;
      seen.add(userId);
      const set = this.clients.get(userId);
      if (!set) continue;
      for (const res of set) {
        // A dead socket throws on write; its own 'close' handler unregisters it,
        // so swallow here rather than letting one stale client break the fan-out.
        try {
          res.write(frame);
        } catch (e) {
          this.log.debug(`Dropped event for ${userId}: ${String(e)}`);
        }
      }
    }
  }

  emitToUser(userId: string, event: RealtimeEvent): void {
    this.emitToUsers([userId], event);
  }
}
