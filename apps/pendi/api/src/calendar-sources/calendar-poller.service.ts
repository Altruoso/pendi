import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CalendarSourceRepository } from '@pendi/data';
import { isPollableCalendarSource } from '@pendi/types';
import { CacheService } from '../cache/cache.service';
import { CalendarSourcesService } from './calendar-sources.service';

/** Overridable so a deployment can slow the round down without a rebuild. */
const POLL_CRON = process.env.CALENDAR_POLL_CRON || '17 * * * *';

/** TTL sits just under the cron interval, so a wedged round cannot block the
 *  next hour forever. */
const LOCK_KEY = 'calendar:poll:lock';
const LOCK_TTL_SEC = 55 * 60;

/** A cap on work PER ROUND, not on which sources are ever eligible — the
 *  staleness ordering in `tick` is what keeps it from becoming exclusion. */
const MAX_SOURCES_PER_ROUND = 500;

@Injectable()
export class CalendarPollerService implements OnApplicationBootstrap {
  private readonly logger = new Logger(CalendarPollerService.name);
  /** A slow round must not stack on the next tick. */
  private running = false;

  constructor(
    private readonly sources: CalendarSourceRepository,
    private readonly service: CalendarSourcesService,
    private readonly cache: CacheService,
  ) {}

  onApplicationBootstrap(): void {
    // Off the boot path: a first round over a dozen slow calendars must not
    // delay the API becoming ready.
    setTimeout(() => void this.tick(), 8_000);
  }

  @Cron(POLL_CRON)
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      // The work is idempotent, but N replicas hitting the same third-party
      // calendars N times is how a deployment gets rate-limited.
      if (!(await this.cache.setNx(LOCK_KEY, '1', LOCK_TTL_SEC))) return;

      const all = await this.sources.listEnabled();
      // Stalest FIRST. `listEnabled()` has no ORDER BY, so truncating its table
      // order to the cap would poll the same head every hour and starve the rest
      // permanently; sorting by `lastSyncedAt` makes the cap self-rotating.
      const due = all
        .filter((s) => isPollableCalendarSource(s.kind) && s.url)
        .sort((a, b) =>
          (a.lastSyncedAt ?? '').localeCompare(b.lastSyncedAt ?? ''),
        )
        .slice(0, MAX_SOURCES_PER_ROUND);
      if (!due.length) return;

      let ok = 0;
      let failed = 0;
      for (const source of due) {
        try {
          // `sync` records its own outcome on the row, so a throw here is only
          // the genuinely unexpected.
          const result = await this.service.sync(source.user, source.id);
          if (result?.status === 'ok') ok++;
          else failed++;
        } catch (err) {
          failed++;
          this.logger.warn(
            `Calendar poll failed for source ${source.id}: ${(err as Error).message}`,
          );
        }
      }
      this.logger.log(
        `Calendar poll: ${due.length} source(s) — ${ok} refreshed, ${failed} needing attention.`,
      );
    } catch (err) {
      this.logger.warn(`Calendar poll round failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
