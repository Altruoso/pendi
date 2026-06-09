import { betterAuth } from 'better-auth';
import { bearer } from 'better-auth/plugins';
import { surrealAdapter } from '@pendi/surreal-better-auth';
import type { Surreal } from 'surrealdb';
import type { MailSender } from '../mail/mail.interface';

export interface AuthDeps {
  db: Surreal;
  mail: MailSender;
  secret: string;
  baseURL: string;
  trustedOrigins: string[];
}

/** DI token for the Better Auth instance. */
export const BETTER_AUTH = Symbol('BETTER_AUTH');

function emailHtml(
  heading: string,
  intro: string,
  cta: { url: string; label: string },
): string {
  return `<div style="font-family: 'Inter', system-ui, sans-serif; max-width: 480px; margin: 0 auto; color: #2a2620;">
    <h1 style="font-size: 20px;">${heading}</h1>
    <p style="color: #6b645a; line-height: 1.6;">${intro}</p>
    <p style="margin: 24px 0;">
      <a href="${cta.url}" style="background: #d98a3d; color: #fff; padding: 10px 18px; border-radius: 10px; text-decoration: none;">${cta.label}</a>
    </p>
    <p style="color: #9a9186; font-size: 13px;">If you didn't request this, you can safely ignore this email.</p>
  </div>`;
}

/** Build the Better Auth instance (email/password + verification + reset + bearer). */
export function createAuth(deps: AuthDeps) {
  return betterAuth({
    database: surrealAdapter(deps.db),
    secret: deps.secret,
    baseURL: deps.baseURL,
    basePath: '/api/auth',
    trustedOrigins: deps.trustedOrigins,
    emailAndPassword: {
      enabled: true,
      sendResetPassword: async ({ user, url }) => {
        await deps.mail.send({
          to: user.email,
          subject: 'Reset your Pendi password',
          html: emailHtml(
            'Reset your password',
            `Hi ${user.name || 'there'}, use the button below to set a new password.`,
            { url, label: 'Reset password' },
          ),
        });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await deps.mail.send({
          to: user.email,
          subject: 'Verify your email for Pendi',
          html: emailHtml(
            'Welcome to Pendi',
            `Hi ${user.name || 'there'}, confirm your email to finish setting up your account.`,
            { url, label: 'Verify email' },
          ),
        });
      },
    },
    plugins: [bearer()],
  });
}

/** The concrete Better Auth instance type (inferred from our exact config). */
export type AuthInstance = ReturnType<typeof createAuth>;
