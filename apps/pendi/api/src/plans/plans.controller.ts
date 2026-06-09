import {
  BadRequestException,
  Body,
  Controller,
  Inject,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  GenerateDayPlanRequest,
  type GeneratedDayPlan,
  type PlanHistoryEntry,
} from '@pendi/types';
import { WeatherService } from '../weather/weather.service';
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

    // Merge any client-supplied history with the account's stored history.
    const stored = await this.store.getHistory(userId);
    req.history = [...req.history, ...stored];

    const plan = await this.generator.generate(req, weather);

    // Record which interests were featured, for tomorrow's cadence.
    const entries: PlanHistoryEntry[] = plan.blocks
      .filter((b) => b.interest)
      .map((b) => ({
        date: plan.date,
        interest: b.interest,
        activityType: b.activityType,
      }));
    await this.store.addHistory(userId, entries);

    return plan;
  }
}
