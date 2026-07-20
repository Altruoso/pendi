import { Module } from '@nestjs/common';

/**
 * Inbound calendar interop: the user's connected external calendars
 * (`calendar_source`) and the normalized events imported from them
 * (`external_event`) — CRUD, ICS file import, subscription-URL polling and
 * manual re-sync.
 *
 * Skeleton — the controller/service/poller land here.
 *
 * Kind-agnostic by construction: branch on `CalendarSourceKind` (and
 * `isPollableCalendarSource`), never on a vendor name, so a new backend is a new
 * enum value rather than a new code path. Parsing belongs to
 * `parseIcs` in `@pendi/engine` (shared with the on-device path), not here.
 */
@Module({
  imports: [],
  controllers: [],
  providers: [],
  exports: [],
})
export class CalendarSourcesModule {}
