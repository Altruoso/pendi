import { Inject, Injectable, Logger } from '@nestjs/common';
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
    // Required rather than `@Optional()`: `NotificationsModule` always binds
    // this token (to the no-op where there is no broker), so a graph that
    // cannot resolve it is a wiring bug worth failing on at boot rather than a
    // channel that silently says nothing.
    @Inject(CHAT_NUDGE_SINK) private readonly chat: ChatNudgeSink,
  ) {
    this.senders = { fcm, apns, webpush: web };
  }

  private readonly log = new Logger(NotificationsService.name);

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
   * Resolved prefs for many users in one query. Same resolution as
   * {@link getPrefs} (including the messages/circleMessages split), and users
   * with no stored blob come back at the schema defaults rather than missing,
   * so a caller can treat the map as total.
   */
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
   * MERGE, never blind replace. The stored blob is content-replaced downstream,
   * so a client that PUTs a partial payload would silently reset every key it
   * omitted. That is how a user who muted messages before the `circleMessages`
   * split gets permanently un-muted, with `resolveNotificationPrefs` powerless
   * to help afterwards — the resurrected `true` is now an explicit answer, not
   * an absence.
   *
   * Reading the stored blob first and layering only the keys the caller
   * actually sent means no client, present or future, can clobber a category
   * it never mentioned. **Which keys the caller "actually sent" is decided at
   * the door, by `UpdateNotificationPrefsRequest`** — the merge here can only
   * be as honest as the shape that feeds it, and a `NotificationPrefs.partial()`
   * hands this method all twelve keys at their defaults however partial the
   * body was. The boolean filter below is a second belt, not the rule.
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

  /** Quiet hours plus the zone they are judged in, so the settings screen can
   *  name the clock it is actually using. */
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
      // the same logical event. `collapseKey` is the sender saying "this is the
      // same notification", so it doubles as the inbox dedupe key and stops a
      // held notice stacking one identical row per attempt.
      void (
        collapseKey
          ? this.notifications.appendOnce(row, collapseKey)
          : this.notifications.append(row)
      ).catch(() => undefined);
    }
    // Fail-open is invisible unless it is counted. Unlike the release sweep,
    // which holds a zoneless user and retries later, this path is the LAST word
    // for senders that never retry: failing closed here would permanently drop
    // a DM rather than delay it. So we send, and log the population instead.
    if (zoneless) {
      this.log.warn(
        `Quiet hours: ${zoneless} of ${recipients.length} recipient(s) had no resolvable timezone; sent regardless.`,
      );
    }
    if (!allowed.length) return { delivered: 0, suppressed, failed: 0 };

    // The chat channel, BEFORE the device guard below — and the order is the
    // whole point. That guard returns the moment nobody in the batch has a
    // registered device, which is exactly the population reachable only through
    // a linked chat account; a fan-out placed after it passes every test and
    // silently skips those people in production. The sink applies the three
    // gates the notifier cannot (the `chatNudges` opt-in, the category
    // exclusion, and quiet hours against the link's own zone) and never throws;
    // the `.catch` is the port's contract restated rather than trusted.
    const nudged = await this.chat
      .nudgeUsers(allowed, payload, category)
      .catch(() => 0);

    const tokens = await this.deviceTokens.listForUsers(allowed);
    // Carries `nudged`: it is optional, so dropping it here would be invisible
    // rather than a type error, and it would go missing for precisely the
    // device-less people the chat channel exists to serve.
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
    // `nudged` rides beside the device counts and is never summed into
    // `delivered`: both queue senders read `delivered > 0` as "recorded, stop
    // retrying", and a nudge is an unobservable publish onto an exchange.
    return { delivered, suppressed, failed, nudged };
  }

  /**
   * Whether this user is inside their quiet window right now.
   *
   * Fails OPEN at every step — unreadable prefs, an unknown zone, a bad zone id
   * all mean "send".
   *
   * The release sweep makes the opposite call for the same question, and the
   * difference is retry: it HOLDS a zoneless user and comes back later, so
   * failing closed there costs a delay. Here there is no later. A held DM is
   * dropped, not deferred, because the sender never asks again. Callers count
   * the zoneless population per batch so this stays measurable rather than
   * silently benign.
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
  /**
   * Chat identities this notice was handed to the durable bus for (see
   * `chat-nudge.port.ts`). Absent or `0` both mean no chat identity was
   * reached, and no caller may distinguish them — "nobody has linked an
   * account" and "this deployment does not deliver to chat" are the same fact
   * from here.
   *
   * **It is never added to `delivered`, and that is a hard contract.**
   * `delivered` means a push transport ACCEPTED this for a device, and the
   * plan-block and release queues read `delivered > 0` as "recorded, stop
   * retrying". A nudge is a publish onto an exchange: this process cannot see
   * whether an adapter was running, whether a queue was bound, or whether the
   * platform accepted the DM — RabbitMQ discards a message with no bound queue
   * without saying so. Folding an unobservable enqueue into `delivered` would
   * let a queue mark somebody told on the strength of a message that may never
   * have existed, and would silently change the meaning of a field every
   * existing call site already reads.
   *
   * `failed` stays untouched for the mirror-image reason: a user with no linked
   * chat account has not failed at anything, and `failed` carries the "prune
   * this token" flavour that has no chat equivalent. `suppressed` is unchanged
   * because preferences and quiet hours are counted before either fan-out and
   * gate both channels identically — which is the whole point of this being a
   * channel rather than a second notification system.
   */
  nudged?: number;
}
