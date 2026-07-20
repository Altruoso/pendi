import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import {
  CalendarSourceRepository,
  DeviceTokenRepository,
  ExternalEventRepository,
  ProfileRepository,
} from '@pendi/data';
import { parseIcs } from '@pendi/engine';
import {
  type CalendarSource,
  type CalendarSyncResult,
  type CreateCalendarSourceRequest,
  isPollableCalendarSource,
  type UpdateCalendarSourceRequest,
} from '@pendi/types';
import {
  fetchIcsText,
  IcsFetchError,
  MAX_ICS_BYTES,
  normalizeCalendarUrl,
} from './ics-fetch';

/** How far back and forward we expand recurrence. Past days keep "what did I do
 *  yesterday" honest; the forward horizon is what planning actually reads. */
const WINDOW_PAST_DAYS = 30;
const WINDOW_FUTURE_DAYS = 365;

/** Per-source occurrence ceiling. Beyond this a calendar is not a schedule. */
const MAX_EVENTS_PER_SOURCE = 5_000;

const DAY_MS = 86_400_000;
const today = () => new Date().toISOString().slice(0, 10);
const shift = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);

/** Keep a stored sync error short and human — it renders in the settings row. */
const MAX_ERROR_LEN = 240;

@Injectable()
export class CalendarSourcesService {
  private readonly logger = new Logger(CalendarSourcesService.name);

  constructor(
    private readonly sources: CalendarSourceRepository,
    private readonly events: ExternalEventRepository,
    private readonly profiles: ProfileRepository,
    private readonly devices: DeviceTokenRepository,
  ) {}

  list(userId: string): Promise<CalendarSource[]> {
    return this.sources.listByUser(userId);
  }

  /**
   * The user's IANA zone, used to resolve zoned/floating ICS times into the
   * local wall-clock strings the rest of the app speaks. Device registrations
   * are the reliable source (the profile's location only carries a `timezone`
   * on the Open-Meteo geocoding path, so it is absent for most users); the
   * profile is the fallback, and the host zone the last resort.
   */
  async timeZoneFor(userId: string): Promise<string | undefined> {
    try {
      const byDevice = await this.devices.timezonesForUsers([userId]);
      const tz = byDevice.get(userId);
      if (tz) return tz;
    } catch {
      // Fall through — a zone we can't read is not a reason to fail an import.
    }
    try {
      const profile = await this.profiles.get(userId);
      return profile?.location?.timezone;
    } catch {
      return undefined;
    }
  }

  async create(
    userId: string,
    input: CreateCalendarSourceRequest,
  ): Promise<CalendarSource> {
    const pollable = isPollableCalendarSource(input.kind);
    let url: string | undefined;
    if (pollable) {
      if (!input.url?.trim()) {
        throw new BadRequestException(
          'This kind of calendar needs a subscription address.',
        );
      }
      url = this.validateUrl(input.url);
    }

    const created = await this.sources.createFor(userId, {
      kind: input.kind,
      name: input.name.trim(),
      enabled: input.enabled ?? true,
      createdAt: new Date().toISOString(),
      eventCount: 0,
      ...(url ? { url } : {}),
    });

    // Pull the first batch in the background so the row appears instantly and
    // fills in moments later; failures are recorded on the row, not thrown.
    if (pollable && created.enabled) {
      void this.sync(userId, created.id).catch(() => undefined);
    }
    return created;
  }

  async update(
    userId: string,
    id: string,
    input: UpdateCalendarSourceRequest,
  ): Promise<CalendarSource | null> {
    const existing = await this.sources.get(userId, id);
    if (!existing) return null;

    const patch: Partial<Omit<CalendarSource, 'id'>> = {};
    if (input.name !== undefined) patch.name = input.name.trim();
    if (input.enabled !== undefined) patch.enabled = input.enabled;
    if (input.url !== undefined) {
      if (!isPollableCalendarSource(existing.kind)) {
        throw new BadRequestException(
          'This calendar was imported from a file, so it has no address to change.',
        );
      }
      patch.url = this.validateUrl(input.url);
    }
    return this.sources.patch(userId, id, patch);
  }

  /** Removing a source must take its events with it, or they'd linger on every
   *  future day with nothing left to explain or refresh them. */
  async remove(userId: string, id: string): Promise<boolean> {
    const existing = await this.sources.get(userId, id);
    if (!existing) return false;
    await this.events.deleteBySource(userId, id);
    await this.sources.remove(userId, id);
    return true;
  }

  /** Import raw ICS text into a source, creating one if none was named. */
  async importText(
    userId: string,
    opts: { sourceId?: string; name?: string; ics: string },
  ): Promise<CalendarSyncResult> {
    if (opts.ics.length > MAX_ICS_BYTES) {
      throw new BadRequestException(
        'That calendar file is too large to import (over 5 MB).',
      );
    }

    let source: CalendarSource | null = null;
    if (opts.sourceId) {
      source = await this.sources.get(userId, opts.sourceId);
      if (!source) {
        throw new BadRequestException('That calendar is no longer connected.');
      }
    } else {
      source = await this.sources.createFor(userId, {
        kind: 'ics_file',
        name: (opts.name ?? 'Imported calendar').trim() || 'Imported calendar',
        enabled: true,
        createdAt: new Date().toISOString(),
        eventCount: 0,
      });
    }

    return this.ingest(userId, source, opts.ics);
  }

