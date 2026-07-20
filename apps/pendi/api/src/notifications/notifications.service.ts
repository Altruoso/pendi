import { Injectable } from '@nestjs/common';
import {
  DeviceTokenRepository,
  NotificationRepository,
  type DeviceTokenRow,
} from '@pendi/data';
import {
  NotificationPrefs,
  resolveNotificationPrefs,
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
        timezone: req.timezone,
      });
      return;
    }
    if (req.token) {
      await this.deviceTokens.register(userId, {
        transport: req.transport,
        platform: req.platform,
        token: req.token,
        deviceId: req.deviceId,
        timezone: req.timezone,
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
    // Not a bare parse: `circleMessages` was split out of `messages` after
    // launch, so a pre-split blob's explicit `messages: false` has to keep
    // circle messages silent instead of resurrecting them at the default.
    return resolveNotificationPrefs(raw);
  }

  /**
   * MERGE, never blind replace. The stored blob is content-replaced downstream,
   * so a client that PUTs a partial payload would silently reset every key it
   * omitted — and because zod fills the gaps with defaults, an omitted
   * `circleMessages` would come back as `true`. That is exactly how a user who
   * muted messages before the split gets permanently un-muted, with
   * `resolveNotificationPrefs` powerless to help afterwards (the resurrected
   * `true` is now an explicit answer, not an absence).
   *
   * Reading the stored blob first and layering only the keys the caller
   * actually sent means no client, present or future, can clobber a category
   * it never mentioned.
   */
  async setPrefs(
    userId: string,
    prefs: Partial<NotificationPrefs>,
  ): Promise<NotificationPrefs> {
    const current = await this.getPrefs(userId).catch(() =>
      NotificationPrefs.parse({}),
    );
    const sent = Object.fromEntries(
      Object.entries(prefs).filter(([, v]) => typeof v === 'boolean'),
    );
    const merged = NotificationPrefs.parse({ ...current, ...sent });
    await this.notifications.setPrefs(userId, merged);
    return merged;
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
  ): Promise<DeliveryOutcome> {
    return this.notifyUsers([userId], payload, category);
  }

  /**
   * Broadcast a notification to many users across all their devices. Per-user
   * preference is honored; a best-effort inbox record is written; permanently
   * failed tokens are pruned. Never throws into the caller's request path —
   * which is exactly why it reports a {@link DeliveryOutcome}: a caller that
   * records "told them" (the release queue) must be able to tell a real
   * delivery from "no devices" or "every transport failed", neither of which
   * would ever surface as an exception.
   */
  async notifyUsers(
    userIds: string[],
    payload: PushPayload,
    category: NotificationCategory,
  ): Promise<DeliveryOutcome> {
    const recipients = [...new Set(userIds)];
    if (!recipients.length) return { delivered: 0, suppressed: 0, failed: 0 };

    const allowed: string[] = [];
    let suppressed = 0;
    const now = new Date().toISOString();
    for (const userId of recipients) {
      const prefs = await this.getPrefs(userId).catch(() => null);
      if (prefs && prefs[category] === false) {
        suppressed += 1;
        continue;
      }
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
    if (!allowed.length) return { delivered: 0, suppressed, failed: 0 };

    const tokens = await this.deviceTokens.listForUsers(allowed);
    if (!tokens.length) return { delivered: 0, suppressed, failed: 0 };

    let delivered = 0;
    let failed = 0;
    await Promise.allSettled(
      tokens.map(async (row: DeviceTokenRow) => {
        const sender = this.senders[row.transport];
        if (!sender?.enabled) return;
        try {
          const { prune } = await sender.send(row, payload);
          if (prune) {
            failed += 1;
            await this.deviceTokens
              .deleteByToken(row.token)
              .catch(() => undefined);
            return;
          }
          delivered += 1;
        } catch {
          failed += 1;
        }
      }),
    );
    return { delivered, suppressed, failed };
  }
}

/** What actually happened to a broadcast. `delivered` counts devices a
 *  transport accepted the push for — the only signal that means "they were
 *  told". Zero delivered with a non-empty audience means nobody heard it. */
export interface DeliveryOutcome {
  delivered: number;
  suppressed: number;
  failed: number;
}
