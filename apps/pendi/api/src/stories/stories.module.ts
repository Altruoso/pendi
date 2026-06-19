import { Module } from '@nestjs/common';
import { StoriesController } from './stories.controller';
import { StoriesService } from './stories.service';
import { StoriesPoller } from './stories.poller';
import { NotificationsModule } from '../notifications/notifications.module';

/**
 * Ephemeral stories. Repositories come from the global DbModule, StorageService
 * from the global StorageModule and RealtimeService from the global
 * RealtimeModule; NotificationsModule is imported to push new stories to their
 * audience.
 */
@Module({
  imports: [NotificationsModule],
  controllers: [StoriesController],
  providers: [StoriesService, StoriesPoller],
  exports: [StoriesService],
})
export class StoriesModule {}
