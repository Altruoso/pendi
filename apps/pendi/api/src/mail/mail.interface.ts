export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

export interface MailSender {
  readonly kind: string;
  send(message: MailMessage): Promise<void>;
}

export const MAIL_SENDER = Symbol('MAIL_SENDER');
