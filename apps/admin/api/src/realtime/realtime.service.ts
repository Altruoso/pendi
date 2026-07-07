import { Injectable, Logger } from '@nestjs/common';
import type { AdminEvent } from '@pendi/types';
import type { Response } from 'express';

/**
 * The admin dashboard's live-updates hub. Unlike the product hub there is no
 * per-user routing: every open admin SSE connection gets every admin cue (the
 * dashboard is a single god-mode surface). Cues arrive off the RabbitMQ bus via
 * AdminRealtimeConsumerController and are broadcast to all connected admins,
 * who then refetch the affected slice.
 */
@Injectable()
export class AdminRealtimeService {
  private readonly log = new Logger(AdminRealtimeService.name);
  private readonly clients = new Set<Response>();

  /** Register an open SSE response. Returns an unregister fn. */
  register(res: Response): () => void {
    this.clients.add(res);
    return () => {
      this.clients.delete(res);
    };
  }

  /** Broadcast an admin cue to every connected dashboard. */
  broadcast(event: AdminEvent): void {
    const { type, ...data } = event;
    const frame = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.clients) {
      try {
        res.write(frame);
      } catch (e) {
        // Dead socket; its own 'close' handler unregisters it.
        this.log.debug(`Dropped admin cue: ${String(e)}`);
      }
    }
  }
}
