import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { GenerateDayPlanRequest, type GeneratedDayPlan } from '@pendi/types';
import { WeatherService } from '../weather/weather.service';
import { dayPlanToICS, icsToHistoryEntries } from './ics';
import { StoreService } from '../store/store.service';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { PLAN_GENERATOR, type PlanGenerator } from './plan-generator';

@Controller('plans')
@UseGuards(AuthGuard)
export class PlansController {
  constructor(
    @Inject(PLAN_GENERATOR) private readonly generator: PlanGenerator,
    private readonly weather: WeatherService,
    private readonly store: StoreService,
  ) {}

  @Post('generate')
  async generate(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<GeneratedDayPlan> {
    const parsed = GenerateDayPlanRequest.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues);
    }
    const req = parsed.data;

    const weather = await this.weather.forLocationOnDate(
      req.profile.location,
      req.date,
    );

    // Cadence reads recent days back from their stored ICS (the day's events).
    const recent = await this.store.getRecentDays(userId);
    const stored = recent.flatMap((d) => icsToHistoryEntries(d.ics, d.date));
    req.history = [...req.history, ...stored];

    const plan = await this.generator.generate(req, weather);

    // Persist the generated day as one ICS document (upsert per user+date).
    await this.store.saveDay(userId, plan.date, dayPlanToICS(plan));

    return plan;
  }

  /** Download a stored day as an iCalendar file: `GET /plans/2026-06-10.ics`. */
  @Get(':date.ics')
  async exportIcs(
    @Param('date') date: string,
    @CurrentUserId() userId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException('Date must be YYYY-MM-DD');
    }
    const ics = await this.store.getDay(userId, date);
    if (!ics) throw new NotFoundException('No plan stored for that day');
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="pendi-${date}.ics"`,
    );
    return ics;
  }
}
