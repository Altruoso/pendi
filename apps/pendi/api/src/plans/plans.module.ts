import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationsModule } from '../notifications/notifications.module';
import { WeatherModule } from '../weather/weather.module';
import { PlansController } from './plans.controller';
import { PlanConflictsController } from './plan-conflicts.controller';
import { PlansService } from './plans.service';
import { AvailabilityService } from './availability.service';
import { AvailabilityVisibilityService } from './availability-visibility.service';
import { AvailabilityNotifierService } from './availability-notifier.service';
import { ReflectionService } from './reflection.service';
import { PlanBlockNotificationsService } from './plan-block-notifications.service';
import { PlanChangeNotifier } from './plan-change.notifier';
import {
  HeuristicGenerator,
  PLAN_GENERATOR,
  type PlanGenerator,
} from './plan-generator';
import { ClaudeGenerator } from './claude.generator';

@Module({
  imports: [WeatherModule, NotificationsModule],
  // `PlanConflictsController` is registered FIRST deliberately. `PlansController`
  // ends with `@Get(':date.ics')`, and a single-segment pattern must never get
  // the chance to swallow `/plans/conflicts/...`; declaring the specific routes
  // ahead of the parameterised ones costs nothing and removes the question.
  controllers: [PlanConflictsController, PlansController],
  providers: [
    PlansService,
    AvailabilityService,
    AvailabilityVisibilityService,
    AvailabilityNotifierService,
    ReflectionService,
    PlanChangeNotifier,
    PlanBlockNotificationsService,
    {
      provide: PLAN_GENERATOR,
      inject: [ConfigService],
      useFactory: (config: ConfigService): PlanGenerator => {
        const key = config.get<string>('ANTHROPIC_API_KEY');
        return key ? new ClaudeGenerator(key) : new HeuristicGenerator();
      },
    },
  ],
  exports: [
    PlansService,
    AvailabilityService,
    AvailabilityVisibilityService,
    AvailabilityNotifierService,
    PlanBlockNotificationsService,
    PlanChangeNotifier,
  ],
})
export class PlansModule {}
