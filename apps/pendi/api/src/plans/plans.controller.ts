import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  GenerateDayPlanRequest,
  LogCycleActualsRequest,
  SaveOverrideRequest,
  ScheduleUpdateRequest,
  type BalanceDay,
  type CycleActuals,
  type BalanceReflectionResponse,
  type GeneratedDayPlan,
  type HydrationDay,
  type ScheduleVersion,
} from '@pendi/types';
import { WeatherService } from '../weather/weather.service';
import { scheduleToICS, dayToICS } from './ics';
import { OverrideRepository } from './plans.repository';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { PlansService, today, addDays } from './plans.service';
import { ReflectionService } from './reflection.service';

@Controller('plans')
@UseGuards(AuthGuard)
export class PlansController {
  constructor(
    private readonly plans: PlansService,
    private readonly weather: WeatherService,
    private readonly overrides: OverrideRepository,
    private readonly reflection: ReflectionService,
  ) {}

  /** Resolve + expand a single day (schedule + overrides → energy curve), then refine copy. */
  @Post('generate')
  async generate(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<GeneratedDayPlan> {
    const parsed = GenerateDayPlanRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const { profile, date, refresh, refine, health } = parsed.data;
    return this.plans.generateForDate(userId, date, {
      profile,
      refine,
      refresh,
      health,
    });
  }

  /** Save a per-day adjustment (move/skip/swap/outcome) over the schedule. */
  @Post('override')
  async override(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    const parsed = SaveOverrideRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.plans.applyOverride(userId, parsed.data);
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
    await this.plans.removeOverride(userId, date, uid);
    return { ok: true };
  }

  /** One warm sentence about how a cycle's hours landed (the donut caption).
   *  `today` (optional) is the client's local date — it anchors the tense. */
  @Get('balance/reflection')
  async balanceReflection(
    @CurrentUserId() userId: string,
    @Query('date') date?: string,
    @Query('today') clientToday?: string,
  ): Promise<BalanceReflectionResponse> {
    const DATE = /^\d{4}-\d{2}-\d{2}$/;
    if (!date || !DATE.test(date)) {
      throw new BadRequestException('date must be YYYY-MM-DD');
    }
    return this.reflection.reflect(
      userId,
      date,
      clientToday && DATE.test(clientToday) ? clientToday : undefined,
    );
  }

  /** Per-cycle balance + quota adherence over a range (Goals tab charts). */
  @Get('balance')
  async balance(
    @CurrentUserId() userId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<BalanceDay[]> {
    const DATE = /^\d{4}-\d{2}-\d{2}$/;
    if (!from || !to || !DATE.test(from) || !DATE.test(to)) {
      throw new BadRequestException('from/to must be YYYY-MM-DD');
    }
    return this.plans.balanceHistory(userId, from, to);
  }

  /** Log a cycle's actual social / you-time hours (reality over allotment).
   *  Which one the UI invites depends on the personality modifier; the API
   *  accepts either from anyone. Also carries the day's water intake (ml). */
  @Post('balance/log')
  async logBalanceActuals(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<CycleActuals> {
    const parsed = LogCycleActualsRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.plans.logCycleActuals(userId, parsed.data);
  }

  /** Water intake (ml) per day over a range — the lightweight read the tree
   *  widget's hydration graph and the Reflect tab plot (no balance compute). */
  @Get('hydration')
  async hydration(
    @CurrentUserId() userId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<HydrationDay[]> {
    const DATE = /^\d{4}-\d{2}-\d{2}$/;
    if (!from || !to || !DATE.test(from) || !DATE.test(to)) {
      throw new BadRequestException('from/to must be YYYY-MM-DD');
    }
    return this.plans.hydrationHistory(userId, from, to);
  }

  /** The effective recurring schedule for a date (for editing the series). */
  @Get('schedule')
  async getSchedule(
    @CurrentUserId() userId: string,
    @Query('date') date?: string,
  ): Promise<ScheduleVersion> {
    const resolved = await this.plans.getSchedule(userId, date ?? today());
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
    return this.plans.appendVersion(userId, parsed.data);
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
    return this.plans.recreate(userId);
  }

  /** Subscribable recurring calendar: the standing schedule + overrides. */
  @Get('calendar.ics')
  async calendar(
    @CurrentUserId() userId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const resolved = await this.plans.getSchedule(userId, today());
    if (!resolved) throw new NotFoundException('No schedule yet');
    const overrides = await this.overrides.byRange(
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
    const plan = await this.plans.generateForDate(userId, date);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="pendi-${date}.ics"`,
    );
    return dayToICS(plan);
  }
}
