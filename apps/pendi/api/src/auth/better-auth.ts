import { betterAuth, type BetterAuthPlugin } from 'better-auth';
import { APIError } from 'better-auth/api';
import { bearer, deviceAuthorization, oneTimeToken } from 'better-auth/plugins';
import { surrealAdapter } from '@pendi/surreal-better-auth';
import { importPKCS8, SignJWT } from 'jose';
import type { Surreal } from 'surrealdb';
import type { MailSender } from '../mail/mail.interface';
import { emailHtml } from '../mail/templates';
import { displayName } from '@pendi/types';
import { duplicateSignupNotice } from './duplicate-signup-notice.plugin';
import { verificationClaim } from './verification-claim.plugin';

/**
 * The session column that says "a chat-platform bot minted this, acting for its
 * owner", and which `ChatPlatformKind` did. Stored rather than local because it
 * does two jobs: it exempts the session from the stretch in `session.create`
 * (docs/BOT.md — these are fifteen minutes ON PURPOSE, and the hook lengthens
 * anything short), and it is what lets disconnecting in Settings revoke every
 * session a link minted.
 *
 * Declared in `session.additionalFields` because Better Auth's adapter builds
 * its write from the model SCHEMA and drops any key the schema does not name.
 * Undeclared, the marker vanishes between the mint and the row, the hook still
 * sees it (hooks run on raw data), and revocation matches nothing.
 */
export const INTEGRATION_SESSION_FIELD = 'integration';

/** Better Auth's secondary-storage contract (session cache; TTL in seconds). */
export interface AuthSecondaryStorage {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string, ttl?: number) => Promise<void>;
  delete: (key: string) => Promise<void>;
  /**
   * Atomic read-and-remove (`GETDEL`). Optional in Better Auth's contract, but
   * supply it: without it single-use credentials are consumed under a lock that
   * is only in-process, so two API replicas can each redeem the same one.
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
  /** Absent → the provider stays off and its button hides; email/password
   *  remains the always-on path. Same for `google`, `github` and `apple`. */
  discord?: { clientId: string; clientSecret: string };
  google?: { clientId: string; clientSecret: string };
  github?: { clientId: string; clientSecret: string };
  /**
   * `clientId` is the *Services ID* (e.g. `io.pendi.app.si`), NOT the app bundle
   * id; `appBundleIdentifier` is the bundle id, accepted as the identity-token
   * audience for the native ASAuthorization flow.
   */
  apple?: {
    clientId: string;
    teamId: string;
    keyId: string;
    privateKey: string;
    appBundleIdentifier: string;
  };
  /** e.g. `pendi://auth/callback`. */
  nativeRedirectScheme?: string;
  requireEmailVerification?: boolean;
  /** Only meaningful behind a proxy that sets `x-real-ip`; without one every
   *  client shares one bucket. See the `rateLimit` block in `createAuth`. */
  rateLimitEnabled?: boolean;
  /** Erase a user's app data just before Better Auth deletes the account. */
  onDeleteUser?: (userId: string) => Promise<void>;
  /** Fire-and-forget, so a realtime cue can never affect account creation. */
  onUserCreated?: (userId: string) => void;
  /** Plugins that need Nest services, so they cannot be built here. The Dodo
   *  payments plugin lands here, keeping this file free of billing concerns. */
  extraPlugins?: BetterAuthPlugin[];
  /** Sessions stay persisted in SurrealDB (`storeSessionInDatabase`); this just
   *  absorbs the per-request reads. */
  secondaryStorage?: AuthSecondaryStorage;
}

/** DI token for the Better Auth instance. */
export const BETTER_AUTH = Symbol('BETTER_AUTH');

/** Better Auth's `callbackURL` defaults to `/`, which resolves against the API
 *  origin — so an unrewritten verification link lands the user on the API. */
function redirectTo(rawUrl: string, target: string): string {
  const u = new URL(rawUrl);
  u.searchParams.set('callbackURL', target);
  return u.toString();
}

/**
 * Apple issues no static client secret — the server signs its own ES256 JWT from
 * the developer's `.p8` key. Apple caps validity at 6 months; this mints 30 days
 * and re-mints a day early, so a long-running process never presents an expired
 * secret. The lazy re-mint works because Better Auth resolves provider config
 * per use (`AwaitableFunction`).
 */
