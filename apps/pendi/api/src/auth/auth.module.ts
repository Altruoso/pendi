import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { defineSchema } from '@pendi/surreal-better-auth';
import type { Surreal } from 'surrealdb';
import {
  BillingAlertRepository,
  WebhookHealthRepository,
  connectSurreal,
} from '@pendi/data';
import { PurgeService } from '../db/purge.service';
import { CacheService } from '../cache/cache.service';
import {
  BILLING_REALTIME,
  BillingDeletionService,
  type BillingRealtime,
  DodoBillingProvider,
  EntitlementService,
} from '@pendi/billing';
import { EventsPublisher } from '@pendi/events';
import { buildDodoAuthPlugin } from '../billing/dodo-auth-plugin';
import { MAIL_SENDER, type MailSender } from '../mail/mail.interface';
import { BETTER_AUTH, createAuth, type AuthInstance } from './better-auth';
import { AuthGuard } from './auth.guard';
import { OAuthBridgeController } from './oauth-bridge.controller';
import { AccountController } from './account.controller';

/** Holds the Better Auth DB connection so we can close it on shutdown. */
const AUTH_DB = Symbol('AUTH_DB');

@Global()
@Module({
  providers: [
    {
      provide: AUTH_DB,
      inject: [ConfigService],
      useFactory: async (config: ConfigService): Promise<Surreal> => {
        const db = await connectSurreal({
          url: config.get<string>('SURREALDB_URL') ?? 'ws://localhost:8000/rpc',
          namespace: config.get<string>('SURREALDB_NAMESPACE') ?? 'pendi',
          database: config.get<string>('SURREALDB_DATABASE') ?? 'pendi',
          username: config.get<string>('SURREALDB_USER') ?? 'root',
          password: config.get<string>('SURREALDB_PASS') ?? 'root',
        });
        await defineSchema(db, [
          'user',
          'session',
          'account',
          'verification',
          'deviceCode',
        ]);
        new Logger('AuthModule').log('Better Auth connected to SurrealDB.');
        return db;
      },
    },
    {
      provide: BETTER_AUTH,
      inject: [
        AUTH_DB,
        MAIL_SENDER,
        ConfigService,
        PurgeService,
        CacheService,
        BillingDeletionService,
        DodoBillingProvider,
        EntitlementService,
        EventsPublisher,
        BillingAlertRepository,
        BILLING_REALTIME,
        WebhookHealthRepository,
      ],
      useFactory: (
        db: Surreal,
        mail: MailSender,
        config: ConfigService,
        purge: PurgeService,
        cache: CacheService,
        billingDeletion: BillingDeletionService,
        dodo: DodoBillingProvider,
        entitlement: EntitlementService,
        events: EventsPublisher,
        billingAlerts: BillingAlertRepository,
        billingRealtime: BillingRealtime,
        webhookHealth: WebhookHealthRepository,
      ): AuthInstance => {
        const dodoPlugin = buildDodoAuthPlugin(dodo, entitlement, {
          alerts: billingAlerts,
          realtime: billingRealtime,
          health: webhookHealth,
        });
        return createAuth({
          db,
          mail,
          // The Dodo checkout/portal/webhook plugin (absent → Free-only).
          extraPlugins: dodoPlugin ? [dodoPlugin] : [],
          // Money-safety FIRST: tombstone + cancel what we control while the
          // account and its subscription still exist, THEN erase. Billing never
          // blocks deletion — `onBeforeDelete` swallows failures and defers them
          // to the cancel-retry cron (which works off the tombstone's ids).
          onDeleteUser: async (userId) => {
            const followUp = await billingDeletion.onBeforeDelete(userId);
            await purge.deleteAllUserData(userId);
            // Farewell AFTER the purge, best-effort: the account is gone but a
            // live STORE subscription is not — Pendi cannot cancel it, so tell
            // the (ex-)user or the store keeps charging them invisibly.
            const farewell = followUp?.storeSubFarewell;
            if (farewell) {
              const s = farewell.store ?? '';
              const storeName = s.includes('play')
                ? 'Google Play'
                : s.includes('app_store') || s.includes('mac')
                  ? 'the App Store'
                  : 'your app store';
              const manageHint = s.includes('play')
                ? 'Google Play: Menu > Payments & subscriptions > Subscriptions'
                : 'App Store: Settings > your name > Subscriptions';
              await mail
                .send({
                  to: farewell.email,
                  subject:
                    'Your Pendi account is deleted - your store subscription is NOT',
                  text:
                    `Your Pendi account and its data have been deleted.\n\n` +
                    `One important thing remains: your Pendi AI subscription is billed by ${storeName}, ` +
                    `and only you can cancel it - deleting the account does not stop the charges.\n\n` +
                    `Cancel it here: ${manageHint}.\n\n` +
                    `If you meant to keep it, nothing else is needed - but without an account it grants nothing, ` +
                    `so we recommend cancelling. Take care.`,
                  html:
                    `<p>Your Pendi account and its data have been deleted.</p>` +
                    `<p><strong>One important thing remains:</strong> your Pendi AI subscription is billed by ${storeName}, ` +
                    `and only you can cancel it — deleting the account does not stop the charges.</p>` +
                    `<p>Cancel it here: ${manageHint}.</p>` +
                    `<p>Without an account the subscription grants nothing, so we recommend cancelling. Take care.</p>`,
                })
                .catch((e) =>
                  new Logger('AuthModule').warn(
                    `store-sub farewell email failed for ${farewell.email}: ${String(e)}`,
                  ),
                );
            }
          },
          // Nudge the admin dashboard's Users view when someone signs up.
          onUserCreated: (userId) =>
            events.emitToAdmins({ type: 'user.created', userId }),
          // Only hand Better Auth a session cache when a REAL Valkey/Redis is
          // connected — the in-memory fallback would silently drop sessions
          // across API restarts.
          secondaryStorage:
            cache.kind === 'valkey'
              ? {
                  get: (key) => cache.get(`auth:${key}`),
                  set: (key, value, ttl) =>
                    cache.set(`auth:${key}`, value, ttl),
                  delete: (key) => cache.del(`auth:${key}`),
                  // Atomic read-and-remove. Without it Better Auth consumes
                  // single-use credentials under an in-PROCESS lock, which two
                  // API replicas would each hold independently — so the same
                  // verification claim or one-time token could be redeemed
                  // twice. See CacheService.getAndDelete.
                  getAndDelete: (key) => cache.getAndDelete(`auth:${key}`),
                }
              : undefined,
          secret:
            config.get<string>('BETTER_AUTH_SECRET') ??
            'dev-insecure-secret-change-me',
          baseURL:
            config.get<string>('BETTER_AUTH_URL') ?? 'http://localhost:3000',
          webURL:
            config.get<string>('PUBLIC_URL') ??
            config.get<string>('CORS_ORIGIN')?.split(',')[0].trim() ??
            'http://localhost:5173',
          // Origins Better Auth will accept requests from. The admin SPA logs in
          // through this backend from its own origin, so fold ADMIN_WEB_URL in
          // (otherwise Better Auth rejects it with "Invalid origin") without
          // having to pin CORS_ORIGIN in dev, where CORS stays permissive.
          trustedOrigins: (() => {
            // In development, trust any origin — "*" matches any host in Better
            // Auth's origin/callback check — so the rotating Cloudflare dev-tunnel
            // hostname and arbitrary LAN/emulator origins are accepted without
            // re-pinning CORS_ORIGIN each run. Production stays locked to the list.
            if (config.get<string>('NODE_ENV') !== 'production') return ['*'];
            const origins = config
              .get<string>('CORS_ORIGIN')
              ?.split(',')
              .map((o) => o.trim()) ?? ['http://localhost:5173'];
            const admin = config.get<string>('ADMIN_WEB_URL')?.trim();
            return admin && !origins.includes(admin)
              ? [...origins, admin]
              : origins;
          })(),
          // Require verified emails in production (so devs aren't blocked by
          // Mailpit locally); REQUIRE_EMAIL_VERIFICATION=true forces it anywhere.
          requireEmailVerification:
            config.get<string>('REQUIRE_EMAIL_VERIFICATION') === 'true' ||
            config.get<string>('NODE_ENV') === 'production',
          // Opt-in only. Production already rate-limits; this is for a public
          // non-production deployment, and only behind a proxy setting
          // x-real-ip (otherwise every client shares one bucket and sign-in
          // starts 429-ing at Better Auth's default 3-per-10s).
          rateLimitEnabled: config.get<string>('AUTH_RATE_LIMIT') === 'true',
          // Discord OAuth: only enabled when both credentials are set.
          discord: (() => {
            const clientId = config.get<string>('DISCORD_CLIENT_ID');
            const clientSecret = config.get<string>('DISCORD_CLIENT_SECRET');
            return clientId && clientSecret
              ? { clientId, clientSecret }
              : undefined;
          })(),
          // Google OAuth: only enabled when both credentials are set.
          google: (() => {
            const clientId = config.get<string>('GOOGLE_CLIENT_ID');
            const clientSecret = config.get<string>('GOOGLE_CLIENT_SECRET');
            return clientId && clientSecret
              ? { clientId, clientSecret }
              : undefined;
          })(),
          // GitHub OAuth: only enabled when both credentials are set.
          github: (() => {
            const clientId = config.get<string>('GITHUB_CLIENT_ID');
            const clientSecret = config.get<string>('GITHUB_CLIENT_SECRET');
            return clientId && clientSecret
              ? { clientId, clientSecret }
              : undefined;
          })(),
          // Sign in with Apple: needs all four (the client secret is a JWT the
          // server signs itself from the Team ID + Key ID + .p8 private key).
          apple: (() => {
            const clientId = config.get<string>('APPLE_CLIENT_ID');
            const teamId = config.get<string>('APPLE_TEAM_ID');
            const keyId = config.get<string>('APPLE_KEY_ID');
            const privateKey = config.get<string>('APPLE_PRIVATE_KEY');
            return clientId && teamId && keyId && privateKey
              ? {
                  clientId,
                  teamId,
                  keyId,
                  privateKey,
                  // The iOS bundle id — the audience native identity tokens
                  // carry. Overridable, but it only ever ships as io.pendi.app.
                  appBundleIdentifier:
                    config.get<string>('APPLE_APP_BUNDLE_IDENTIFIER')?.trim() ||
                    'io.pendi.app',
                }
              : undefined;
          })(),
          // Trim + `||` (not `??`): prod compose forwards an unset var as `""`,
          // which is non-nullish — so `??` would pass an empty scheme through
          // and the native deep-link origin would never be trusted.
          nativeRedirectScheme:
            config.get<string>('OAUTH_NATIVE_REDIRECT')?.trim() ||
            'pendi://auth/callback',
        });
      },
    },
    AuthGuard,
  ],
  controllers: [OAuthBridgeController, AccountController],
  exports: [BETTER_AUTH, AuthGuard],
})
export class AuthModule {}
