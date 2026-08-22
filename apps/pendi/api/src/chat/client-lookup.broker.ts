import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { MediaKind, MediaSearchResponse } from '@pendi/types';
import type { ChatSink } from '@pendi/agent';

/** Long enough for a cold fan-out on mobile data, short enough that a closed
 *  tab does not visibly stall the turn. */
const LOOKUP_TIMEOUT_MS = 8_000;

interface Pending {
  userId: string;
  resolve: (answer: MediaSearchResponse | null) => void;
}

/**
 * The mid-turn client-delegation channel: a `lookup` event goes down the user's
 * own chat stream, the browser runs the keyless providers on its own IP, and
 * `POST /chat/lookup` brings the results back. `null` — a timeout, or no capable
 * client — is the caller's cue to search server-side instead.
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

  /** False when nothing was waiting. An id belonging to another user is
   *  refused too: unguessable is not the same as checked. */
  deliver(userId: string, id: string, answer: MediaSearchResponse): boolean {
    const p = this.pending.get(id);
    if (!p || p.userId !== userId) return false;
    p.resolve(answer);
    return true;
  }
}
