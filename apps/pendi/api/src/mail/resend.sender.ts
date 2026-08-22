import { Logger } from '@nestjs/common';
import type { MailMessage, MailSender } from './mail.interface';

export interface ResendConfig {
  apiKey?: string;
  from: string;
}

/**
 * **STUB.** It targets Resend's HTTP API
 * (https://resend.com/docs/api-reference/emails) but is UNVERIFIED against a
 * live account — wire a real key and verify before relying on it in production.
 * With no `RESEND_API_KEY` it logs the email rather than sending it.
 */
export class ResendMailSender implements MailSender {
  readonly kind = 'resend';
  private readonly logger = new Logger(ResendMailSender.name);

  constructor(private readonly config: ResendConfig) {}

  async send(message: MailMessage): Promise<void> {
    if (!this.config.apiKey) {
      this.logger.warn(
        `[stub] RESEND_API_KEY not set — would send "${message.subject}" to ${message.to}.`,
      );
      return;
    }
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.config.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        from: this.config.from,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
      }),
    });
    if (!res.ok) {
      throw new Error(`Resend API ${res.status}: ${await res.text()}`);
    }
    this.logger.log(`Sent "${message.subject}" to ${message.to} via Resend.`);
  }
}
