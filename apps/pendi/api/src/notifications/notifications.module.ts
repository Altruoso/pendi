import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { NotificationsConfig } from './notifications.config';
import { FcmSender } from './senders/fcm.sender';
import { ApnsSender } from './senders/apns.sender';
import { WebPushSender } from './senders/web-push.sender';

/**
 * Push notifications (FCM / APNs / Web Push). NOT global — feature modules that
 * emit notifications (messages, social, circles, stories) import this so the
 * push surface stays explicit and auditable. Repositories come from the global
 * DbModule.
 */
@Module({
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotificationsConfig,
    FcmSender,
    ApnsSender,
    WebPushSender,
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
