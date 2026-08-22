import { Module } from '@nestjs/common';
import { CalendarPollerService } from './calendar-poller.service';
import { CalendarSourcesController } from './calendar-sources.controller';
import { CalendarSourcesService } from './calendar-sources.service';

/**
 * Inbound calendar interop: connected external calendars and the normalized
 * events imported from them.
 *
 * **There is no per-vendor adapter here and there should never be one.** One ICS
 * layer covers every mainstream calendar — the big providers all publish `.ics`
 * by file export and by secret subscription URL, and a wrapper calendar is a
 * front end over one of those accounts, so importing the account behind it IS
 * importing the wrapper. Branch on `CalendarSourceKind`, never on a vendor name,
 * and a new backend stays a new enum value.
 */
@Module({
  imports: [],
  controllers: [CalendarSourcesController],
  providers: [CalendarSourcesService, CalendarPollerService],
  exports: [CalendarSourcesService],
})
export class CalendarSourcesModule {}
