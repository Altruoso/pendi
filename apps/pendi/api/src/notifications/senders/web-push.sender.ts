import { Injectable, Logger } from '@nestjs/common';
import webpush, { WebPushError } from 'web-push';
import type { DeviceTokenRow } from '@pendi/data';
import { NotificationsConfig } from '../notifications.config';
import {
  flattenData,
  type PushPayload,
  type PushSender,
  type SendOutcome,
} from './sender';

/** Web Push (VAPID) — browser notifications via a service worker. */
@Injectable()
export class WebPushSender implements PushSender {
  readonly transport = 'webpush' as const;
  private readonly log = new Logger('WebPushSender');
  /** Exposed so the client can fetch it to subscribe (null = disabled). */
  readonly publicKey: string | null;

  constructor(config: NotificationsConfig) {
    const v = config.vapid();
    if (v) {
      webpush.setVapidDetails(v.subject, v.publicKey, v.privateKey);
      this.publicKey = v.publicKey;
    } else {
      this.publicKey = null;
    }
  }

  get enabled(): boolean {
    return this.publicKey !== null;
  }

  async send(row: DeviceTokenRow, payload: PushPayload): Promise<SendOutcome> {
    if (!this.enabled || !row.p256dh || !row.auth) return { prune: false };
    try {
      await webpush.sendNotification(
        { endpoint: row.token, keys: { p256dh: row.p256dh, auth: row.auth } },
        JSON.stringify({
          title: payload.title,
          body: payload.body,
          data: flattenData(payload.data),
        }),
        { TTL: 60 },
      );
      return { prune: false };
    } catch (err) {
      const status =
        err instanceof WebPushError
          ? err.statusCode
          : (err as { statusCode?: number }).statusCode;
      const prune = status === 404 || status === 410;
      if (!prune)
        this.log.warn(`Web Push send error: ${(err as Error).message}`);
      return { prune };
    }
  }
}
