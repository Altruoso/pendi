import { Module } from '@nestjs/common';
import { CalendarPollerService } from './calendar-poller.service';
import { CalendarSourcesController } from './calendar-sources.controller';
import { CalendarSourcesService } from './calendar-sources.service';

/**
 * Inbound calendar interop: the user's connected external calendars
 * (`calendar_source`) and the normalized events imported from them
 * (`external_event`) — CRUD, ICS file import, subscription-URL polling and
 * manual re-sync.
 *
 * One ICS ingestion layer covers every mainstream calendar: Google and
 * Apple/iCloud both publish `.ics` (file export and secret subscription URL),
 * and a Notion calendar is a front-end over a connected Google/iCloud/Outlook
 * account — so importing the account behind it IS importing Notion. That is why
 * there is no per-vendor adapter here and why there should never be one.
 *
 * Kind-agnostic by construction: branch on `CalendarSourceKind` (and
 * `isPollableCalendarSource`), never on a vendor name, so a new backend is a new
 * enum value rather than a new code path. Parsing belongs to
 * `parseIcs` in `@pendi/engine` (shared with the on-device path), not here.
 *
 * Repositories are injected by class from the `@Global` DbModule, and
 * `CacheService` from the `@Global` CacheModule, so neither needs an import here.
 */
@Module({
  imports: [],
  controllers: [CalendarSourcesController],
  providers: [CalendarSourcesService, CalendarPollerService],
  exports: [CalendarSourcesService],
})
export class CalendarSourcesModule {}
