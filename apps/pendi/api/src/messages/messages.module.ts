import { Module } from '@nestjs/common';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';
import { NotificationsModule } from '../notifications/notifications.module';

/**
 * Friend DMs + circle group threads. Repositories come from the global DbModule
 * and RealtimeService from the global RealtimeModule; NotificationsModule is
 * imported explicitly to push new messages to offline/other devices.
 */
@Module({
  imports: [NotificationsModule],
  controllers: [MessagesController],
  providers: [MessagesService],
})
export class MessagesModule {}
