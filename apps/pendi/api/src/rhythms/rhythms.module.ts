import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { WeatherModule } from '../weather/weather.module';
import { RhythmsController } from './rhythms.controller';
import { RhythmsService } from './rhythms.service';
import { RhythmNotificationsService } from './rhythm-notifications.service';

@Module({
  // `NotificationsModule` is not global on purpose — a module that can reach out
  // to people declares it here, where it is auditable. This one can: see
  // `RhythmNotificationsService`.
  imports: [WeatherModule, NotificationsModule],
  controllers: [RhythmsController],
  providers: [RhythmsService, RhythmNotificationsService],
  exports: [RhythmsService],
})
export class RhythmsModule {}