function appleClientSecretMinter(
  apple: NonNullable<AuthDeps['apple']>,
): () => Promise<string> {
  let cached: { secret: string; expiresAtMs: number } | null = null;
  return async () => {
    if (cached && Date.now() < cached.expiresAtMs - 24 * 60 * 60 * 1000)
      return cached.secret;
    // Env plumbing mangles multi-line PEMs, so accept raw PEM, PEM with literal
    // `\n`, or the whole .p8 base64-encoded — the deploy-safe single token.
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
                // audience is the bundle id, not the Services ID.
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
                // Always show the account chooser, rather than signing people
                // in with whichever session the browser already holds.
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
        // Let signed-in users link a social account whose email differs from
        // their Pendi one. New sign-ins still link only via a verified email.
        enabled: true,
        allowDifferentEmails: true,
      },
      // Bearer tokens, and an OAuth round trip through a separate
      // browser/deep-link context, mean the signed `state` COOKIE cannot
      // survive. CSRF still holds: the DB-stored, single-use, unguessable
      // `state` RECORD is the source of truth.
      skipStateCookieCheck: true,
    },
    // Expiry is absolute because bearer tokens cannot carry Better Auth's
    // `dont_remember` cookie, so an auto-refresh would silently stretch every
    // short session up to `expiresIn` on the first authenticated request.
    session: {
      expiresIn: 60 * 60 * 24 * 30, // 30 days (remember me)
      disableSessionRefresh: true,
      ...(deps.secondaryStorage ? { storeSessionInDatabase: true } : {}),
      additionalFields: {
        // Declared, or the marker is dropped on the way to the row and
        // revoking a link finds nothing — see INTEGRATION_SESSION_FIELD.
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
        // NOT `x-forwarded-for`, Better Auth's default: Pendi's proxy does not
        // set it, so `getIp` returns null and EVERY rate limit is skipped, and
        // where one does arrive it is passed through from the client untouched
        // — attacker-controlled and rotatable, which defeats a limit while
        // looking like one. nginx overwrites `x-real-ip` from `$remote_addr` on
        // every hop, so a client cannot forge it. Anything fronting this API in
        // production MUST set it (docker/dev/nginx.conf is the reference).
        ipAddressHeaders: ['x-real-ip'],
      },
    },
    // Better Auth's own default — production only — is kept deliberately.
    // Outside production `getIp` returns LOCALHOST_IP for every caller, so all
    // users share one bucket and the default `/sign-in*` cap of 3 per 10s would
    // 429 a staging box or a small self-hosted instance. `AUTH_RATE_LIMIT=true`
    // is the opt-in for a non-production deployment that is genuinely public,
    // and only behind a proxy that sets `x-real-ip`.
    ...(deps.rateLimitEnabled ? { rateLimit: { enabled: true } } : {}),
    user: {
      deleteUser: {
        enabled: true,
        beforeDelete: async (user) => {
          await deps.onDeleteUser?.(user.id);
        },
      },
    },
    databaseHooks: {
      // A name arrives from three doors — the signup form, an OAuth provider,
      // and Better Auth's own `/update-user` — and only the first validates one
      // (`SignupRequest`). It comes back out in an email subject and a push
      // title, so what is STORED is normalized here, at the row every door
      // writes through. Escaping is separate and belongs to the HTML surfaces.
      user: {
        create: {
          before: async (user) => ({
            data: { name: displayName(user.name) },
          }),
          after: async (user) => {
            deps.onUserCreated?.(user.id);
          },
        },
        // A partial update that does not touch the name leaves it alone.
        update: {
          before: async (user) =>
            typeof user.name === 'string'
              ? { data: { name: displayName(user.name) } }
              : undefined,
        },
      },
      // A suspended account cannot mint a new session, by any provider. Active
      // sessions are revoked at ban time and the AuthGuard 403s any leftover.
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
            // A bot-minted session is short ON PURPOSE (docs/BOT.md), so it is
            // the one session the rewrite below must not touch — that branch
            // lengthens sessions Better Auth made short by ACCIDENT, and cannot
            // tell the two apart by duration alone.
            if (
              typeof (session as Record<string, unknown>)[
                INTEGRATION_SESSION_FIELD
              ] === 'string'
            ) {
              return;
            }
            // An unchecked "remember me" gets Better Auth's hardcoded 24h
            // session; stretch it to a week. Detected by remaining lifetime,
            // since the 30-day remember session is far above this threshold.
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
      // The login page promises a fresh link on a blocked sign-in, and without
      // this flag that promise is a lie.
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await deps.mail.send({
          to: user.email,
          subject: 'Verify your email for Pendi',
          html: emailHtml(
            'Welcome to Pendi',
            `Hi ${user.name || 'there'}, confirm your email to finish setting up your account.`,
            // The sign-in page, because the web client authenticates with a
            // bearer and not the cookie this redirect sets. `?verified=1` lets
            // that page point back at a setup left on another device.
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
      deviceAuthorization({ expiresIn: '10m', interval: '5s' }),
      // Opens the hosted web portal already signed in, so the raw session
      // bearer never travels in a URL.
      oneTimeToken({ expiresIn: 3, storeToken: 'hashed' }),
      verificationClaim(),
      // A signup on an address that ALREADY exists gets a synthetic user, so
      // `sendOnSignUp` mails nobody and the claim above is inert by
      // construction. This mails that address instead — telling the one person
      // entitled to know, without making signup an oracle.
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

export type AuthInstance = ReturnType<typeof createAuth>;
