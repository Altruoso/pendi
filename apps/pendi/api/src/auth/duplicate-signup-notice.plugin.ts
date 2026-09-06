import { createHash } from 'node:crypto';
import { createAuthMiddleware } from 'better-auth/api';
import type { BetterAuthPlugin } from 'better-auth';
import type { MailSender } from '../mail/mail.interface';
import { escapeHtml } from '../mail/escape';

/**
 * Signing up with an address that already exists gets Better Auth's SYNTHETIC
 * user on a fresh id (its anti-enumeration defense), so nothing is mailed and
 * the client is parked on "check your inbox" holding a claim that can only ever
 * answer `pending` then `expired` (verification-claim.plugin.ts). This mails
 * that address instead, so the person who owns the inbox is told.
 *
 * **Telling the CLIENT would turn signup into an oracle** for "does this address
 * have a Pendi account" — the exact property the synthetic user protects. So the
 * response stays byte-identical (this hook returns nothing) and the send is
 * neither awaited nor allowed to throw, so a mail outage cannot become the
 * oracle the response refuses to be. What remains is one extra
 * `findUserByEmail` plus a throttle read and write: not zero, and closing it
 * fully needs a constant-time access pattern this storage layer does not offer.
 *
 * **Not a mail bomb.** One notice per address per {@link NOTICE_COOLDOWN_MS},
 * and the marker is written BEFORE the send so a racing request finds it. A
 * genuine send failure therefore costs the user this cooldown — acceptable,
 * because "forgot password" is an unaffected second path and a bombing window
 * is not recoverable.
 */

/** Long enough to stop a flood, short enough that a returning user who tries
 *  again in a later session is served. */
export const NOTICE_COOLDOWN_MS = 60 * 60 * 1000;

const IDENTIFIER_PREFIX = 'duplicate-signup-notice:';

/** Addresses are hashed, never stored: this table is not a mailing list. */
function identifierFor(email: string): string {
  return (
    IDENTIFIER_PREFIX +
    createHash('sha256').update(email.trim().toLowerCase()).digest('hex')
  );
}

function noticeHtml(webURL: string, name: string): string {
  const loginUrl = escapeHtml(`${webURL}/login`);
  return `<div style="font-family: 'Inter', system-ui, sans-serif; max-width: 480px; margin: 0 auto; color: #2a2620;">
    <h1 style="font-size: 20px;">You already have a Pendi account</h1>
    <p style="color: #6b645a; line-height: 1.6;">Hi ${escapeHtml(name)}, someone just tried to sign up with this email address. If that was you — welcome back, you don't need a new account.</p>
    <p style="margin: 24px 0;">
      <a href="${loginUrl}" style="background: #d98a3d; color: #fff; padding: 10px 18px; border-radius: 10px; text-decoration: none;">Log in to Pendi</a>
    </p>
    <p style="color: #6b645a; line-height: 1.6;">Forgotten your password? Use <strong>Forgot password</strong> on the log-in page and we'll send you a reset link.</p>
    <p style="color: #9a9186; font-size: 13px;">If this wasn't you, you can safely ignore this email — no account was created and nothing has changed.</p>
  </div>`;
}

export interface DuplicateSignupNoticeDeps {
  mail: MailSender;
  webURL: string;
  /** Swallowed-failure sink; defaults to no-op so tests stay quiet. */
  onError?: (err: unknown) => void;
}

export function duplicateSignupNotice(
  deps: DuplicateSignupNoticeDeps,
): BetterAuthPlugin {
  return {
    id: 'duplicate-signup-notice',
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === '/sign-up/email',
          handler: createAuthMiddleware(async (ctx) => {
            // Best-effort throughout: this hook may never fail a signup or
            // change its shape, so the whole body is guarded and always falls
            // through by returning nothing.
            try {
              const email = (ctx.body as { email?: unknown } | undefined)
                ?.email;
              if (typeof email !== 'string' || !email.includes('@')) return;

              const adapter = ctx.context.internalAdapter;
              const existing = await adapter.findUserByEmail(email);
              if (!existing?.user) return;

              const identifier = identifierFor(email);
              const marker = await adapter.findVerificationValue(identifier);
              if (marker && marker.expiresAt.getTime() > Date.now()) return;

              // Claim the window BEFORE sending, so a racing request finds it.
              await adapter.createVerificationValue({
                identifier,
                value: '1',
                expiresAt: new Date(Date.now() + NOTICE_COOLDOWN_MS),
              });

              // Deliberately not awaited: keeps SMTP latency and SMTP failure
              // off a signup response that must not differ by address.
              void deps.mail
                .send({
                  to: existing.user.email,
                  subject: 'You already have a Pendi account',
                  html: noticeHtml(deps.webURL, existing.user.name || 'there'),
                })
                .catch((err) => deps.onError?.(err));
            } catch (err) {
              deps.onError?.(err);
            }
            return;
          }),
        },
      ],
    },
  };
}
