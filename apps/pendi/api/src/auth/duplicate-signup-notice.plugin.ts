import { createHash } from 'node:crypto';
import { createAuthMiddleware } from 'better-auth/api';
import type { BetterAuthPlugin } from 'better-auth';
import type { MailSender } from '../mail/mail.interface';

/**
 * Duplicate-signup notice — the only email a returning owner can ever receive.
 *
 * ## The problem
 *
 * Onboarding is build-first: a guest walks the whole wizard and makes an account
 * at the end. Someone who signed up months ago and forgot walks it again — and
 * signs up with an address that already exists.
 *
 * Better Auth answers that with a *synthetic* user on a freshly generated id
 * (its own anti-enumeration defense), so `sendOnSignUp` has no real user to mail
 * and **no email is sent at all**. The client is then parked on "check your
 * inbox" holding a claim that, bound to a synthetic id, can only ever answer
 * `pending` then `expired` — see verification-claim.plugin.ts. The screen says a
 * link was sent, and for this person that is simply untrue: nothing was sent,
 * nothing will arrive, and the wait cannot resolve. They are the one user the
 * flow strands, and they are a returning customer.
 *
 * ## The fix, and why it is an email rather than a UI message
 *
 * On a signup whose address already exists, mail *that address* to say an
 * account already exists and offer the way in. The person who owns the inbox is
 * exactly the person who needs to know, and they are already looking at it.
 *
 * Telling the CLIENT instead would be the obvious move and is the wrong one: it
 * turns signup into an oracle for "does this address have a Pendi account",
 * which is the property better-auth's synthetic user and the claim plugin's
 * whole design exist to protect. So:
 *
 * - The response is **byte-identical** either way. This hook returns nothing, so
 *   the request continues into Better Auth untouched.
 * - The send is **not awaited**, and a failure is swallowed. A mail outage must
 *   not become the oracle the response refuses to be — awaiting would make a
 *   duplicate signup measurably slower, and a throwing sender would make it
 *   fail differently.
 *
 * ## Residual timing, stated rather than claimed away
 *
 * A duplicate signup does strictly more work than a fresh one: one extra
 * `findUserByEmail` hit, plus a throttle read and write. Not awaiting the send
 * keeps the expensive part off the response path, so what remains is two
 * storage round-trips of the same shape the claim plugin already documents as a
 * sub-millisecond difference swamped by network jitter. It is smaller than
 * awaiting an SMTP call by orders of magnitude, but it is not zero, and reaching
 * it costs an attacker a signup attempt against an address they must already
 * know. Closing it fully needs a constant-time access pattern this storage
 * layer does not offer.
 *
 * ## Not a mail bomb
 *
 * Without a cap, anyone could hold the "sign up" button on a known address and
 * flood a stranger's inbox — a fix that hands out a new abuse vector is not a
 * fix. One notice per address per {@link NOTICE_COOLDOWN_MS}, tracked as an
 * ordinary short-lived `verification` row keyed by sha256 of the address, so the
 * table never stores the address itself. The marker is written BEFORE the send
 * is kicked off, deliberately: a duplicate request racing this one must find the
 * marker already present. That means a genuine send failure costs the user this
 * cooldown — acceptable, because the login page's own "forgot password" is an
 * unaffected second path, whereas a bombing window is not recoverable.
 */

/** One notice per address per window. Long enough to stop a flood, short enough
 *  that a returning user who tries again in a later session is served. */
export const NOTICE_COOLDOWN_MS = 60 * 60 * 1000;

/** `verification.identifier` namespace for cooldown markers. */
const IDENTIFIER_PREFIX = 'duplicate-signup-notice:';

/** Addresses are hashed, never stored: this table is not a mailing list. */
function identifierFor(email: string): string {
  return (
    IDENTIFIER_PREFIX +
    createHash('sha256').update(email.trim().toLowerCase()).digest('hex')
  );
}

function noticeHtml(webURL: string, name: string): string {
  const loginUrl = `${webURL}/login`;
  return `<div style="font-family: 'Inter', system-ui, sans-serif; max-width: 480px; margin: 0 auto; color: #2a2620;">
    <h1 style="font-size: 20px;">You already have a Pendi account</h1>
    <p style="color: #6b645a; line-height: 1.6;">Hi ${name}, someone just tried to sign up with this email address. If that was you — welcome back, you don't need a new account.</p>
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
            // Everything below is best-effort. This hook exists to ADD an email;
            // it must never be able to fail a signup or change its shape, so the
            // whole body is guarded and always falls through by returning
            // nothing.
            try {
              const email = (ctx.body as { email?: unknown } | undefined)
                ?.email;
              if (typeof email !== 'string' || !email.includes('@')) return;

              const adapter = ctx.context.internalAdapter;
              const existing = await adapter.findUserByEmail(email);
              // The overwhelmingly common case: a genuinely new address. Better
              // Auth will create the account and mail the real verification
              // link, so there is nothing to add.
              if (!existing?.user) return;

              const identifier = identifierFor(email);
              const marker = await adapter.findVerificationValue(identifier);
              if (marker && marker.expiresAt.getTime() > Date.now()) return;

              // Claim the window first — see the header note on ordering.
              await adapter.createVerificationValue({
                identifier,
                value: '1',
                expiresAt: new Date(Date.now() + NOTICE_COOLDOWN_MS),
              });

              // Deliberately not awaited: keeps SMTP latency and SMTP failure
              // off the signup response, which must not differ by address.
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
