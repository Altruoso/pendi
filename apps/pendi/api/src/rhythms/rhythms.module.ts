import { Module } from '@nestjs/common';
import { WeatherModule } from '../weather/weather.module';
import { RhythmsController } from './rhythms.controller';
import { RhythmsService } from './rhythms.service';

@Module({
  imports: [WeatherModule],
  controllers: [RhythmsController],
  providers: [RhythmsService],
  exports: [RhythmsService],
})
export class RhythmsModule {}
