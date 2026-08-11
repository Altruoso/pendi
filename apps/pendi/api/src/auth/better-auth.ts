import { betterAuth, type BetterAuthPlugin } from 'better-auth';
import { APIError } from 'better-auth/api';
import { bearer, deviceAuthorization, oneTimeToken } from 'better-auth/plugins';
import { surrealAdapter } from '@pendi/surreal-better-auth';
import { importPKCS8, SignJWT } from 'jose';
import type { Surreal } from 'surrealdb';
import type { MailSender } from '../mail/mail.interface';
import { duplicateSignupNotice } from './duplicate-signup-notice.plugin';
import { verificationClaim } from './verification-claim.plugin';

/**
 * The session column that says "a chat-platform bot minted this, acting for its
 * owner" — and which platform did (a `ChatPlatformKind`, never a brand branch).
 *
 * It carries two jobs, which is why it is a stored column rather than a local
 * variable at the mint site:
 *
 *  1. **It exempts the session from the stretch below.** These are minted for
 *     FIFTEEN MINUTES on purpose (docs/BOT.md), and the create hook's job is to
 *     lengthen anything short — so without a marker to skip on, the one session
 *     kind whose brevity is the security property would be handed seven days.
 *  2. **It is how revoking a link revokes what the link minted.** Disconnecting
 *     in Settings deletes every session carrying this platform, so "immediate"
 *     means immediate rather than "within fifteen minutes".
 *
 * Declared in `session.additionalFields` because Better Auth's adapter builds
 * its write from the model SCHEMA and drops any key the schema doesn't name:
 * undeclared, the marker would vanish between the mint and the row, the hook
 * would still see it (hooks run on the raw data) and revocation would silently
 * match nothing at all. `input: false` keeps it off the public API surface —
 * nobody can hand themselves one.
 */
export const INTEGRATION_SESSION_FIELD = 'integration';

/** Better Auth's secondary-storage contract (session cache; TTL in seconds). */
export interface AuthSecondaryStorage {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string, ttl?: number) => Promise<void>;
  delete: (key: string) => Promise<void>;
  /**
   * Atomic read-and-remove (`GETDEL`). Optional in Better Auth's contract, but
   * supply it: without it, single-use credentials are consumed under a lock
   * that is only in-process, so two API replicas can each redeem the same one.
   */
  getAndDelete?: (key: string) => Promise<string | null>;
}

