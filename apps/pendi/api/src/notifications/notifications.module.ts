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
 * Notification delivery (FCM / APNs / Web Push, and the chat seam). NOT global —
 * feature modules that emit notifications (messages, social, circles, stories)
 * import this so the surface stays explicit and auditable. Repositories come
 * from the global DbModule.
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
      // Delivery to a person's linked chat accounts (see `chat-nudge.port.ts`).
      // The no-op stays the honest answer for a deployment with no broker —
      // where every publish would no-op anyway, so the reads the real sink makes
      // would be paid for and thrown away. Resolved from ConfigService at DI
      // time, after `.env` has loaded, exactly as `RealtimeModule` picks its own
      // sink; nothing else in this module moves either way.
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
