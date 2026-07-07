import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AdminRealtimeService } from './realtime.service';

/** Keep the SSE socket warm through proxies/load-balancers. */
const HEARTBEAT_MS = 25_000;

@Controller('realtime')
export class AdminRealtimeController {
  constructor(private readonly hub: AdminRealtimeService) {}

  /**
   * The admin live-updates stream — one long-lived SSE connection per open
   * dashboard. Gated by the global AdminGuard (bearer + ADMIN_EMAILS allowlist),
   * which the admin web sends via fetch (not raw EventSource, so it can carry the
   * Authorization header). Stays open until the client disconnects.
   */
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
