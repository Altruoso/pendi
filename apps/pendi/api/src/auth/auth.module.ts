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

/** Held as a provider so shutdown can close the connection. */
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
          // Absent means Free-only.
          extraPlugins: dodoPlugin ? [dodoPlugin] : [],
          // Money safety FIRST: tombstone and cancel what Pendi controls while
          // the account and its subscription still exist, THEN erase. Billing
          // never blocks deletion — `onBeforeDelete` swallows failures and
          // leaves them to the cancel-retry cron.
          onDeleteUser: async (userId) => {
            const followUp = await billingDeletion.onBeforeDelete(userId);
            await purge.deleteAllUserData(userId);
            // A live STORE subscription outlives the account and Pendi cannot
            // cancel it, so the ex-user has to be told or the store keeps
            // charging them invisibly.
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
          onUserCreated: (userId) =>
            events.emitToAdmins({ type: 'user.created', userId }),
          // Only when a REAL Valkey/Redis is connected: the in-memory fallback
          // would silently drop every session across an API restart.
          secondaryStorage:
            cache.kind === 'valkey'
              ? {
                  get: (key) => cache.get(`auth:${key}`),
                  set: (key, value, ttl) =>
                    cache.set(`auth:${key}`, value, ttl),
                  delete: (key) => cache.del(`auth:${key}`),
                  // Atomic read-and-remove. Without it Better Auth consumes
                  // single-use credentials under an in-PROCESS lock that two
                  // replicas each hold independently, so one verification claim
                  // or one-time token can be redeemed twice.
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
          // ADMIN_WEB_URL is folded in because the admin SPA logs in through
          // this backend from its own origin, and Better Auth otherwise rejects
          // it with "Invalid origin".
          trustedOrigins: (() => {
            // "*" matches any host in Better Auth's origin check, so the
            // rotating dev-tunnel hostname and arbitrary LAN/emulator origins
            // work without re-pinning CORS_ORIGIN each run. Production stays
            // locked to the list.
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
          // On everywhere but development, where Mailpit would block a dev.
          requireEmailVerification:
            config.get<string>('REQUIRE_EMAIL_VERIFICATION') === 'true' ||
            config.get<string>('NODE_ENV') === 'production',
          // For a public NON-production deployment (production rate-limits
          // ahead of this), and only behind a proxy setting x-real-ip —
          // otherwise every client shares one bucket and sign-in 429s at Better
          // Auth's default 3-per-10s.
          rateLimitEnabled: config.get<string>('AUTH_RATE_LIMIT') === 'true',
          discord: (() => {
            const clientId = config.get<string>('DISCORD_CLIENT_ID');
            const clientSecret = config.get<string>('DISCORD_CLIENT_SECRET');
            return clientId && clientSecret
              ? { clientId, clientSecret }
              : undefined;
          })(),
          google: (() => {
            const clientId = config.get<string>('GOOGLE_CLIENT_ID');
            const clientSecret = config.get<string>('GOOGLE_CLIENT_SECRET');
            return clientId && clientSecret
              ? { clientId, clientSecret }
              : undefined;
          })(),
          github: (() => {
            const clientId = config.get<string>('GITHUB_CLIENT_ID');
            const clientSecret = config.get<string>('GITHUB_CLIENT_SECRET');
            return clientId && clientSecret
              ? { clientId, clientSecret }
              : undefined;
          })(),
          // All four, because the client secret is a JWT this server signs
          // itself from the Team ID, Key ID and .p8 private key.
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
                  // The audience a native identity token carries.
                  appBundleIdentifier:
                    config.get<string>('APPLE_APP_BUNDLE_IDENTIFIER')?.trim() ||
                    'io.pendi.app',
                }
              : undefined;
          })(),
          // trim + `||`, never `??`: prod compose forwards an unset var as the
          // non-nullish `""`, which would leave the native deep-link origin
          // untrusted.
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
