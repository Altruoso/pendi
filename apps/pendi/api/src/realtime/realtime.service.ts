import { Injectable, Logger } from '@nestjs/common';
import type { Response } from 'express';
import type { RealtimeEvent } from '@pendi/types';

/**
 * The aggregate live-updates hub. Holds the open SSE connections per user and
 * fans domain events out to the right audience. Mirrors the sibling project
 * syren's "inject the hub, call emit after a mutation" pattern — but over an
 * SSE transport (one-way server→client push, reusing the chat SSE plumbing)
 * since clients only ever mutate through REST. A user may have several live
 * connections at once (multiple tabs / devices); each gets every event.
 *
 * This is now a purely LOCAL hub: it writes to sockets held by THIS process.
 * Cross-process delivery (an entitlement change made in the admin API reaching a
 * user here, and replica-safe fan-out if the API ever scales) rides the RabbitMQ
 * event bus — the `RealtimeConsumerController` receives `realtime.user.#` cues
 * off the bus and calls back into this hub.
 */
@Injectable()
export class RealtimeService {
  private readonly log = new Logger(RealtimeService.name);
  private readonly clients = new Map<string, Set<Response>>();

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

  /** Push an event to every connected user (global setting changes). */
  emitToAll(event: RealtimeEvent): void {
    this.emitToUsers(this.clients.keys(), event);
  }
}
