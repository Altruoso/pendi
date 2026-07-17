import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { MediaKind, MediaSearchResponse } from '@pendi/types';
import type { ChatSink } from '@pendi/agent';

/** How long the turn waits for the browser before falling back server-side.
 *  Long enough for a cold fan-out on mobile data, short enough that a closed
 *  tab doesn't visibly stall the turn. */
const LOOKUP_TIMEOUT_MS = 8_000;

interface Pending {
  userId: string;
  resolve: (answer: MediaSearchResponse | null) => void;
}

/**
 * The mid-turn client-delegation channel: the hybrid mediaSearch port emits a
 * `lookup` event down the user's own chat stream, the browser runs the keyless
 * providers on its own IP, and `POST /chat/lookup` delivers the results back
 * here. `null` (timeout / no capable client) tells the caller to fall back to
 * a server-side search — a closed tab or an old client never stalls a turn.
 */
@Injectable()
export class ClientLookupBroker {
  private readonly pending = new Map<string, Pending>();

  request(
    userId: string,
    sink: ChatSink,
    query: string,
    kind?: MediaKind,
  ): Promise<MediaSearchResponse | null> {
    const id = randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve(null);
      }, LOOKUP_TIMEOUT_MS);
      this.pending.set(id, {
        userId,
        resolve: (answer) => {
          clearTimeout(timer);
          this.pending.delete(id);
          resolve(answer);
        },
      });
      sink.emit({ type: 'lookup', id, query, ...(kind ? { kind } : {}) });
    });
  }

  /** Deliver a browser's answer. Ignores unknown/expired ids and ids that
   *  belong to another user (the id is an unguessable UUID, but cheap to be
   *  strict). Returns whether a waiter was actually resolved. */
  deliver(userId: string, id: string, answer: MediaSearchResponse): boolean {
    const p = this.pending.get(id);
    if (!p || p.userId !== userId) return false;
    p.resolve(answer);
    return true;
  }
}