export interface AuthDeps {
  db: Surreal;
  mail: MailSender;
  secret: string;
  baseURL: string;
  /** Web app origin — where post-verification redirects should land. */
  webURL: string;
  trustedOrigins: string[];
  /**
   * Discord OAuth credentials (Developer Portal). When absent, the Discord
   * provider stays off and the UI hides "Continue with Discord" — email/password
   * remains the always-on path.
   */
  discord?: { clientId: string; clientSecret: string };
  /**
   * Google OAuth credentials (Google Cloud Console → OAuth client). Same deal as
   * Discord: absent → the provider stays off and "Continue with Google" hides;
   * email/password is always available.
   */
  google?: { clientId: string; clientSecret: string };
  /**
   * GitHub OAuth credentials (GitHub → Settings → Developer settings → OAuth
   * Apps). Same deal as Discord/Google: absent → the provider stays off and
   * "Continue with GitHub" hides; email/password is always available.
   */
  github?: { clientId: string; clientSecret: string };
  /**
   * Sign in with Apple (developer.apple.com → Certificates, Identifiers &
   * Profiles). Apple has no static client secret — the server signs its own
   * short-lived ES256 JWT from these, so all four are required. `clientId` is
   * the *Services ID* (e.g. `io.pendi.app.si`), NOT the app bundle id;
   * `appBundleIdentifier` is the bundle id, accepted as the identity-token
   * audience for the native ASAuthorization flow. Absent → provider off and
   * "Continue with Apple" hides, same as the others.
   */
  apple?: {
    clientId: string;
    teamId: string;
    keyId: string;
    privateKey: string;
    appBundleIdentifier: string;
  };
  /**
   * Custom-scheme deep link the native shell registers (e.g.
   * `pendi://auth/callback`). Added to trustedOrigins so Better Auth accepts it
   * if it ever surfaces as a callback origin; the OAuth bridge also allowlists it.
   */
  nativeRedirectScheme?: string;
  /**
   * Block sign-in until the user's email is verified (a fresh verification
   * email is sent on the blocked attempt). Enabled in production.
   */
  requireEmailVerification?: boolean;
  /**
   * Force Better Auth's rate limiter on outside production (`AUTH_RATE_LIMIT`).
   * Production enables it anyway. Only meaningful behind a proxy that sets
   * `x-real-ip`; without one every client shares one bucket. See the `rateLimit`
   * block in `createAuth` for why this is opt-in rather than implied.
   */
  rateLimitEnabled?: boolean;
  /** Erase a user's app data just before Better Auth deletes the account. */
  onDeleteUser?: (userId: string) => Promise<void>;
  /**
   * Fire-and-forget hook run just after a new account is created (any provider).
   * Used to fan a `user.created` cue onto the event bus for the admin dashboard.
   */
  onUserCreated?: (userId: string) => void;
  /**
   * Extra Better Auth plugins wired up in the module layer (they need Nest
   * services). The Dodo payments plugin lands here — kept out of `createAuth`
   * so this file stays free of billing concerns. Absent → Dodo checkout/portal/
   * webhook endpoints simply don't exist (Free-only).
   */
  extraPlugins?: BetterAuthPlugin[];
  /**
   * Valkey/Redis-backed session cache. Sessions stay persisted in SurrealDB
   * (`storeSessionInDatabase`) — the cache just absorbs the per-request reads.
   */
  secondaryStorage?: AuthSecondaryStorage;
}

/** DI token for the Better Auth instance. */
export const BETTER_AUTH = Symbol('BETTER_AUTH');

/**
 * Better Auth builds verification links whose `callbackURL` defaults to `/`,
 * which resolves against the API origin — so clicking the link would land the
 * user on the API, not the web app. Rewrite it to the web origin so the user is
 * sent back to the frontend once their email is verified.
 */
function redirectTo(rawUrl: string, target: string): string {
  const u = new URL(rawUrl);
  u.searchParams.set('callbackURL', target);
  return u.toString();
}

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

/**
 * Apple issues no static client secret — the server signs its own ES256 JWT
 * with the developer's `.p8` key. Apple caps its validity at 6 months; we mint
 * a 30-day one and re-mint a day before it lapses, so a long-running process
 * never presents an expired secret. Better Auth resolves provider config per
 * use (`AwaitableFunction`), which is what makes the lazy re-mint possible.
 */
function appleClientSecretMinter(
  apple: NonNullable<AuthDeps['apple']>,
): () => Promise<string> {
  let cached: { secret: string; expiresAtMs: number } | null = null;
  return async () => {
    if (cached && Date.now() < cached.expiresAtMs - 24 * 60 * 60 * 1000)
      return cached.secret;
    // Env plumbing mangles multi-line PEMs, so accept the key in any of three
    // forms: raw PEM, PEM with literal `\n`, or the whole .p8 base64-encoded
    // (`base64 -i AuthKey.p8 | tr -d '\n'`) — the deploy-safe single token.
    let pem = apple.privateKey.trim();
    if (!pem.includes('BEGIN'))
      pem = Buffer.from(pem, 'base64').toString('utf8');
    pem = pem.replace(/\\n/g, '\n');
    const key = await importPKCS8(pem, 'ES256');
    const now = Math.floor(Date.now() / 1000);
    const ttlSeconds = 30 * 24 * 60 * 60;
    const secret = await new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: apple.keyId })
      .setIssuer(apple.teamId)
      .setSubject(apple.clientId)
      .setAudience('https://appleid.apple.com')
      .setIssuedAt(now)
      .setExpirationTime(now + ttlSeconds)
      .sign(key);
    cached = { secret, expiresAtMs: (now + ttlSeconds) * 1000 };
    return secret;
  };
}

