import { Injectable, Logger } from '@nestjs/common';
import type { AdminEvent } from '@pendi/types';
import type { Response } from 'express';

/**
 * The admin dashboard's live-updates hub. Unlike the product hub there is NO
 * per-user routing: every open connection gets every cue, because the dashboard
 * is one god-mode surface.
 */
@Injectable()
export class AdminRealtimeService {
  private readonly log = new Logger(AdminRealtimeService.name);
  private readonly clients = new Set<Response>();

  /** Returns its own unregister. */
  register(res: Response): () => void {
    this.clients.add(res);
    return () => {
      this.clients.delete(res);
    };
  }

  broadcast(event: AdminEvent): void {
    const { type, ...data } = event;
    const frame = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.clients) {
      try {
        res.write(frame);
      } catch (e) {
        // A dead socket unregisters itself from its own 'close' handler.
        this.log.debug(`Dropped admin cue: ${String(e)}`);
      }
    }
  }
}
