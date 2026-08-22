import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { CardImageRepository } from '@pendi/data';

/**
 * **Retention, not access control.** `CardsService.renderById` compares
 * `expiresAt` on every request, so a sweeper that never ran would change no
 * answer anybody gets. This exists because a `watching` card's `spec` NAMES
 * OTHER PEOPLE, and unswept that row outlives the URL that justified it
 * indefinitely — the quiet accumulation the account purge exists to prevent.
 *
 * A failure is logged and swallowed: the next hour's pass collects whatever this
 * one missed, and a database hiccup here must not take down the schedule.
 */
@Injectable()
export class CardImageSweeper {
  private readonly log = new Logger(CardImageSweeper.name);

  constructor(private readonly rows: CardImageRepository) {}

  @Cron(CronExpression.EVERY_HOUR)
  async sweepExpired(): Promise<void> {
    try {
      await this.rows.deleteExpired(new Date().toISOString());
    } catch (err) {
      this.log.warn(`Could not sweep expired card images: ${String(err)}`);
    }
  }
}
