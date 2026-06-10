import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';
import {
  GenerateDayPlanRequest,
  SaveOverrideRequest,
  ScheduleUpdateRequest,
  type GeneratedDayPlan,
  type ScheduleVersion,
  type DayOverride,
  type OnboardingProfile,
} from '@pendi/types';
import {
  buildBaseSchedule,
  resolveSchedule,
  expandSchedule,
} from '@pendi/engine';
import { WeatherService } from '../weather/weather.service';
import { scheduleToICS, dayToICS } from './ics';
import { StoreService } from '../store/store.service';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { PLAN_GENERATOR, type PlanGenerator } from './plan-generator';

const today = () => new Date().toISOString().slice(0, 10);
const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000)
    .toISOString()
    .slice(0, 10);

@Controller('plans')
@UseGuards(AuthGuard)
export class PlansController {
  constructor(
    @Inject(PLAN_GENERATOR) private readonly generator: PlanGenerator,
    private readonly weather: WeatherService,
    private readonly store: StoreService,
  ) {}

  /** A base schedule version from the profile (priority 0, effective from today). */
  private baseVersion(profile: OnboardingProfile): ScheduleVersion {
    return {
      id: randomUUID(),
      priority: 0,
      validFrom: today(),
      validUntil: null,
      blocks: buildBaseSchedule(profile),
      source: 'profile',
      createdAt: new Date().toISOString(),
    };
  }

  /** Resolve the blocks effective on `date`, persisting a base version on first use. */
  private async resolveBlocks(
    userId: string,
    profile: OnboardingProfile,
    date: string,
  ) {
    const versions = await this.store.getSchedules(userId);
    if (versions.length === 0) {
      const base = this.baseVersion(profile);
      await this.store.appendSchedule(userId, base);
      versions.push(base);
    }
    const resolved = resolveSchedule(versions, date);
    return resolved ? resolved.blocks : buildBaseSchedule(profile);
  }

  /** Resolve + expand a single day (schedule + overrides → energy curve), then refine copy. */
  @Post('generate')
  async generate(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<GeneratedDayPlan> {
    const parsed = GenerateDayPlanRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const { profile, date } = parsed.data;

    const weather = await this.weather.forLocationOnDate(
      profile.location,
      date,
    );
    const blocks = await this.resolveBlocks(userId, profile, date);
    const overrides = await this.store.getOverrides(userId, date);
    const plan = expandSchedule(blocks, profile, date, weather, overrides);
    return this.generator.refine(plan, profile);
  }

  /** Save a per-day adjustment (move/skip/swap/outcome) over the schedule. */
  @Post('override')
  async override(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    const parsed = SaveOverrideRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const override: DayOverride = {
      id: `${parsed.data.date}:${parsed.data.uid}`,
      ...parsed.data,
      source: 'user',
      createdAt: new Date().toISOString(),
    };
    await this.store.saveOverride(userId, override);
    return { ok: true };
  }

  /** Remove a per-day override (undo a one-time add / revert a this-day change). */
  @Delete('override/:date/:uid')
  async removeOverride(
    @Param('date') date: string,
    @Param('uid') uid: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException('Date must be YYYY-MM-DD');
    }
    await this.store.deleteOverride(userId, date, uid);
    return { ok: true };
  }

  /** The effective recurring schedule for a date (for editing the series). */
  @Get('schedule')
  async getSchedule(
    @CurrentUserId() userId: string,
    @Query('date') date?: string,
  ): Promise<ScheduleVersion> {
    const versions = await this.store.getSchedules(userId);
    const resolved = resolveSchedule(versions, date ?? today());
    if (!resolved) throw new NotFoundException('No schedule yet');
    return resolved;
  }

  /** Append a schedule version (append-only; temporary = higher priority + range). */
  @Post('schedule')
  async updateSchedule(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ScheduleVersion> {
    const parsed = ScheduleUpdateRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const version: ScheduleVersion = {
      id: randomUUID(),
      priority: parsed.data.priority ?? 0,
      validFrom: parsed.data.validFrom ?? today(),
      validUntil: parsed.data.validUntil ?? null,
      blocks: parsed.data.blocks,
      source: parsed.data.source,
      createdAt: new Date().toISOString(),
    };
    await this.store.appendSchedule(userId, version);
    return version;
  }

  /**
   * Recreate the standing schedule from the current profile — a full reset.
   * Wipes every schedule version and all upcoming (today-onward) per-day edits,
   * then generates a single fresh base from the latest amenities / commitments /
   * goals. Past days are untouched (their overrides remain).
   */
  @Post('schedule/recreate')
  async recreateSchedule(
    @CurrentUserId() userId: string,
  ): Promise<ScheduleVersion> {
    const profile = await this.store.getProfile(userId);
    if (!profile) throw new NotFoundException('No profile to build from');
    await this.store.clearSchedules(userId);
    await this.store.clearOverridesFrom(userId, today());
    const base = this.baseVersion(profile);
    await this.store.appendSchedule(userId, base);
    return base;
  }

  /** Subscribable recurring calendar: the standing schedule + overrides. */
  @Get('calendar.ics')
  async calendar(
    @CurrentUserId() userId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const versions = await this.store.getSchedules(userId);
    const resolved = resolveSchedule(versions, today());
    if (!resolved) throw new NotFoundException('No schedule yet');
    const overrides = await this.store.getOverridesRange(
      userId,
      addDays(today(), -30),
      addDays(today(), 90),
    );
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="pendi.ics"');
    return scheduleToICS(resolved, overrides);
  }

  /** Download a single day as an iCalendar file: `GET /plans/2026-06-10.ics`. */
  @Get(':date.ics')
  async exportDay(
    @Param('date') date: string,
    @CurrentUserId() userId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException('Date must be YYYY-MM-DD');
    }
    const profile = await this.store.getProfile(userId);
    if (!profile) throw new NotFoundException('No profile');
    const weather = await this.weather.forLocationOnDate(
      profile.location,
      date,
    );
    const blocks = await this.resolveBlocks(userId, profile, date);
    const overrides = await this.store.getOverrides(userId, date);
    const plan = expandSchedule(blocks, profile, date, weather, overrides);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="pendi-${date}.ics"`,
    );
    return dayToICS(plan);
  }
}
