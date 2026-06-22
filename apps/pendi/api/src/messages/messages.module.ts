import { Module } from '@nestjs/common';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';
import { EmbedService } from './embed.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { ClipsModule } from '../clips/clips.module';

/**
 * Friend DMs + circle group threads. Repositories come from the global DbModule,
 * RealtimeService from the global RealtimeModule, and StorageService/CacheService
 * from their @Global modules; NotificationsModule pushes to offline devices and
 * ClipsModule supplies Klipy share-tracking + URL validation. EmbedService
 * (link previews) is local to this module.
 */
@Module({
  imports: [NotificationsModule, ClipsModule],
  controllers: [MessagesController],
  providers: [MessagesService, EmbedService],
})
export class MessagesModule {}
