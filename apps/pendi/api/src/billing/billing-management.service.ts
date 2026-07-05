import { Inject, Injectable } from '@nestjs/common';
import { SubscriptionRepository, UserRepository } from '@pendi/data';
import { MAIL_SENDER, type MailSender } from '../mail/mail.interface';
import { NotificationsService } from '../notifications/notifications.service';
import { BILLING_PROVIDERS } from './billing.constants';
import type { BillingProviderMap } from './billing-provider';

export type ManagementAction = 'cancel' | 'update_card' | 'price_consent';

/**
 * The cross-platform management escape hatch (#97 §C). A user whose only device
 * is an iPhone but who subscribed on the WEB (Dodo) cannot cancel / fix a card /
 * consent to a price change in-app — iOS anti-steering forbids the outbound
 * link, and StoreKit can't manage a Dodo sub. So the SERVER emails/pushes the
 * Dodo customer-portal link (outside Apple's in-app anti-steering scope). Only
 * meaningful for a Dodo sub; store subs are managed in their store.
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
    // Only a Dodo (web) sub has a portal we can link. Store subs manage in-store.
    if (!rec?.dodo || !dodo?.openPortal) return { sent: false };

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
          `<p>Hi ${user.name || 'there'},</p>` +
          `<p>Use this secure link to ${verb}:</p>` +
          `<p><a href="${url}">Open your Pendi billing portal</a></p>`,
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
}
