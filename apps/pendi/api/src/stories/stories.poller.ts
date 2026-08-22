import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { StoriesService } from './stories.service';

/**
 * Reclaims expired stories and abandoned upload drafts. Reads already hide an
 * expired story through the lazy `expiresAt` filter, so all this frees is the
 * stored objects and view rows.
 */
@Injectable()
export class StoriesPoller {
  private readonly log = new Logger('StoriesPoller');
  private running = false;

  constructor(private readonly stories: StoriesService) {}

  @Cron(CronExpression.EVERY_HOUR)
  async sweep(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const n = await this.stories.sweepExpired();
      if (n) this.log.log(`Swept ${n} expired/abandoned story(ies).`);
    } catch (err) {
      this.log.warn(`Story sweep failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
