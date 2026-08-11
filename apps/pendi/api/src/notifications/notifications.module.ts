import { Module } from '@nestjs/common';
import { CHAT_NUDGE_SINK, NOOP_CHAT_NUDGE_SINK } from './chat-nudge.port';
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
    {
      // Delivery to a person's linked chat accounts (see `chat-nudge.port.ts`).
      // The no-op is the honest default and the permanent answer for any
      // deployment running no chat adapter; a real sink replaces this binding,
      // and nothing else in this module moves when it does.
      provide: CHAT_NUDGE_SINK,
      useValue: NOOP_CHAT_NUDGE_SINK,
    },
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
