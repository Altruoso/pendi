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

/** Multi-replica lock. TTL sits just under the cron interval so a wedged round
 *  cannot block the next hour forever. */
const LOCK_KEY = 'calendar:poll:lock';
const LOCK_TTL_SEC = 55 * 60;

/** Bound the work one round can do, so a few thousand calendars cannot make a
 *  single round run past the next tick. This is a cap on work per round, NOT a
 *  cap on which sources are ever eligible — see the staleness ordering in
 *  `tick`, which is what keeps the cap from becoming permanent exclusion. */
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
    // Off the boot path: a first round that hits a dozen slow calendars must not
    // delay the API becoming ready.
    setTimeout(() => void this.tick(), 8_000);
  }

  @Cron(POLL_CRON)
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      // One replica per round — the work is idempotent, but N replicas hammering
      // the same third-party calendars N times is how you get rate-limited.
      if (!(await this.cache.setNx(LOCK_KEY, '1', LOCK_TTL_SEC))) return;

      const all = await this.sources.listEnabled();
      // Branch on the KIND predicate, never on a vendor: a future pollable kind
      // joins this round with no change here.
      // Stalest first. `listEnabled()` has no ORDER BY, so it hands back rows in
      // table order — truncating THAT to the cap would poll the same head every
      // hour and permanently starve everything past it. Sorting by
      // `lastSyncedAt` ascending (never-synced first) makes the cap self-
      // rotating: whatever we refresh now gets a fresh stamp and falls to the
      // back, so the tail is first in line next round.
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
          // `sync` records its own success/failure on the row (so the settings
          // surface can be honest about a calendar that stopped working); a
          // throw here is only for the genuinely unexpected.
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
