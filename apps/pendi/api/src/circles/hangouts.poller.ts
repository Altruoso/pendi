import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { CirclesService } from './circles.service';

/**
 * Keeps recurring hangouts materialized on every "going" member's calendar over
 * a rolling horizon — so a weekly hangout keeps appearing as the weeks roll on.
 * `applyOverride` is idempotent per (date, uid), so a daily top-up is safe.
 */
@Injectable()
export class HangoutsPoller {
  private readonly log = new Logger('HangoutsPoller');
  private running = false;

  constructor(private readonly circles: CirclesService) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.circles.materializeRecurring();
    } catch (e) {
      this.log.warn(`Recurring hangout materialization failed: ${String(e)}`);
    } finally {
      this.running = false;
    }
  }
}
