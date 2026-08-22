import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CHAT_NUDGE_SINK,
  NOOP_CHAT_NUDGE_SINK,
  pickChatNudgeSink,
  type ChatNudgeSink,
} from './chat-nudge.port';
import { BusChatNudgeSink } from './chat-nudge.sink';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { NotificationsConfig } from './notifications.config';
import { FcmSender } from './senders/fcm.sender';
import { ApnsSender } from './senders/apns.sender';
import { WebPushSender } from './senders/web-push.sender';

/**
 * Deliberately NOT global: every feature that emits a notification imports it, so
 * the surface stays explicit and auditable.
 */
@Module({
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotificationsConfig,
    FcmSender,
    ApnsSender,
    WebPushSender,
    BusChatNudgeSink,
    {
      // The no-op is the honest answer with no broker: every publish would no-op
      // anyway, so the real sink's reads would be paid for and thrown away.
      // Resolved at DI time, after `.env` has loaded.
      provide: CHAT_NUDGE_SINK,
      inject: [ConfigService, BusChatNudgeSink],
      useFactory: (
        config: ConfigService,
        bus: BusChatNudgeSink,
      ): ChatNudgeSink =>
        pickChatNudgeSink(
          config.get<string>('RABBITMQ_URL'),
          bus,
          NOOP_CHAT_NUDGE_SINK,
        ),
    },
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
