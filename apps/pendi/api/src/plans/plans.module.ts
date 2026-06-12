import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { WeatherModule } from '../weather/weather.module';
import { PlansController } from './plans.controller';
import { PlansService } from './plans.service';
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
  exports: [PlansService],
})
export class PlansModule {}
