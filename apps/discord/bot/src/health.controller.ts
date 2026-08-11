import { Controller, Get } from '@nestjs/common';

/**
 * The one HTTP route this process serves.
 *
 * A bot has no API — it talks to Discord over a websocket and to Pendi over
 * HTTP, and answers nothing itself. But an orchestrator needs to know whether
 * the container is alive, and "the process has not exited" is a weaker claim
 * than "the process is answering", so there is a health route and nothing else.
 *
 * Deliberately NOT under a global prefix: a health check is infrastructure, and
 * pinning it to a path that never moves is the point.
 */
@Controller()
export class HealthController {
  @Get('_health')
  health(): { ok: true } {
    return { ok: true };
  }
}
