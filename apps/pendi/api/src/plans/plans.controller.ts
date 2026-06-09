import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  Inject,
  Post,
} from '@nestjs/common';
import {
  GenerateDayPlanRequest,
  type GeneratedDayPlan,
  type PlanHistoryEntry,
} from '@pendi/types';
import { WeatherService } from '../weather/weather.service';
import { StoreService } from '../store/store.service';
import { PLAN_GENERATOR, type PlanGenerator } from './plan-generator';

@Controller('plans')
export class PlansController {
  constructor(
    @Inject(PLAN_GENERATOR) private readonly generator: PlanGenerator,
    private readonly weather: WeatherService,
    private readonly store: StoreService,
  ) {}

  @Post('generate')
  async generate(
    @Body() body: unknown,
    @Headers('x-user-id') userId?: string,
  ): Promise<GeneratedDayPlan> {
    const parsed = GenerateDayPlanRequest.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues);
    }
    const req = parsed.data;

    const weather = await this.weather.forLocation(req.profile.location);

    // Merge any client-supplied history with the user's server-stored history.
    if (userId) {
      const stored = await this.store.getHistory(userId);
      req.history = [...req.history, ...stored];
    }

    const plan = await this.generator.generate(req, weather);

    // Record which interests were featured, for tomorrow's cadence.
    if (userId) {
      const entries: PlanHistoryEntry[] = plan.blocks
        .filter((b) => b.interest)
        .map((b) => ({
          date: plan.date,
          interest: b.interest,
          activityType: b.activityType,
        }));
      await this.store.addHistory(userId, entries);
    }

    return plan;
  }
}
