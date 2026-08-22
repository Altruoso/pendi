import { Module } from '@nestjs/common';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';
import { EmbedService } from './embed.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { ClipsModule } from '../clips/clips.module';

/** Friend DMs and circle group threads. `EmbedService` (link previews) is local
 *  to this module; everything else comes from the @Global modules. */
@Module({
  imports: [NotificationsModule, ClipsModule],
  controllers: [MessagesController],
  providers: [MessagesService, EmbedService],
})
export class MessagesModule {}
