import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import type { MicroserviceOptions } from '@nestjs/microservices';
import express from 'express';
import { toNodeHandler, fromNodeHeaders } from 'better-auth/node';
import { realtimeConsumerOptions } from '@pendi/events';
import { AppModule } from './app.module';
import { BETTER_AUTH, type AuthInstance } from './auth/better-auth';
import { assertEveryCronRegistered } from './scheduler/cron-registration';
import { EntitlementService } from '@pendi/billing';

async function bootstrap() {
  // Better Auth's handler needs the RAW body, so JSON parsing is switched off
  // here and switched back on below, after that handler is mounted.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });

  // In production `CORS_ORIGIN` is a comma-separated allowlist. Development
  // reflects ANY origin, so the rotating dev-tunnel hostname and arbitrary
  // LAN/emulator origins work without re-pinning the list.
  const isProd = process.env.NODE_ENV === 'production';
  const origins = process.env.CORS_ORIGIN?.split(',').map((o) => o.trim());
  app.enableCors({
    origin: isProd ? (origins ?? true) : true,
    credentials: true,
    // Better Auth returns the bearer session token in this header, and the
    // native app reads it through the WebView fetch, which unlike the Rust http
    // plugin IS subject to CORS. Unexposed, login silently establishes nothing.
    exposedHeaders: ['set-auth-token'],
  });

  // One prefix so the API can share a domain with the web app; clients point
  // their base URL at `<origin>/api`.
  app.setGlobalPrefix('api');

  // A ROUTE (`app.all`), never mounted middleware (`app.use`): with `use`,
  // Express folds the matched path into `req.baseUrl` and better-call drops the
  // query string, breaking reset-password's `callbackURL`. Express 5 also wants
  // a NAMED wildcard, hence `*splat`.
  const auth = app.get<AuthInstance>(BETTER_AUTH);
  const expressApp = app.getHttpAdapter().getInstance();

  // One subscription per user: refuse a checkout the provider's own handler
  // would mint a second subscription from. It gates on a PAYING source rather
  // than `isAiEntitled`, so a comp user can still buy, and reads fresh so a
  // silent expiry cannot 409 a re-subscription. Any guard error fails OPEN — a
  // transient hiccup must never block a first-time buyer, and the webhook-side
  // `EntitlementService` is the reactive net.
  const entitlement = app.get(EntitlementService, { strict: false });
  if (entitlement.billingActive) {
    expressApp.all(
      [
        '/api/auth/dodopayments/checkout-session',
        '/api/auth/dodopayments/checkout',
      ],
      (
        req: express.Request,
        res: express.Response,
        next: express.NextFunction,
      ) => {
        void (async () => {
          try {
            const session = await auth.api.getSession({
              headers: fromNodeHeaders(req.headers),
            });
            const userId = session?.user?.id;
            const email = session?.user?.email;
            // Chargeback/dispute history, keyed by EMAIL so it survives a
            // delete-and-re-signup. A repeat TRIAL by a non-abusive returning
            // customer passes here and is handled by the webhook path instead.
            if (email && (await entitlement.hasAbuse(email))) {
              res.status(403).json({
                code: 'BILLING_BLOCKED',
                message:
                  'This account is not eligible for a new Pendi AI subscription. Please contact support.',
              });
              return;
            }
            if (userId && (await entitlement.hasActivePaidSource(userId))) {
              res.status(409).json({
                code: 'ALREADY_SUBSCRIBED',
                message: 'You already have an active Pendi AI subscription.',
              });
              return;
            }
          } catch {
            // Fail open — a guard error must never block a legitimate checkout.
          }
          next();
        })();
      },
    );
  }

  expressApp.all('/api/auth/*splat', toNodeHandler(auth));

  app.use(express.json());

  // Without this, every `onApplicationShutdown` / `onModuleDestroy` in the tree
  // is dead code when the container is simply stopped — and this process holds
  // the most connections to abandon, being the one that publishes nudges.
  app.enableShutdownHooks();

  // With no broker configured the app still serves HTTP and local SSE, and
  // billing falls back to in-process emits.
  const rabbitUrl = app.get(ConfigService).get<string>('RABBITMQ_URL')?.trim();
  if (rabbitUrl) {
    try {
      app.connectMicroservice<MicroserviceOptions>(
        realtimeConsumerOptions(rabbitUrl, 'pendi.realtime.product'),
        { inheritAppConfig: true },
      );
      await app.startAllMicroservices();
    } catch (err) {
      // Best-effort: a broker hiccup must never keep the HTTP API from booting,
      // and amqp-connection-manager reconnects on its own.
      new Logger('Bootstrap').warn(
        `Event bus consumer not started: ${(err as Error).message}`,
      );
    }
  }

  // Init here rather than inside `listen`, so the scheduled jobs are mounted and
  // countable before this process takes traffic.
  //
  // This one fails CLOSED where the guards above fail open, because a cron
  // collision is deterministic and carried by the build: no restart changes the
  // answer, and serving anyway buys a live API with a sweep that never runs. Do
  // not downgrade it to a warning to get a red boot green.
  await app.init();
  assertEveryCronRegistered(app);

  await app.listen(process.env.PORT ?? 3000);
}
void bootstrap();
