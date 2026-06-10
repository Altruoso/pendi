import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ReminderRepository } from './todos.repository';
import { UserRepository } from '../auth/user.repository';
import { MAIL_SENDER, type MailSender } from '../mail/mail.interface';

/**
 * Delivers due reminders every minute: marks them `sent` (which lights up the
 * in-app bell) and optionally emails them via the configured mail transport.
 * Delivery is at-least-once-ish and deliberately boring.
 */
@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);
  private running = false;

  constructor(
    private readonly reminders: ReminderRepository,
    private readonly users: UserRepository,
    @Optional() @Inject(MAIL_SENDER) private readonly mail?: MailSender,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async deliverDue(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const due = await this.reminders.dueAcrossUsers(new Date().toISOString());
      for (const { userId, reminder } of due) {
        await this.reminders.setStatus(userId, reminder.id, 'sent');
        if (reminder.email && this.mail) {
          const to = await this.users.emailById(userId);
          if (to) {
            await this.mail
              .send({
                to,
                subject: `Pendi reminder: ${reminder.message.slice(0, 80)}`,
                html: `<p>${reminder.message}</p><p style="color:#888">— Pendi</p>`,
                text: `${reminder.message}\n\n— Pendi`,
              })
              .catch((err: Error) =>
                this.logger.warn(`Reminder email failed: ${err.message}`),
              );
          }
        }
      }
      if (due.length) this.logger.log(`Delivered ${due.length} reminder(s).`);
    } catch (err) {
      this.logger.warn(`Reminder delivery failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
