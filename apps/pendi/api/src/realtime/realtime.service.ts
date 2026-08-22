import { Injectable, Logger } from '@nestjs/common';
import type { Response } from 'express';
import type { RealtimeEvent } from '@pendi/types';

/**
 * The live-updates hub: inject it, call emit after a mutation. SSE, because
 * clients only ever mutate through REST. One user may hold several connections
 * at once and each gets every event.
 *
 * **Purely LOCAL** — it writes to sockets held by THIS process. Anything
 * crossing a process boundary rides the event bus and re-enters through
 * `RealtimeConsumerController`.
 */
@Injectable()
export class RealtimeService {
  private readonly log = new Logger(RealtimeService.name);
  private readonly clients = new Map<string, Set<Response>>();

  /** The returned function unregisters; the caller owns calling it. */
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

  /** Deduped, so a user named twice in one audience is written to once. */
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
        // A dead socket throws on write and its own 'close' handler
        // unregisters it, so one stale client must not break the fan-out.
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

  emitToAll(event: RealtimeEvent): void {
    this.emitToUsers(this.clients.keys(), event);
  }
}
