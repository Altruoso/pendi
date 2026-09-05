import { Inject, Injectable } from '@nestjs/common';
import { SubscriptionRepository, UserRepository } from '@pendi/data';
import { MAIL_SENDER, type MailSender } from '../mail/mail.interface';
import { escapeHtml } from '../mail/escape';
import { NotificationsService } from '../notifications/notifications.service';
import { BILLING_PROVIDERS, type BillingProviderMap } from '@pendi/billing';

export type ManagementAction = 'cancel' | 'update_card' | 'price_consent';

/**
 * The cross-platform management escape hatch (#97 §C). Someone who subscribed on
 * the WEB but whose only device is an iPhone can manage nothing in-app: iOS
 * anti-steering forbids the outbound link and StoreKit cannot touch a web sub.
 * So the SERVER sends the portal link, which is outside that scope. Store subs
 * are managed in their store and never reach here.
 */
@Injectable()
export class BillingManagementService {
  constructor(
    private readonly subs: SubscriptionRepository,
    private readonly users: UserRepository,
    private readonly notifications: NotificationsService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    @Inject(BILLING_PROVIDERS) private readonly providers: BillingProviderMap,
  ) {}

  async sendManagementLink(
    userId: string,
    action: ManagementAction = 'update_card',
  ): Promise<{ sent: boolean }> {
    const rec = await this.subs.get(userId);
    const dodo = this.providers.dodo;
    if (!rec?.sources?.dodo || !dodo?.openPortal) return { sent: false };

    const { url } = await dodo.openPortal(userId);
    if (!url) return { sent: false };

    const user = await this.users.publicById(userId);
    if (user?.email) {
      const verb =
        action === 'cancel'
          ? 'cancel your subscription'
          : action === 'price_consent'
            ? 'review your subscription changes'
            : 'update your payment method';
      await this.mail.send({
        to: user.email,
        subject: 'Manage your Pendi subscription',
        html:
          `<p>Hi ${escapeHtml(user.name || 'there')},</p>` +
          `<p>Use this secure link to ${verb}:</p>` +
          `<p><a href="${escapeHtml(url)}">Open your Pendi billing portal</a></p>`,
        text: `Manage your Pendi subscription (${verb}): ${url}`,
      });
    }
    await this.notifications
      .notifyUser(
        userId,
        {
          title: 'Manage your subscription',
          body: 'We emailed you a secure link to manage your Pendi subscription.',
          data: { kind: 'billing' },
        },
        'billing',
      )
      .catch(() => undefined);
    return { sent: true };
  }

  /**
   * The dunning nudge, so a fixable payment failure does not silently churn
   * somebody while their grace window quietly runs out. Called by the reminders
   * cron, which is where it is deduped per grace window.
   */
  async sendDunningNudge(
    userId: string,
    graceUntilIso: string,
  ): Promise<{ sent: boolean }> {
    const rec = await this.subs.get(userId);
    const dodo = this.providers.dodo;
    if (
      !rec?.sources?.dodo ||
      rec.sources?.dodo.status !== 'grace' ||
      !dodo?.openPortal
    )
      return { sent: false };

    const { url } = await dodo.openPortal(userId);
    if (!url) return { sent: false };

    const by = new Date(graceUntilIso).toISOString().slice(0, 10);
    const lede = `Your last Pendi payment didn't go through. Update your card by ${by} to keep Pendi AI, otherwise access pauses until it's fixed.`;
    const user = await this.users.publicById(userId);
    if (user?.email) {
      await this.mail.send({
        to: user.email,
        subject: 'Action needed: update your Pendi payment',
        html:
          `<p>Hi ${escapeHtml(user.name || 'there')},</p>` +
          `<p>${lede}</p>` +
          `<p><a href="${escapeHtml(url)}">Update your payment method</a></p>`,
        text: `${lede}\n\nUpdate your payment method: ${url}`,
      });
    }
    await this.notifications
      .notifyUser(
        userId,
        {
          title: 'Update your Pendi payment',
          body: lede,
          data: { kind: 'billing' },
        },
        'billing',
      )
      .catch(() => undefined);
    return { sent: true };
  }
}
