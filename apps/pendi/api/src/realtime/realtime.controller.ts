import { Controller, Get, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { RealtimeService } from './realtime.service';

/** How often to nudge the connection so proxies/load-balancers don't reap it. */
const HEARTBEAT_MS = 25_000;

@Controller('realtime')
@UseGuards(AuthGuard)
export class RealtimeController {
  constructor(private readonly realtime: RealtimeService) {}

  /**
   * The aggregate live-updates stream — one long-lived SSE connection per
   * client. Authed by bearer token (the client opens it via fetch, not raw
   * EventSource, so it can send the Authorization header — same as chat). The
   * connection stays open until the client disconnects; we never end it.
   */
  @Get('stream')
  stream(@CurrentUserId() userId: string, @Res() res: Response): void {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no'); // SSE through nginx-style proxies
    res.flushHeaders();
    res.write('event: ready\ndata: {}\n\n');

    const unregister = this.realtime.register(userId, res);
    // SSE comment line — keeps the socket warm; the client parser ignores it.
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        /* closed — the 'close' handler below tears everything down */
      }
    }, HEARTBEAT_MS);
    heartbeat.unref?.(); // don't keep the process alive on shutdown

    res.on('close', () => {
      clearInterval(heartbeat);
      unregister();
      res.end();
    });
  }
}
