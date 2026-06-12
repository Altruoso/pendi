import { Module } from '@nestjs/common';
import { PlansModule } from '../plans/plans.module';
import { WeatherModule } from '../weather/weather.module';
import { MediaModule } from '../media/media.module';
import { PursuitsModule } from '../pursuits/pursuits.module';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';

@Module({
  imports: [PlansModule, WeatherModule, MediaModule, PursuitsModule],
  controllers: [ChatController],
  providers: [ChatService],
})
export class ChatModule {}
