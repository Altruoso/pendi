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
import {
  CreateTrackerGroupRequest,
  CreateTrackerRequest,
  IngestTrackerRequest,
  LogTrackerRequest,
  MARKABLE_SYSTEMS,
  MarkActivityRequest,
  TrackerSystem,
  UpdateTrackerGroupRequest,
  UpdateTrackerRequest,
  type LogTrackerResponse,
  type Tracker,
  type TrackerGroup,
  type TrackerSignalDef,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { TrackerService } from './tracker.service';

/**
 * Trackers: a user's named metrics + their series. `manual` trackers store their
 * `data.counts`; `derived` trackers surface an ambient signal computed on read
 * (`GET :id/series`); `external` trackers ingest via `POST :id/ingest`. Reusable
 * groups (`/tracker/groups`) are the WHO/WHAT a derived tracker folds over.
 *
 * NOTE: route ORDER matters — the static/collection routes (`signals`, `refs`,
 * `groups`, `:id/series`) are declared BEFORE `:id` so `:id` never shadows them.
 */
@Controller('tracker')
@UseGuards(AuthGuard)
export class TrackerController {
  constructor(private readonly trackers: TrackerService) {}

  @Get()
  list(@CurrentUserId() userId: string): Promise<Tracker[]> {
    return this.trackers.list(userId);
  }

  @Post()
  create(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Tracker> {
    const parsed = CreateTrackerRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.trackers.create(userId, parsed.data);
  }

  /** The offered ambient-signal catalog (for the config picker). */
  @Get('signals')
  signals(): TrackerSignalDef[] {
    return this.trackers.signals();
  }

  /** Record an explicit ambient mark (commitment attended / amenity used) — the one
   *  sanctioned manual capture, for systems with no other interaction to observe. */
  @Post('mark')
  async mark(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    const parsed = MarkActivityRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    if (!MARKABLE_SYSTEMS.includes(parsed.data.system)) {
      // rhythm/media are captured automatically; only commitment/amenity accept a
      // hand mark (they have no other interaction to observe).
      throw new BadRequestException('System is not manually markable');
    }
    await this.trackers.mark(
      userId,
      parsed.data.system,
      parsed.data.ref,
      parsed.data.day,
      parsed.data.delta,
    );
    return { ok: true };
  }

  /** Ad-hoc single-signal series (no saved tracker) — for the reverse mini-views
   *  embedded back into pursuits/rhythms/chat. `tz` = client `getTimezoneOffset()`. */
  @Get('signal-series')
  signalSeries(
    @CurrentUserId() userId: string,
    @Query('system') system: string,
    @Query('metric') metric: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('ref') ref?: string,
    @Query('tz') tz?: string,
  ): Promise<Record<string, number>> {
    const parsed = TrackerSystem.safeParse(system);
    if (!parsed.success) throw new BadRequestException('Unknown system');
    if (!metric || !from || !to) {
      throw new BadRequestException('metric, from and to are required');
    }
    const tzOffsetMin = Number.isFinite(Number(tz)) ? Number(tz) : 0;
    return this.trackers.signalSeries(
      userId,
      parsed.data,
      metric,
      ref,
      from,
      to,
      tzOffsetMin,
    );
  }

  /** Selectable refs for a system's picker (which show / person / rhythm). */
  @Get('refs')
  refs(
    @CurrentUserId() userId: string,
    @Query('system') system: string,
  ): Promise<Array<{ id: string; label: string }>> {
    const parsed = TrackerSystem.safeParse(system);
    if (!parsed.success) throw new BadRequestException('Unknown system');
    return this.trackers.refs(userId, parsed.data);
  }

  // ── Reusable groups ──
  @Get('groups')
  listGroups(@CurrentUserId() userId: string): Promise<TrackerGroup[]> {
    return this.trackers.listGroups(userId);
  }

  @Post('groups')
  createGroup(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<TrackerGroup> {
    const parsed = CreateTrackerGroupRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.trackers.createGroup(userId, parsed.data);
  }

  @Get('groups/:gid')
  async getGroup(
    @CurrentUserId() userId: string,
    @Param('gid') gid: string,
  ): Promise<TrackerGroup> {
    const g = await this.trackers.getGroup(userId, gid);
    if (!g) throw new NotFoundException('Group not found');
    return g;
  }

  @Patch('groups/:gid')
  updateGroup(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
    @Param('gid') gid: string,
  ): Promise<TrackerGroup> {
    const parsed = UpdateTrackerGroupRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.trackers.updateGroup(userId, gid, parsed.data);
  }

  @Delete('groups/:gid')
  async removeGroup(
    @CurrentUserId() userId: string,
    @Param('gid') gid: string,
  ): Promise<{ ok: true }> {
    await this.trackers.removeGroup(userId, gid);
    return { ok: true };
  }

  /** The derived per-day series for a `derived` tracker over [from,to]. `tz` is
   *  the client's `getTimezoneOffset()` (minutes) for local-day bucketing. */
  @Get(':id/series')
  series(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('tz') tz?: string,
  ): Promise<Record<string, number>> {
    if (!from || !to) throw new BadRequestException('from and to are required');
    const tzOffsetMin = Number.isFinite(Number(tz)) ? Number(tz) : 0;
    return this.trackers.series(userId, id, from, to, tzOffsetMin);
  }

  /**
   * Move one day by a signed amount — the tap (docs/BOT.md § "Logging a
   * tracker"). Use this and not `PATCH :id` for anything a person presses:
   * that one replaces the whole series and loses concurrent taps.
   *
   * Declared above `:id` with the other multi-segment routes, per the note at
   * the top of this file.
   */
  @Post(':id/log')
  log(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<LogTrackerResponse> {
    const parsed = LogTrackerRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.trackers.log(userId, id, parsed.data);
  }

  @Get(':id')
  async get(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<Tracker> {
    const t = await this.trackers.get(userId, id);
    if (!t) throw new NotFoundException('Tracker not found');
    return t;
  }

  @Patch(':id')
  update(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<Tracker> {
    const parsed = UpdateTrackerRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.trackers.update(userId, id, parsed.data);
  }

  @Delete(':id')
  async remove(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<{ ok: true }> {
    await this.trackers.remove(userId, id);
    return { ok: true };
  }

  /** External ingestion (the `external` source). Body: { entries, mode }. */
  @Post(':id/ingest')
  ingest(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<Tracker> {
    const parsed = IngestTrackerRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.trackers.ingest(userId, id, parsed.data);
  }
}
