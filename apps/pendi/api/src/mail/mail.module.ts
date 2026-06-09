import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MAIL_SENDER, type MailSender } from './mail.interface';
import { SmtpMailSender } from './smtp.sender';
import { ResendMailSender } from './resend.sender';

/**
 * Selects the mail transport from `MAIL_TRANSPORT` (`smtp` | `resend`).
 * Default is SMTP → Mailpit for dev. Resend is the (stub) real-API adapter.
 */
@Global()
@Module({
  providers: [
    {
      provide: MAIL_SENDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService): MailSender => {
        const transport = config.get<string>('MAIL_TRANSPORT') ?? 'smtp';
        const from =
          config.get<string>('MAIL_FROM') ?? 'Pendi <hello@pendi.app>';
        const sender =
          transport === 'resend'
            ? new ResendMailSender({
                apiKey: config.get<string>('RESEND_API_KEY'),
                from,
              })
            : new SmtpMailSender({
                host: config.get<string>('SMTP_HOST') ?? 'localhost',
                port: Number(config.get<string>('SMTP_PORT') ?? 1025),
                user: config.get<string>('SMTP_USER'),
                pass: config.get<string>('SMTP_PASS'),
                from,
              });
        new Logger('MailModule').log(`Mail transport: ${sender.kind}.`);
        return sender;
      },
    },
  ],
  exports: [MAIL_SENDER],
})
export class MailModule {}
