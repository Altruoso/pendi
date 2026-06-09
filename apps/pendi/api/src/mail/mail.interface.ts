/** A single outbound email. */
export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

/** Pluggable mail transport. Implemented by SMTP (dev/Mailpit) and Resend (prod). */
export interface MailSender {
  readonly kind: string;
  send(message: MailMessage): Promise<void>;
}

/** DI token for the active mail sender. */
export const MAIL_SENDER = Symbol('MAIL_SENDER');
