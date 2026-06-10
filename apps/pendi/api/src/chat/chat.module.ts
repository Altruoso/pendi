import { Module } from '@nestjs/common';
import { PlansModule } from '../plans/plans.module';
import { WeatherModule } from '../weather/weather.module';
import { MediaModule } from '../media/media.module';
import { FeedsModule } from '../feeds/feeds.module';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';

@Module({
  imports: [PlansModule, WeatherModule, MediaModule, FeedsModule],
  controllers: [ChatController],
  providers: [ChatService],
})
export class ChatModule {}
