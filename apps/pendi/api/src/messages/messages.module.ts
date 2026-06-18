import { Module } from '@nestjs/common';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';

/**
 * Friend DMs + circle group threads. Every repository it needs is provided
 * globally by DbModule and RealtimeService by the global RealtimeModule, so no
 * imports are required.
 */
@Module({
  controllers: [MessagesController],
  providers: [MessagesService],
})
export class MessagesModule {}
