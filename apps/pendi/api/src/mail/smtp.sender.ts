import { Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import type { MailMessage, MailSender } from './mail.interface';

export interface SmtpConfig {
  host: string;
  port: number;
  from: string;
  user?: string;
  pass?: string;
}

/**
 * SMTP transport via nodemailer. In dev this points at Mailpit
 * (host `localhost`, port `1025`), whose web inbox is http://localhost:8025.
 */
export class SmtpMailSender implements MailSender {
  readonly kind = 'smtp';
  private readonly logger = new Logger(SmtpMailSender.name);
  private readonly transporter: Transporter;

  constructor(private readonly config: SmtpConfig) {
    this.transporter = createTransport({
      host: config.host,
      port: config.port,
      secure: false,
      auth: config.user ? { user: config.user, pass: config.pass } : undefined,
    });
  }

  async send(message: MailMessage): Promise<void> {
    await this.transporter.sendMail({
      from: this.config.from,
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
    });
    this.logger.log(`Sent "${message.subject}" to ${message.to} via SMTP.`);
  }
}
