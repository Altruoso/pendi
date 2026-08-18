import { Module } from '@nestjs/common';
import { PlansModule } from '../plans/plans.module';
import { WeatherModule } from '../weather/weather.module';
import { MediaModule } from '../media/media.module';
import { PursuitsModule } from '../pursuits/pursuits.module';
import { TodosModule } from '../todos/todos.module';
import { ProjectsModule } from '../projects/projects.module';
import { TrackerModule } from '../tracker/tracker.module';
import { SocialModule } from '../social/social.module';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';
import { ClientLookupBroker } from './client-lookup.broker';

@Module({
  imports: [
    PlansModule,
    WeatherModule,
    MediaModule,
    PursuitsModule,
    TodosModule,
    ProjectsModule,
    // TodosModule also supplies the live timer; TrackerModule the tap, and
    // SocialModule the friends/free-time reads behind get_mutual_availability.
    TrackerModule,
    SocialModule,
  ],
  controllers: [ChatController],
  providers: [ChatService, ClientLookupBroker],
})
export class ChatModule {}
