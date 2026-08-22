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
  UseGuards,
} from '@nestjs/common';
import {
  GenerateDayPlanRequest,
  LogCycleActualsRequest,
  SaveOverrideRequest,
  ScheduleUpdateRequest,
  type BalanceDay,
  type CycleActuals,
  type BalanceReflectionResponse,
  type GeneratedDayPlan,
  type ScheduleVersion,
} from '@pendi/types';
import { WeatherService } from '../weather/weather.service';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { PlansService, today } from './plans.service';
import { ReflectionService } from './reflection.service';

@Controller('plans')
@UseGuards(AuthGuard)
export class PlansController {
  constructor(
    private readonly plans: PlansService,
    private readonly weather: WeatherService,
    private readonly reflection: ReflectionService,
  ) {}

  @Post('generate')
  async generate(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<GeneratedDayPlan> {
    const parsed = GenerateDayPlanRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const { profile, date, refresh, refine, health, nowMin } = parsed.data;
    return this.plans.generateForDate(userId, date, {
      profile,
      refine,
      refresh,
      health,
      nowMin,
    });
  }

  /** A per-day adjustment over the standing schedule, which it never edits. */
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

  /** `today` is the CLIENT's local date, and it anchors the tense — a server
   *  that guessed would write about tomorrow in the past. */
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

  /** What actually happened, over what was allotted. The UI invites one or the
   *  other by personality; the API accepts either from anyone. */
  @Post('balance/log')
  async logBalanceActuals(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<CycleActuals> {
    const parsed = LogCycleActualsRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.plans.logCycleActuals(userId, parsed.data);
  }

  @Get('schedule')
  async getSchedule(
    @CurrentUserId() userId: string,
    @Query('date') date?: string,
  ): Promise<ScheduleVersion> {
    const resolved = await this.plans.getSchedule(userId, date ?? today());
    if (!resolved) throw new NotFoundException('No schedule yet');
    return resolved;
  }

  /** Append-only: a temporary change is a higher priority plus a range, never
   *  an edit to what is already there. */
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
   * A full reset: every schedule version and every today-onward per-day edit
   * goes, replaced by one fresh base from the current profile. Past days keep
   * their overrides.
   */
  @Post('schedule/recreate')
  async recreateSchedule(
    @CurrentUserId() userId: string,
  ): Promise<ScheduleVersion> {
    return this.plans.recreate(userId);
  }
}
