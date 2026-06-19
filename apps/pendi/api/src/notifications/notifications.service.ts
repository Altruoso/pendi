import { Injectable } from '@nestjs/common';
import {
  DeviceTokenRepository,
  NotificationRepository,
  type DeviceTokenRow,
} from '@pendi/data';
import {
  NotificationPrefs,
  type InAppNotification,
  type NotificationCategory,
  type RegisterDeviceRequest,
  type UnregisterDeviceRequest,
} from '@pendi/types';
import { ApnsSender } from './senders/apns.sender';
import { FcmSender } from './senders/fcm.sender';
import { WebPushSender } from './senders/web-push.sender';
import {
  flattenData,
  type PushPayload,
  type PushSender,
} from './senders/sender';

/**
 * Multi-device push. `notifyUser`/`notifyUsers` broadcast to every device a
 * user has registered, gated by the user's per-category preference, with stale
 * tokens pruned automatically. Callers pass an already-filtered recipient set
 * (the acting user excluded, blocks removed) — this layer doesn't know the
 * social graph.
 */
@Injectable()
export class NotificationsService {
  private readonly senders: Record<PushSender['transport'], PushSender>;

  constructor(
    private readonly deviceTokens: DeviceTokenRepository,
    private readonly notifications: NotificationRepository,
    fcm: FcmSender,
    apns: ApnsSender,
    web: WebPushSender,
  ) {
    this.senders = { fcm, apns, webpush: web };
  }

  get vapidPublicKey(): string | null {
    return (this.senders.webpush as WebPushSender).publicKey;
  }

  // ── Device registration ────────────────────────────────────────────────────

  async registerDevice(
    userId: string,
    req: RegisterDeviceRequest,
  ): Promise<void> {
    if (req.transport === 'webpush' && req.subscription) {
      await this.deviceTokens.register(userId, {
        transport: 'webpush',
        platform: req.platform,
        token: req.subscription.endpoint,
        p256dh: req.subscription.p256dh,
        auth: req.subscription.auth,
        deviceId: req.deviceId,
      });
      return;
    }
    if (req.token) {
      await this.deviceTokens.register(userId, {
        transport: req.transport,
        platform: req.platform,
        token: req.token,
        deviceId: req.deviceId,
      });
    }
  }

  async unregisterDevice(req: UnregisterDeviceRequest): Promise<void> {
    const token = req.token ?? req.endpoint;
    if (token) await this.deviceTokens.deleteByToken(token);
  }

  // ── Preferences + inbox ──────────────────────────────────────────────────────

  async getPrefs(userId: string): Promise<NotificationPrefs> {
    const raw = await this.notifications.getPrefs(userId);
    return NotificationPrefs.parse(raw ?? {}); // unset → all-on defaults
  }

  async setPrefs(
    userId: string,
    prefs: NotificationPrefs,
  ): Promise<NotificationPrefs> {
    await this.notifications.setPrefs(userId, prefs);
    return prefs;
  }

  inbox(userId: string, limit = 50): Promise<InAppNotification[]> {
    return this.notifications.listForUser(userId, limit) as Promise<
      InAppNotification[]
    >;
  }

  markRead(userId: string, id: string): Promise<void> {
    return this.notifications.markRead(userId, id);
  }

  // ── Sending ──────────────────────────────────────────────────────────────────

  notifyUser(
    userId: string,
    payload: PushPayload,
    category: NotificationCategory,
  ): Promise<void> {
    return this.notifyUsers([userId], payload, category);
  }

  /**
   * Broadcast a notification to many users across all their devices. Per-user
   * preference is honored; a best-effort inbox record is written; permanently
   * failed tokens are pruned. Never throws into the caller's request path.
   */
  async notifyUsers(
    userIds: string[],
    payload: PushPayload,
    category: NotificationCategory,
  ): Promise<void> {
    const recipients = [...new Set(userIds)];
    if (!recipients.length) return;

    const allowed: string[] = [];
    const now = new Date().toISOString();
    for (const userId of recipients) {
      const prefs = await this.getPrefs(userId).catch(() => null);
      if (prefs && prefs[category] === false) continue;
      allowed.push(userId);
      void this.notifications
        .append({
          user: userId,
          type: payload.data.kind,
          title: payload.title,
          body: payload.body,
          data: flattenData(payload.data),
          createdAt: now,
        })
        .catch(() => undefined);
    }
    if (!allowed.length) return;

    const tokens = await this.deviceTokens.listForUsers(allowed);
    if (!tokens.length) return;

    await Promise.allSettled(
      tokens.map(async (row: DeviceTokenRow) => {
        const sender = this.senders[row.transport];
        if (!sender?.enabled) return;
        const { prune } = await sender.send(row, payload);
        if (prune)
          await this.deviceTokens
            .deleteByToken(row.token)
            .catch(() => undefined);
      }),
    );
  }
}
