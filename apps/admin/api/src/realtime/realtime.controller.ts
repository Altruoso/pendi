import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AdminRealtimeService } from './realtime.service';

/** Keep the SSE socket warm through proxies/load-balancers. */
const HEARTBEAT_MS = 25_000;

@Controller('realtime')
export class AdminRealtimeController {
  constructor(private readonly hub: AdminRealtimeService) {}

  /** Reached through `fetch` rather than a raw `EventSource`, because AdminGuard
   *  wants an Authorization header and `EventSource` cannot send one. */
  @Get('events')
  events(@Res() res: Response): void {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no'); // SSE through nginx-style proxies
    res.flushHeaders();
    res.write('event: ready\ndata: {}\n\n');

    const unregister = this.hub.register(res);
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        /* closed — the 'close' handler tears everything down */
      }
    }, HEARTBEAT_MS);
    heartbeat.unref?.();

    res.on('close', () => {
      clearInterval(heartbeat);
      unregister();
      res.end();
    });
  }
}
