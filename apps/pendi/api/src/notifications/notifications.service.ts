import { Injectable } from '@nestjs/common';
import {
  DeviceTokenRepository,
  NotificationRepository,
  type DeviceTokenRow,
} from '@pendi/data';
import {
  NotificationPrefs,
  NotificationQuietHours,
  isQuietHoursExempt,
  isWithinQuietHours,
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

  async setPrefs(
    userId: string,
    prefs: NotificationPrefs,
  ): Promise<NotificationPrefs> {
    await this.notifications.setPrefs(userId, prefs);
    return prefs;
  }

  async getQuietHours(userId: string): Promise<NotificationQuietHours> {
    const raw = await this.notifications.getQuietHours(userId);
    return NotificationQuietHours.parse(raw ?? {});
  }

  async setQuietHours(
    userId: string,
    quietHours: NotificationQuietHours,
  ): Promise<NotificationQuietHours> {
    await this.notifications.setQuietHours(userId, quietHours);
    return quietHours;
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
   * preference and quiet hours are honored; a best-effort inbox record is
   * written; permanently failed tokens are pruned. Never throws into the
   * caller's request path — which is exactly why it reports a
   * {@link DeliveryOutcome}: a caller that records "told them" (the release
   * queue) must be able to tell a real delivery from "no devices" or "every
   * transport failed", neither of which would ever surface as an exception.
   *
   * Quiet hours holds the BUZZ, not the record: a held user still gets the
   * inbox row (so it's waiting for them in the morning) but no push, and counts
   * as `suppressed`. Senders that retry on `delivered === 0` will therefore
   * re-attempt after the window closes — correct for delivery, but they must
   * dedupe their own inbox writes if they retry within the same night.
   */
  async notifyUsers(
    userIds: string[],
    payload: PushPayload,
    category: NotificationCategory,
  ): Promise<DeliveryOutcome> {
    const recipients = [...new Set(userIds)];
    if (!recipients.length) return { delivered: 0, suppressed: 0, failed: 0 };

    // Only pay for the zone lookup when the category is actually quietable.
    const quietable = !isQuietHoursExempt(category);
    const zones = quietable
      ? await this.deviceTokens
          .timezonesForUsers(recipients)
          .catch(() => new Map<string, string>())
      : new Map<string, string>();

    const allowed: string[] = [];
    let suppressed = 0;
    const now = new Date().toISOString();
    for (const userId of recipients) {
      const prefs = await this.getPrefs(userId).catch(() => null);
      if (prefs && prefs[category] === false) {
        suppressed += 1;
        continue;
      }
      const held = quietable && (await this.isQuietNow(userId, zones));
      if (!held) allowed.push(userId);
      else suppressed += 1;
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

  /**
   * Whether this user is inside their quiet window right now.
   *
   * Fails OPEN at every step — unreadable prefs, an unknown zone, a bad zone id
   * all mean "send". Swallowing someone's notifications because we couldn't
   * work out what time it was for them is a much worse failure than a push that
   * arrives during their evening.
   */
  private async isQuietNow(
    userId: string,
    zones: Map<string, string>,
  ): Promise<boolean> {
    // Zone first: it's already in memory from the batched lookup, and no zone
    // means the answer is "send" regardless of what the window says — so this
    // spares a per-recipient read for every user without a registered device.
    const zone = zones.get(userId);
    if (!zone) return false;
    const minutes = localMinutes(zone, Date.now());
    if (minutes === null) return false;
    const quiet = await this.getQuietHours(userId).catch(() => null);
    if (!quiet?.enabled) return false;
    return isWithinQuietHours(quiet, minutes);
  }
}

/** Minutes since local midnight in an IANA zone, or null when the zone id is
 *  unusable (so the caller can fail open rather than guess). */
function localMinutes(timeZone: string, now: number): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(now));
    const at = (type: string) => parts.find((p) => p.type === type)?.value;
    const h = Number(at('hour'));
    const m = Number(at('minute'));
    if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
    // `en-GB` renders midnight as 24 in some runtimes; normalize to 0.
    return (h % 24) * 60 + m;
  } catch {
    return null;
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
