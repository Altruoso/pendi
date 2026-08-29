import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  DeviceTokenRepository,
  NotificationRepository,
  type DeviceTokenRow,
} from '@pendi/data';
import {
  NotificationPrefs,
  NotificationQuietHours,
  type NotificationQuietHoursState,
  isQuietHoursExempt,
  isWithinQuietHours,
  resolveNotificationPrefs,
  type InAppNotification,
  type NotificationCategory,
  type RegisterDeviceRequest,
  type UnregisterDeviceRequest,
} from '@pendi/types';
import { CHAT_NUDGE_SINK, type ChatNudgeSink } from './chat-nudge.port';
import { ApnsSender } from './senders/apns.sender';
import { FcmSender } from './senders/fcm.sender';
import { WebPushSender } from './senders/web-push.sender';
import {
  flattenData,
  type PushPayload,
  type PushSender,
} from './senders/sender';

/**
 * Multi-device push. Callers pass an already-filtered recipient set (the acting
 * user excluded, blocks removed) — this layer does not know the social graph.
 */
@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly senders: Record<PushSender['transport'], PushSender>;

  constructor(
    private readonly deviceTokens: DeviceTokenRepository,
    private readonly notifications: NotificationRepository,
    fcm: FcmSender,
    apns: ApnsSender,
    web: WebPushSender,
    // Required rather than `@Optional()`: `NotificationsModule` always binds
    // this token, so an unresolvable graph is a wiring bug worth failing at boot
    // rather than a channel that silently says nothing.
    @Inject(CHAT_NUDGE_SINK) private readonly chat: ChatNudgeSink,
  ) {
    this.senders = { fcm, apns, webpush: web };
  }

  private readonly log = new Logger(NotificationsService.name);

  /** An unconfigured transport drops every send for its platform in silence,
   *  which is indistinguishable from "nobody has a device" from the outside. */
  onModuleInit(): void {
    const state = Object.entries(this.senders)
      .map(([name, sender]) => `${name}=${sender.enabled ? 'on' : 'OFF'}`)
      .join(' ');
    this.log.log(`Push transports: ${state}`);
  }

  get vapidPublicKey(): string | null {
    return (this.senders.webpush as WebPushSender).publicKey;
  }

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

  async getPrefs(userId: string): Promise<NotificationPrefs> {
    const raw = await this.notifications.getPrefs(userId);
    // Not a bare parse: a blob written before `circleMessages` was split out of
    // `messages` must keep them silent, not resurrect them at the default.
    return resolveNotificationPrefs(raw);
  }

  /** Same resolution as {@link getPrefs}, and total: a user with no stored blob
   *  comes back at the schema defaults rather than missing. */
  async getPrefsForUsers(
    userIds: string[],
  ): Promise<Map<string, NotificationPrefs>> {
    const raw = await this.notifications.getPrefsForUsers(userIds);
    const out = new Map<string, NotificationPrefs>();
    for (const userId of userIds) {
      out.set(userId, resolveNotificationPrefs(raw.get(userId) ?? null));
    }
    return out;
  }

  /**
   * MERGE, never blind replace: the stored blob is content-replaced downstream,
   * so a client PUTing a partial payload would reset every key it omitted, and a
   * category resurrected to `true` is then an explicit answer that
   * `resolveNotificationPrefs` can no longer undo.
   *
   * Which keys the caller "actually sent" is decided at the door, by
   * `UpdateNotificationPrefsRequest` — a `NotificationPrefs.partial()` there
   * would hand this every key at its default however partial the body was. The
   * boolean filter below is a second belt, not the rule.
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

  async getQuietHours(userId: string): Promise<NotificationQuietHours> {
    const raw = await this.notifications.getQuietHours(userId);
    return NotificationQuietHours.parse(raw ?? {});
  }

  async setQuietHours(
    userId: string,
    quietHours: NotificationQuietHours,
  ): Promise<NotificationQuietHoursState> {
    await this.notifications.setQuietHours(userId, quietHours);
    return { ...quietHours, zone: await this.zoneFor(userId) };
  }

  async getQuietHoursState(
    userId: string,
  ): Promise<NotificationQuietHoursState> {
    const [quietHours, zone] = await Promise.all([
      this.getQuietHours(userId),
      this.zoneFor(userId),
    ]);
    return { ...quietHours, zone };
  }

  private async zoneFor(userId: string): Promise<string | null> {
    const zones = await this.deviceTokens
      .timezonesForUsers([userId])
      .catch(() => new Map<string, string>());
    return zones.get(userId) ?? null;
  }

  inbox(userId: string, limit = 50): Promise<InAppNotification[]> {
    return this.notifications.listForUser(userId, limit) as Promise<
      InAppNotification[]
    >;
  }

  markRead(userId: string, id: string): Promise<void> {
    return this.notifications.markRead(userId, id);
  }

  notifyUser(
    userId: string,
    payload: PushPayload,
    category: NotificationCategory,
  ): Promise<DeliveryOutcome> {
    return this.notifyUsers([userId], payload, category);
  }

  /**
   * Broadcast to many users across all their devices. Never throws into the
   * caller's request path, which is why it reports a {@link DeliveryOutcome}
   * instead: a caller that records "told them" must be able to tell a real
   * delivery from "no devices" or "every transport failed".
   *
   * Quiet hours holds the BUZZ, not the record: a held user still gets the inbox
   * row but no push, and counts as `suppressed`. Senders that retry on
   * `delivered === 0` therefore re-attempt after the window closes, and must
   * dedupe their own inbox writes to retry within the same night.
   */
  async notifyUsers(
    userIds: string[],
    payload: PushPayload,
    category: NotificationCategory,
  ): Promise<DeliveryOutcome> {
    const recipients = [...new Set(userIds)];
    if (!recipients.length) return { delivered: 0, suppressed: 0, failed: 0 };

    const quietable = !isQuietHoursExempt(category);
    const zones = quietable
      ? await this.deviceTokens
          .timezonesForUsers(recipients)
          .catch(() => new Map<string, string>())
      : new Map<string, string>();

    const allowed: string[] = [];
    let suppressed = 0;
    let zoneless = 0;
    const now = new Date().toISOString();
    const collapseKey = payload.data.collapseKey;
    for (const userId of recipients) {
      const prefs = await this.getPrefs(userId).catch(() => null);
      if (prefs && prefs[category] === false) {
        suppressed += 1;
        continue;
      }
      if (quietable && !zones.has(userId)) zoneless += 1;
      const held = quietable && (await this.isQuietNow(userId, zones));
      if (!held) allowed.push(userId);
      else suppressed += 1;
      const row = {
        user: userId,
        type: payload.data.kind,
        title: payload.title,
        body: payload.body,
        data: flattenData(payload.data),
        createdAt: now,
      };
      // A held send reports zero delivered, so retrying senders come back for
      // the same logical event; `collapseKey` doubles as the inbox dedupe key so
      // a held notice does not stack one identical row per attempt.
      void (
        collapseKey
          ? this.notifications.appendOnce(row, collapseKey)
          : this.notifications.append(row)
      ).catch(() => undefined);
    }
    // Fail-open is invisible unless it is counted. This path is the LAST word
    // for senders that never retry, so failing closed would drop a DM rather
    // than delay it.
    if (zoneless) {
      this.log.warn(
        `Quiet hours: ${zoneless} of ${recipients.length} recipient(s) had no resolvable timezone; sent regardless.`,
      );
    }
    if (!allowed.length) return { delivered: 0, suppressed, failed: 0 };

    // BEFORE the device guard below, which returns the moment nobody in the
    // batch has a registered device — exactly the population reachable only
    // through a linked chat account. A fan-out placed after it passes every test
    // and silently skips those people in production.
    const nudged = await this.chat
      .nudgeUsers(allowed, payload, category)
      .catch(() => 0);

    const tokens = await this.deviceTokens.listForUsers(allowed);
    // `nudged` is optional, so omitting it here would be invisible rather than a
    // type error — for precisely the device-less people it exists to count.
    if (!tokens.length) return { delivered: 0, suppressed, failed: 0, nudged };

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
    return { delivered, suppressed, failed, nudged };
  }

  /**
   * Fails OPEN at every step — unreadable prefs, an unknown zone, a bad zone id
   * all mean "send". The release sweep makes the opposite call for the same
   * question because it HOLDS a zoneless user and comes back later; here there
   * is no later, and a held DM is dropped rather than deferred.
   */
  private async isQuietNow(
    userId: string,
    zones: Map<string, string>,
  ): Promise<boolean> {
    // Zone first: no zone means "send" whatever the window says, which spares a
    // per-recipient read for every user without a registered device.
    const zone = zones.get(userId);
    if (!zone) return false;
    const minutes = localMinutes(zone, Date.now());
    if (minutes === null) return false;
    const quiet = await this.getQuietHours(userId).catch(() => null);
    if (!quiet?.enabled) return false;
    return isWithinQuietHours(quiet, minutes);
  }
}

/** Minutes since local midnight in an IANA zone; null when the zone id is
 *  unusable, so the caller can fail open rather than guess. */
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

/** `delivered` counts devices a transport ACCEPTED the push for, which is the
 *  only signal meaning "they were told". */
export interface DeliveryOutcome {
  delivered: number;
  suppressed: number;
  failed: number;
  /**
   * Chat identities this notice was handed to the durable bus for
   * (`chat-nudge.port.ts`). Absent and `0` are the same fact — "nobody has
   * linked an account" and "this deployment does not deliver to chat" are
   * indistinguishable from here.
   *
   * **Never added to `delivered`, and that is a hard contract.** A nudge is an
   * unobservable publish onto an exchange (RabbitMQ discards a message with no
   * bound queue without saying so), while the plan-block and release queues read
   * `delivered > 0` as "recorded, stop retrying". `failed` stays untouched for
   * the mirror reason: a user with no linked chat account has not failed at
   * anything.
   */
  nudged?: number;
}