  /** Re-fetch a pollable source now (the manual "refresh" button). */
  async sync(userId: string, id: string): Promise<CalendarSyncResult | null> {
    const source = await this.sources.get(userId, id);
    if (!source) return null;
    if (!isPollableCalendarSource(source.kind)) {
      throw new BadRequestException(
        'This calendar came from a file — re-import it to refresh.',
      );
    }
    if (!source.url) {
      throw new BadRequestException(
        'This calendar has no subscription address yet.',
      );
    }

    let text: string;
    try {
      text = await fetchIcsText(source.url);
    } catch (err) {
      return this.stampFailure(userId, source, this.userMessage(err));
    }
    return this.ingest(userId, source, text);
  }

  /**
   * Parse + replace the stored occurrences for one source, then stamp the
   * outcome so the settings row can be honest about what happened.
   *
   * Replace-then-write (rather than a diff) is what makes "an event deleted
   * upstream disappears here too" true: `upsertMany` alone can only add or
   * update, so a stale row would survive forever. The window between the delete
   * and the writes is the accepted cost — a re-sync is a background refresh, not
   * a read path, and the next successful round restores everything.
   */
  private async ingest(
    userId: string,
    source: CalendarSource,
    ics: string,
  ): Promise<CalendarSyncResult> {
    const start = today();
    let parsed: ReturnType<typeof parseIcs>;
    try {
      parsed = parseIcs(ics, {
        sourceId: source.id,
        from: shift(start, -WINDOW_PAST_DAYS),
        to: shift(start, WINDOW_FUTURE_DAYS),
        timeZone: await this.timeZoneFor(userId),
        maxEvents: MAX_EVENTS_PER_SOURCE,
      });
    } catch (err) {
      return this.stampFailure(
        userId,
        source,
        'We couldn’t read that calendar file — it may be incomplete.',
        err,
      );
    }

    // The replace is not atomic — `upsertMany` issues one UPSERT per occurrence
    // — so a DB error partway through leaves the stored occurrences deleted or
    // half-written. If we let that throw past here, `stampSync` below never runs
    // and the row keeps advertising the LAST round's `ok`/`eventCount` over data
    // that is now empty: the settings surface would insist everything is fine
    // while the user's calendar is blank. Stamp the failure instead, with an
    // event count that matches what actually survived (nothing we can vouch for).
    try {
      await this.events.deleteBySource(userId, source.id);
      await this.events.upsertMany(userId, parsed);
    } catch (err) {
      return this.stampFailure(
        userId,
        source,
        'We read that calendar, but couldn’t save it just now — we’ll try again shortly.',
        err,
        0,
      );
    }

    const stamped = await this.sources.stampSync(userId, source.id, {
      lastSyncedAt: new Date().toISOString(),
      lastSyncStatus: 'ok',
      // Empty string, not `undefined`: the patch goes through SurrealDB MERGE,
      // which cannot REMOVE a key — an undefined would leave the previous
      // failure's text sitting on a now-healthy row. Readers gate on
      // `lastSyncStatus`, so an empty string reads as "nothing wrong".
      lastSyncError: '',
      eventCount: parsed.length,
    });
    return {
      source: stamped ?? { ...source, eventCount: parsed.length },
      eventCount: parsed.length,
      status: 'ok',
    };
  }

  private async stampFailure(
    userId: string,
    source: CalendarSource,
    message: string,
    cause?: unknown,
    /** Pass 0 when the failure happened DURING the write, so the row stops
     *  claiming a count for occurrences that are no longer there. Omit when the
     *  failure was upstream (fetch/parse) and the previous import is intact. */
    eventCount?: number,
  ): Promise<CalendarSyncResult> {
    if (cause) {
      this.logger.warn(
        `Calendar source ${source.id} sync failed: ${String(cause)}`,
      );
    }
    const error = message.slice(0, MAX_ERROR_LEN);
    const stamped = await this.sources.stampSync(userId, source.id, {
      lastSyncedAt: new Date().toISOString(),
      lastSyncStatus: 'error',
      lastSyncError: error,
      ...(eventCount === undefined ? {} : { eventCount }),
    });
    return {
      source: stamped ?? { ...source, lastSyncStatus: 'error' },
      // A failure upstream of the write leaves the previous import in place — a
      // failed refresh should not empty the user's day.
      eventCount: eventCount ?? stamped?.eventCount ?? source.eventCount ?? 0,
      status: 'error',
      error,
    };
  }

  /** Only `IcsFetchError` messages are safe to show; anything else could carry
   *  upstream response detail and is flattened to a generic line. */
  private userMessage(err: unknown): string {
    if (err instanceof IcsFetchError) return err.message;
    return 'We couldn’t reach that calendar just now.';
  }

  private validateUrl(raw: string): string {
    try {
      return normalizeCalendarUrl(raw);
    } catch (err) {
      throw new BadRequestException(this.userMessage(err));
    }
  }
}
