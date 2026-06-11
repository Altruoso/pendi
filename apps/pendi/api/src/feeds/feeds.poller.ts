import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { FeedRepository } from '@pendi/data';
import { FeedsService } from './feeds.service';

const POLL_CRON = process.env.FEED_POLL_CRON || '*/30 * * * *';

/** Polls every feed that has at least one subscriber (FEED_POLL_CRON). */
@Injectable()
export class FeedsPoller {
  private readonly logger = new Logger(FeedsPoller.name);
  private running = false;

  constructor(
    private readonly feeds: FeedsService,
    private readonly feedsRepo: FeedRepository,
  ) {}

  @Cron(POLL_CRON)
  async tick(): Promise<void> {
    if (this.running) return; // a slow round shouldn't stack
    this.running = true;
    try {
      const feeds = await this.feedsRepo.listSubscribed();
      let added = 0;
      for (const feed of feeds) {
        added += await this.feeds.poll(feed, true);
      }
      if (feeds.length) {
        this.logger.log(
          `Polled ${feeds.length} feed(s), ${added} new item(s).`,
        );
      }
    } catch (err) {
      this.logger.warn(`Feed poll round failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
