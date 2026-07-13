import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { SubscriptionRepository, UserRepository } from '@pendi/data';
import type { BillingPrice, SubscriptionRecord } from '@pendi/types';
import { CacheService } from '../cache/cache.service';
import { MAIL_SENDER, type MailSender } from '../mail/mail.interface';
import { NotificationsService } from '../notifications/notifications.service';
import { EntitlementService } from '@pendi/billing';
import { BillingManagementService } from './billing-management.service';

type Bucket = 'd3' | 'd2' | 'd1' | 'd0';
const DAY_MS = 86_400_000;
const DAY_SEC = 86_400;

/**
 * Pre-charge trial reminders. Legally-required, so email-first (never
 * suppressible — the `billing` category isn't a `NotificationPrefs` key), with
 * a secondary push/inbox. Scans ONLY Dodo card-on-file trials (stores own their
 * own trial cadence). Buckets are absolute-UTC (a user's timezone may be
 * absent), and a Valkey `setNx` lock guards against a double-send when multiple
 * API replicas tick the cron at once — the durable dedupe is `remindersSent`.
 */
@Injectable()
export class SubscriptionRemindersService {
  private readonly log = new Logger(SubscriptionRemindersService.name);

  constructor(
    private readonly subs: SubscriptionRepository,
    private readonly users: UserRepository,
    private readonly cache: CacheService,
    private readonly notifications: NotificationsService,
    private readonly ent: EntitlementService,
    private readonly config: ConfigService,
    private readonly management: BillingManagementService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
  ) {}

  /**
   * Payment-failed dunning nudge. Once per grace window, tell a card-declined
   * Dodo subscriber to update their card before access pauses. Deduped by a
   * Valkey key scoped to `graceUntil` (a NEW dunning window mints a new key, so
   * a genuinely new failure re-nudges while a re-tick does not); the TTL covers
   * the max grace window so it can't fire twice for the same window.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async dunningNudge(): Promise<void> {
    const nowIso = new Date().toISOString();
    const grace = await this.subs.findActiveDunning(nowIso).catch(() => []);
    for (const rec of grace) {
      const until = rec.sources?.dodo?.graceUntil;
      if (!rec.id || !until) continue;
      // Durable per-window dedupe — written ONLY after a successful send (below),
      // so a mail/portal hiccup on the first tick can't silence a card-declined
      // subscriber for the whole grace window. (The earlier bug claimed this
      // 15-day key BEFORE the send, and `{sent:false}` / failures consumed it.)
      const sentKey = `billing:dunning:sent:${rec.id}:${until}`;
      if (await this.cache.get(sentKey)) continue;
      // Short cross-replica tick lock so two replicas don't both send this hour.
      const won = await this.cache.setNx(
        `billing:dunning:tick:${rec.id}:${until}`,
        '1',
        3600,
      );
      if (!won) continue;
      try {
        const { sent } = await this.management.sendDunningNudge(rec.id, until);
        // Mark durably done only when the nudge actually went out; otherwise leave
        // no marker so the next hourly tick retries this window.
        if (sent) await this.cache.set(sentKey, '1', 15 * DAY_SEC);
      } catch (e) {
        this.log.warn(`Dunning nudge for ${rec.id} failed: ${String(e)}`);
      }
    }
  }

  @Cron(CronExpression.EVERY_HOUR)
  async run(): Promise<void> {
    const trials = await this.subs.findDodoTrials().catch(() => []);
    if (!trials.length) return;
    const { price } = await this.ent.publicBillingConfig();
    for (const rec of trials) {
      const endsAt = rec.sources?.dodo?.trialEndsAt;
      if (!rec.id || !endsAt) continue;
      const daysLeft = Math.floor((Date.parse(endsAt) - Date.now()) / DAY_MS);
      if (daysLeft < 0 || daysLeft > 3) continue;
      const bucket = `d${daysLeft}` as Bucket;
      if ((rec.remindersSent ?? []).includes(bucket)) continue;
      // Cross-replica lock for THIS tick; `remindersSent` is the durable dedupe.
      const won = await this.cache.setNx(
        `billing:reminder:${rec.id}:${bucket}`,
        '1',
        3600,
      );
      if (!won) continue;
      try {
        await this.send(rec, endsAt, daysLeft, price);
        await this.subs.markReminderSent(rec.id, bucket);
      } catch (e) {
        this.log.warn(
          `Trial reminder ${bucket} for ${rec.id} failed: ${String(e)}`,
        );
      }
    }
  }

  private async send(
    rec: SubscriptionRecord,
    endsAtIso: string,
    daysLeft: number,
    price: BillingPrice,
  ): Promise<void> {
    const userId = rec.id!;
    const user = await this.users.publicById(userId);
    if (!user?.email) return;

    const amount = priceLabel(price);
    const when = new Date(endsAtIso).toISOString().slice(0, 10);
    const plural = daysLeft === 1 ? '' : 's';
    const lede =
      daysLeft === 0
        ? `Your Pendi free trial ends today. You'll be charged ${amount} to keep Pendi AI unless you cancel.`
        : `Your Pendi free trial ends in ${daysLeft} day${plural} (on ${when}). You'll be charged ${amount} unless you cancel.`;
    const subject =
      daysLeft === 0
        ? 'Your Pendi trial ends today'
        : `Your Pendi trial ends in ${daysLeft} day${plural}`;

    // PRIMARY: email (a pre-charge notice is legally required).
    await this.mail.send({
      to: user.email,
      subject,
      html:
        `<p>Hi ${escapeHtml(user.name || 'there')},</p>` +
        `<p>${escapeHtml(lede)}</p>` +
        `<p>You can manage or cancel your subscription anytime in Pendi settings.</p>`,
      text: `${lede}\n\nManage or cancel anytime in Pendi settings.`,
    });

    // SECONDARY: push + inbox. Category 'billing' is never suppressible.
    await this.notifications
      .notifyUser(
        userId,
        { title: subject, body: lede, data: { kind: 'billing' } },
        'billing',
      )
      .catch(() => undefined);
  }
}

function priceLabel(price: BillingPrice): string {
  const major = price.amount / 100;
  const amount = Number.isInteger(major) ? String(major) : major.toFixed(2);
  const sym = price.currency === 'USD' ? '$' : `${price.currency} `;
  return `${sym}${amount}/${price.interval === 'year' ? 'yr' : 'mo'}`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
