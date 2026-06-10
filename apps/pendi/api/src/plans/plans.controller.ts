import {
  BadRequestException,
  Body,
  Controller,
  Inject,
  Post,
  UseGuards,
} from '@nestjs/common';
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
}