/** Build the Better Auth instance (email/password + verification + reset + bearer + device link). */
export function createAuth(deps: AuthDeps) {
  return betterAuth({
    database: surrealAdapter(deps.db),
    secret: deps.secret,
    baseURL: deps.baseURL,
    basePath: '/api/auth',
    trustedOrigins: [
      ...deps.trustedOrigins,
      // Let the native custom scheme through Better Auth's origin checks.
      ...(deps.nativeRedirectScheme
        ? [`${new URL(deps.nativeRedirectScheme).protocol}//`]
        : []),
      // Apple finishes its flow with a cross-site form POST from its own
      // origin (`response_mode=form_post`), so that origin must be trusted.
      ...(deps.apple ? ['https://appleid.apple.com'] : []),
    ],
    // Social OAuth — each provider is wired only when its credentials are
    // present, so any combination (Discord, Google, both, or neither) is valid
    // and unconfigured providers stay dormant + hidden client-side.
    ...(() => {
      const apple = deps.apple;
      const mintAppleSecret = apple ? appleClientSecretMinter(apple) : null;
      const socialProviders = {
        ...(apple && mintAppleSecret
          ? {
              apple: async () => ({
                clientId: apple.clientId,
                clientSecret: await mintAppleSecret(),
                // Native Sign in with Apple mints identity tokens whose
                // audience is the app's bundle id, not the Services ID —
                // accept those for the idToken sign-in path too.
                appBundleIdentifier: apple.appBundleIdentifier,
              }),
            }
          : {}),
        ...(deps.discord
          ? {
              discord: {
                clientId: deps.discord.clientId,
                clientSecret: deps.discord.clientSecret,
              },
            }
          : {}),
        ...(deps.google
          ? {
              google: {
                clientId: deps.google.clientId,
                clientSecret: deps.google.clientSecret,
                // Always show Google's account chooser so users with several
                // Google accounts can pick (rather than being silently signed
                // in with whichever session the browser already holds).
                prompt: 'select_account' as const,
              },
            }
          : {}),
        ...(deps.github
          ? {
              github: {
                clientId: deps.github.clientId,
                clientSecret: deps.github.clientSecret,
              },
            }
          : {}),
      };
      return Object.keys(socialProviders).length ? { socialProviders } : {};
    })(),
    account: {
      accountLinking: {
        // Let signed-in users link a social account (Discord, Google) even when
        // its email differs from their Pendi email (most people's do). New
        // sign-ins still link to an existing account only via the provider's
        // verified email.
        enabled: true,
        allowDifferentEmails: true,
      },
      // We authenticate with bearer tokens, not cookies, and OAuth round-trips
      // through a separate browser/deep-link context — so the signed `state`
      // cookie can't survive. CSRF protection still holds: the DB-stored,
      // single-use, unguessable `state` record (looked up by the param Discord
      // echoes back) is the source of truth.
      skipStateCookieCheck: true,
    },
    // Session lifetime. "Remember me" (the default) gives a 30-day session; the
    // create hook below shortens an unchecked login to 7 days. Expiry is absolute
    // (disableSessionRefresh) because our bearer tokens can't carry Better Auth's
    // `dont_remember` cookie, so an auto-refresh would silently stretch every
    // short session up to `expiresIn` on the first authenticated request.
    session: {
      expiresIn: 60 * 60 * 24 * 30, // 30 days (remember me)
      disableSessionRefresh: true,
      // With secondaryStorage set, session reads hit the cache instead of the
      // database on every authenticated request; the DB stays the durable copy.
      ...(deps.secondaryStorage ? { storeSessionInDatabase: true } : {}),
      additionalFields: {
        // See INTEGRATION_SESSION_FIELD: without this declaration the marker is
        // dropped on the way to the row, and revoking a link would find nothing
        // to revoke.
        [INTEGRATION_SESSION_FIELD]: {
          type: 'string',
          required: false,
          input: false,
        },
      },
    },
    ...(deps.secondaryStorage
      ? { secondaryStorage: deps.secondaryStorage }
      : {}),
    advanced: {
      ipAddress: {
        // Better Auth's getIp reads `x-forwarded-for` by default. Pendi's proxy
        // does not set it, so getIp returned null, resolveRateLimitConfig
        // returned null, and EVERY rate limit — including this file's own
        // verification-claim rule — was skipped outright. Where an XFF did
        // exist it was passed through from the client untouched, i.e.
        // attacker-controlled and rotatable per request, which is worse than
        // nothing: it defeats a limit while looking like one.
        //
        // `x-real-ip` is the trustworthy header here: nginx overwrites it from
        // `$remote_addr` on every hop, so a client cannot forge it. Anything
        // fronting this API in production MUST set it (docker/dev/nginx.conf is
        // the reference); without it there is no client IP and limiting is off.
        ipAddressHeaders: ['x-real-ip'],
      },
    },
    // Rate limiting. Better Auth enables it in production and nowhere else, and
    // that default is kept deliberately.
    //
    // An earlier revision forced it on whenever email verification was required,
    // to cover REQUIRE_EMAIL_VERIFICATION=true outside production. That is a bad
    // trade for self-hosters: outside production `getIp` returns LOCALHOST_IP
    // for every caller, so all users share one bucket, and Better Auth's default
    // special rule caps `/sign-in*` and `/sign-up*` at 3 requests per 10s — a
    // staging box or a small self-hosted instance with a handful of concurrent
    // users would start 429-ing sign-ins that worked before, and the e2e suite
    // would flake for the same reason. Protecting a poll endpoint is not worth
    // breaking sign-in.
    //
    // `AUTH_RATE_LIMIT=true` is the explicit opt-in for a non-production
    // deployment that is genuinely public. Only turn it on behind a proxy that
    // sets `x-real-ip`, or it lumps every client into one bucket.
    ...(deps.rateLimitEnabled ? { rateLimit: { enabled: true } } : {}),
    user: {
      // Account deletion: the user confirms with their password, then Better
      // Auth removes the account/sessions. `beforeDelete` first erases all of
      // the app's own data for that user (profile, schedule, overrides, avatar).
      deleteUser: {
        enabled: true,
        beforeDelete: async (user) => {
          await deps.onDeleteUser?.(user.id);
        },
      },
    },
    databaseHooks: {
      user: {
        create: {
          // Fan a `user.created` cue to the admin dashboard after signup.
          // Fire-and-forget — never let a realtime cue affect account creation.
          after: async (user) => {
            deps.onUserCreated?.(user.id);
          },
        },
      },
      // A suspended account can't mint a new session — blocks sign-in (email,
      // OAuth, device-link) while it's banned. Active sessions are revoked at
      // ban time, and the AuthGuard 403s any leftover token.
      session: {
        create: {
          before: async (session) => {
            const [rows] = await deps.db.query<[{ banned?: boolean }[]]>(
              `SELECT banned FROM type::record('user', $uid);`,
              { uid: session.userId },
            );
            if (rows?.[0]?.banned === true) {
              throw new APIError('FORBIDDEN', {
                code: 'ACCOUNT_SUSPENDED',
                message: 'Your account has been suspended.',
              });
            }
            // A bot-minted session is short ON PURPOSE — fifteen minutes, so a
            // stolen token is a fifteen-minute problem (docs/BOT.md). It is
            // therefore the one session the rewrite below must not touch: that
            // branch exists to lengthen sessions Better Auth made short by
            // accident, and it cannot tell the two apart by duration alone. Left
            // ungated it would hand every mint seven days and quietly delete the
            // property the whole design rests on.
            if (
              typeof (session as Record<string, unknown>)[
                INTEGRATION_SESSION_FIELD
              ] === 'string'
            ) {
              return;
            }
            // "Remember me" (default) keeps the 30-day `expiresIn`. When the user
            // unchecked it, Better Auth stamps its hardcoded 24h short session —
            // rewrite that to 7 days so an unchecked login still lasts a sensible
            // week. Detected by the short remaining lifetime (the 30-day remember
            // session is far above this threshold).
            const SHORT_SESSION_MS = 25 * 60 * 60 * 1000; // 24h short branch + margin
            const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
            const remaining =
              new Date(session.expiresAt).getTime() - Date.now();
            if (remaining <= SHORT_SESSION_MS) {
              return {
                data: {
                  ...session,
                  expiresAt: new Date(Date.now() + SEVEN_DAYS_MS),
                },
              };
            }
          },
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      // When on, Better Auth rejects sign-in for unverified emails (403,
      // code EMAIL_NOT_VERIFIED) and re-sends the verification email.
      requireEmailVerification: deps.requireEmailVerification ?? false,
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
      // A blocked sign-in re-sends the link: the login page tells the user a
      // fresh one is on the way, and without this flag that would be a lie —
      // better-auth only re-sends on sign-in when asked to.
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await deps.mail.send({
          to: user.email,
          subject: 'Verify your email for Pendi',
          html: emailHtml(
            'Welcome to Pendi',
            `Hi ${user.name || 'there'}, confirm your email to finish setting up your account.`,
            // Land on the sign-in page: the web client authenticates with a
            // bearer token (not the cookie this redirect would set), so after
            // verifying the user signs in there to get their token.
            // `?verified=1` lets the login page say "if you were setting up on
            // another device, go back to it" — this link is very often opened on
            // a phone while the setup being built sits on a laptop, which is now
            // finishing on its own via the verification claim.
            {
              url: redirectTo(url, `${deps.webURL}/login?verified=1`),
              label: 'Verify email',
            },
          ),
        });
      },
    },
    plugins: [
      bearer(),
      // QR device-link: a logged-in phone approves a code shown on the
      // desktop; /device/token then mints a real session for the desktop.
      deviceAuthorization({ expiresIn: '10m', interval: '5s' }),
      // Short-lived, single-use handoff tokens. Used to open the hosted web
      // portal already logged in as the current user (e.g. the iOS "grow a
      // tree" flow, which can't run the FloraSynth engine on-device and bounces
      // to the browser studio): the native app mints one with its bearer via
      // `GET /one-time-token/generate`, puts it in the handoff URL fragment, and
      // the web verifies it via `POST /one-time-token/verify` to adopt the same
      // session — so the raw session bearer never travels in a URL. Stored
      // hashed at rest; expires in 3 minutes; consumed on first verify.
      oneTimeToken({ expiresIn: 3, storeToken: 'hashed' }),
      // Closes the onboarding verification cliff: a signup that establishes no
      // session hands back a short-lived, single-use claim, and the client polls
      // it until the emailed link is clicked — then trades it for a real bearer
      // without the user retyping anything. Inert until the address is actually
      // verified; see verification-claim.plugin.ts for the security argument.
      verificationClaim(),
      // The other half of that cliff. A signup on an address that ALREADY exists
      // gets a synthetic user, so `sendOnSignUp` mails nobody and the claim above
      // is inert by construction — a returning owner who forgot their account is
      // parked on "check your inbox" for an email that was never sent. This mails
      // that address instead, which tells the one person entitled to know without
      // making signup an oracle for whether an address is registered.
      duplicateSignupNotice({
        mail: deps.mail,
        webURL: deps.webURL,
        onError: (err) =>
          console.warn('[auth] duplicate-signup notice failed', err),
      }),
      ...(deps.extraPlugins ?? []),
    ],
  });
}

/** The concrete Better Auth instance type (inferred from our exact config). */
export type AuthInstance = ReturnType<typeof createAuth>;
