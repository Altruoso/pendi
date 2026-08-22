import { Module } from '@nestjs/common';
import { StoriesController } from './stories.controller';
import { StoriesService } from './stories.service';
import { StoriesPoller } from './stories.poller';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [NotificationsModule],
  controllers: [StoriesController],
  providers: [StoriesService, StoriesPoller],
  exports: [StoriesService],
})
export class StoriesModule {}
