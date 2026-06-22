import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { WeatherModule } from '../weather/weather.module';
import { PlansController } from './plans.controller';
import { PlansService } from './plans.service';
import { AvailabilityService } from './availability.service';
import { AvailabilityVisibilityService } from './availability-visibility.service';
import { AvailabilityNotifierService } from './availability-notifier.service';
import { ReflectionService } from './reflection.service';
import {
  HeuristicGenerator,
  PLAN_GENERATOR,
  type PlanGenerator,
} from './plan-generator';
import { ClaudeGenerator } from './claude.generator';

@Module({
  imports: [WeatherModule],
  controllers: [PlansController],
  providers: [
    PlansService,
    AvailabilityService,
    AvailabilityVisibilityService,
    AvailabilityNotifierService,
    ReflectionService,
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
  ],
})
export class PlansModule {}
