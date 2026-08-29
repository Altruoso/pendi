import { Injectable, Logger } from '@nestjs/common';
import {
  cert,
  getApps,
  initializeApp,
  type App,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';
import type { DeviceTokenRow } from '@pendi/data';
import { NotificationsConfig } from '../notifications.config';
import {
  flattenData,
  type PushPayload,
  type PushSender,
  type SendOutcome,
} from './sender';

const APP_NAME = 'pendi-fcm';

/** Firebase Cloud Messaging — Android push, and iOS-via-FCM if ever used. */
@Injectable()
export class FcmSender implements PushSender {
  readonly transport = 'fcm' as const;
  private readonly log = new Logger('FcmSender');
  private messaging: Messaging | null = null;

  constructor(config: NotificationsConfig) {
    const credential = config.fcmCredential();
    if (!credential) return;
    try {
      const existing = getApps().find((a: App) => a.name === APP_NAME);
      const app =
        existing ??
        initializeApp(
          { credential: cert(credential as ServiceAccount) },
          APP_NAME,
        );
      this.messaging = getMessaging(app);
    } catch (err) {
      this.log.warn(`FCM disabled: ${(err as Error).message}`);
    }
  }

  get enabled(): boolean {
    return this.messaging !== null;
  }

  async send(row: DeviceTokenRow, payload: PushPayload): Promise<SendOutcome> {
    if (!this.messaging) return { prune: false };
    try {
      await this.messaging.send({
        token: row.token,
        notification: { title: payload.title, body: payload.body },
        data: flattenData(payload.data),
        android: {
          ...(payload.data.collapseKey
            ? { collapseKey: payload.data.collapseKey }
            : {}),
          notification: {
            channelId: 'default',
            ...(payload.data.collapseKey
              ? { tag: payload.data.collapseKey }
              : {}),
          },
        },
      });
      return { prune: false };
    } catch (err) {
      const code = (err as { code?: string }).code ?? '';
      const prune =
        code.includes('registration-token-not-registered') ||
        code.includes('invalid-registration-token') ||
        code.includes('invalid-argument');
      const detail = code || (err as Error).message;
      if (prune) this.log.warn(`FCM token dropped (${detail}).`);
      else this.log.warn(`FCM send error: ${detail}`);
      return { prune };
    }
  }
}
