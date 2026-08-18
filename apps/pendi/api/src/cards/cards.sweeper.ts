import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { CardImageRepository } from '@pendi/data';

/**
 * Drop `card_image` rows whose link has expired.
 *
 * **This is retention, not access control, and the distinction decides how much
 * it is allowed to matter.** Nothing here is what stops an expired card being
 * served: `CardsService.renderById` compares `expiresAt` on every single
 * request, so a sweeper that never ran once would change no answer anybody gets.
 * If this class were deleted tomorrow the feature would still be correct.
 *
 * What it is for is that a `watching` card's `spec` NAMES OTHER PEOPLE — who is
 * in the comparison and where they have got to — and without a sweep that row
 * outlives its own URL indefinitely. docs/CARD_IMAGES.md calls it "a short-lived
 * `card_image` row"; the URL is short-lived by construction and the row is only
 * short-lived because of this. Keeping a record of somebody else's position long
 * after the link that justified it stopped working is the kind of quiet
 * accumulation the account purge exists to prevent, and there is no reason to
 * hold it.
 *
 * Hourly, matching `PurgeService.sweepOrphanedUploads`. The row's TTL is 24h by
 * default and a week at most, so the sweep's period is noise against it and
 * there is nothing to gain from running it harder. `card_image_expires` is the
 * index that makes the delete cheap.
 *
 * A failure is logged and swallowed. This is housekeeping running on a timer
 * beside ten other jobs; a database hiccup here must not take down the schedule,
 * and the next hour's pass collects whatever this one missed.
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
