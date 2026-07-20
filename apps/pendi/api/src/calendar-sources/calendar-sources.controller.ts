import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ExternalEventRepository } from '@pendi/data';
import {
  type CalendarSource,
  type CalendarSourceList,
  type CalendarSyncResult,
  CreateCalendarSourceRequest,
  type ExternalEvent,
  ImportCalendarFileRequest,
  UpdateCalendarSourceRequest,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { CalendarSourcesService } from './calendar-sources.service';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Widest range a single read may span, so one query can't scan a decade. */
const MAX_RANGE_DAYS = 400;

/**
 * The user's connected external calendars.
 *
 * `@UseGuards(AuthGuard)` is on the CLASS and must stay there: this API has no
 * `@Public()` decorator and no global guard, and `@CurrentUserId()` silently
 * returns `''` on an unguarded route — which here would mean reading and
 * mutating a phantom account's calendars.
 */
@Controller('calendar-sources')
@UseGuards(AuthGuard)
export class CalendarSourcesController {
  constructor(
    private readonly sources: CalendarSourcesService,
    private readonly events: ExternalEventRepository,
  ) {}

  @Get()
  async list(@CurrentUserId() userId: string): Promise<CalendarSourceList> {
    return { sources: await this.sources.list(userId) };
  }

  /**
   * Imported occurrences for a day (`?date=`) or an inclusive range
   * (`?from=&to=`). Declared BEFORE the `:id` routes so `events` is never
   * swallowed as a source id — Nest matches in declaration order.
   */
  @Get('events')
  async listEvents(
    @CurrentUserId() userId: string,
    @Query('date') date?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<ExternalEvent[]> {
    if (date) {
      if (!DATE_RE.test(date)) throw new BadRequestException('Invalid date.');
      return this.events.byUserAndDate(userId, date);
    }
    if (!from || !DATE_RE.test(from)) {
      throw new BadRequestException('Invalid date range.');
    }
    const end = to && DATE_RE.test(to) ? to : from;
    if (end < from) throw new BadRequestException('Invalid date range.');
    const span =
      (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000;
    if (span > MAX_RANGE_DAYS) {
      throw new BadRequestException('That range is too wide.');
    }
    return this.events.byUserAndDateRange(userId, from, end);
  }

  @Post()
  async create(
    @CurrentUserId() userId: string,
    @Body() body: unknown,
  ): Promise<CalendarSource> {
    const parsed = CreateCalendarSourceRequest.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        'Check the calendar details and try again.',
      );
    }
    return this.sources.create(userId, parsed.data);
  }

  /** Import raw ICS text (a user-picked `.ics` file). Declared before `:id` for
   *  the same route-ordering reason as `events`. */
  @Post('import')
  async import(
    @CurrentUserId() userId: string,
    @Body() body: unknown,
  ): Promise<CalendarSyncResult> {
    const parsed = ImportCalendarFileRequest.safeParse(body);
    if (!parsed.success || !parsed.data.ics.trim()) {
      throw new BadRequestException('That file didn’t contain a calendar.');
    }
    return this.sources.importText(userId, parsed.data);
  }

  @Patch(':id')
  async update(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<CalendarSource> {
    const parsed = UpdateCalendarSourceRequest.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        'Check the calendar details and try again.',
      );
    }
    const updated = await this.sources.update(userId, id, parsed.data);
    if (!updated) throw new NotFoundException('Calendar not found.');
    return updated;
  }

  @Delete(':id')
  async remove(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<{ ok: true }> {
    const removed = await this.sources.remove(userId, id);
    if (!removed) throw new NotFoundException('Calendar not found.');
    return { ok: true };
  }

  @Post(':id/sync')
  async sync(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<CalendarSyncResult> {
    // Optional: the caller's IANA zone, so a manual refresh self-heals a source
    // saved before we captured one. A garbage value is ignored, not fatal.
    const tz =
      typeof body === 'object' && body !== null
        ? (body as { timeZone?: unknown }).timeZone
        : undefined;
    const result = await this.sources.sync(
      userId,
      id,
      typeof tz === 'string' && tz ? tz : undefined,
    );
    if (!result) throw new NotFoundException('Calendar not found.');
    return result;
  }
}
