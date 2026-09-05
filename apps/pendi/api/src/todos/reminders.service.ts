import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ReminderRepository } from './todos.repository';
import { UserRepository } from '../auth/user.repository';
import { CacheService } from '../cache/cache.service';
import { MAIL_SENDER, type MailSender } from '../mail/mail.interface';
import { escapeHtml, headerLine } from '../mail/escape';
import { NotificationsService } from '../notifications/notifications.service';

/**
 * Delivers due reminders to the bell, the devices and optionally email.
 *
 * Dedupe is the durable `pending` → `sent` transition. The in-process `running`
 * flag only stops one replica lapping ITSELF, so the `setNx` below is what
 * guards the window between two replicas reading the same due row.
 */
@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);
  private running = false;

  constructor(
    private readonly reminders: ReminderRepository,
    private readonly users: UserRepository,
    private readonly cache: CacheService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() @Inject(MAIL_SENDER) private readonly mail?: MailSender,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async deliverDue(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const due = await this.reminders.dueAcrossUsers(new Date().toISOString());
      for (const { userId, reminder } of due) {
        // Losing the race means another replica has this one. Failing to reach
        // the cache at all means proceeding: the `sent` write is still the
        // durable dedupe, so at worst a reminder is delivered twice.
        const won = await this.cache
          .setNx(`reminder:deliver:${userId}:${reminder.id}`, '1', 300)
          .catch(() => true);
        if (!won) continue;
        await this.reminders.setStatus(userId, reminder.id, 'sent');
        await this.push(userId, reminder);
        if (reminder.email && this.mail) {
          const to = await this.users.emailById(userId);
          if (to) {
            await this.mail
              .send({
                to,
                subject: headerLine(`Pendi reminder: ${reminder.message}`),
                html: `<p>${escapeHtml(reminder.message)}</p><p style="color:#888">— Pendi</p>`,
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

  /**
   * The body is the user's own sentence, at the instant they picked. Nothing to
   * dress up and nothing to editorialize: no urgency, no count of what they
   * have not done.
   */
  private async push(
    userId: string,
    reminder: { id: string; message: string },
  ): Promise<void> {
    if (!this.notifications) return;
    try {
      await this.notifications.notifyUser(
        userId,
        {
          title: 'A reminder you set',
          body: reminder.message,
          data: {
            kind: 'reminder',
            entityId: reminder.id,
            collapseKey: `reminder-${reminder.id}`,
          },
        },
        'reminders',
      );
    } catch {
      /* best-effort: the bell and the email are independent of this */
    }
  }
}
