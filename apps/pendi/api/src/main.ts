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
  // bodyParser:false so we can mount Better Auth's handler BEFORE express.json()
  // (it needs the raw request body); we re-enable JSON parsing right after.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });

  // Allow the web/native clients (and self-hosted setups) to call the API from a
  // different origin. In production CORS_ORIGIN is a comma-separated allowlist; in
  // development we reflect any origin so the rotating Cloudflare dev-tunnel
  // hostname (and arbitrary LAN/emulator origins) work without re-pinning the list.
  const isProd = process.env.NODE_ENV === 'production';
  const origins = process.env.CORS_ORIGIN?.split(',').map((o) => o.trim());
  app.enableCors({
    origin: isProd ? (origins ?? true) : true,
    credentials: true,
    // Better Auth returns the session token in this response header (bearer mode);
    // the native app reads it via the WebView fetch, which (unlike the Rust http
    // plugin) is subject to CORS — so it must be explicitly exposed or the client
    // can't capture the token and login silently fails to establish a session.
    exposedHeaders: ['set-auth-token'],
  });

  // Serve the whole API under /api so it can share a domain with the web app
  // (app.pendi.io/* → app, app.pendi.io/api/* → API). Better Auth is already
  // mounted at /api/auth below, so every route lives under one prefix. Clients
  // point their base URL at `<origin>/api`.
  app.setGlobalPrefix('api');

  // Mount Better Auth on the raw Express instance as a ROUTE (`app.all`), not
  // mounted middleware (`app.use`). With `use`, Express folds the matched path
  // into `req.baseUrl` and better-call drops the query string (breaking e.g.
  // reset-password's `callbackURL`); `all` keeps `originalUrl` intact. Express 5
  // requires a NAMED wildcard, hence `/api/auth/*splat`.
  const auth = app.get<AuthInstance>(BETTER_AUTH);
  const expressApp = app.getHttpAdapter().getInstance();

  // One subscription per user (money-safety): reject a checkout when the caller
  // ALREADY has an active PAYING subscription, before Better Auth's Dodo checkout
  // handler can mint a second one. Scoped to the two checkout endpoints;
  // everything else falls straight through to the handler below. Only mounted
  // when billing is configured (the checkout endpoints only exist then, so an
  // open-access deploy correctly 404s instead of a misleading 409). Gates on a
  // paying source (not `isAiEntitled`) so a comp/promo user can still buy a plan,
  // and reads fresh so a silent expiry can't 409 a re-subscription. Fails OPEN on
  // any guard error — never block a first-time buyer over a transient hiccup; the
  // webhook-side reactive backstop (EntitlementService) is the net for the race.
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
            // Abuse block (chargeback/dispute history, email-keyed so it survives
            // delete→re-signup): deny a NEW subscription outright. A repeat TRIAL
            // by a non-abusive returning customer is allowed through here and
            // handled reactively (no second free trial) by the webhook path.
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

  // Now parse JSON for every other route (Nest controllers).
  app.use(express.json());

  // Translate SIGTERM/SIGINT into Nest lifecycle hooks, as the admin API and
  // the bot already do. Without this the shutdown hooks are dead code: the two
  // bus publishers each hold an AMQP connection they close in
  // `onApplicationShutdown`, and the cache and database close theirs in
  // `onModuleDestroy`, none of which runs when the container is simply stopped.
  // This process is the one that publishes nudges, so it is also the one
  // holding the most connections to abandon.
  app.enableShutdownHooks();

  // Consume realtime cues off the RabbitMQ bus (a transient, per-instance queue
  // bound to the topic exchange → `realtime.user.#` reaches this app's SSE hub).
  // Only when a broker is configured; otherwise the app serves HTTP + local SSE
  // and billing falls back to in-process emits.
  const rabbitUrl = app.get(ConfigService).get<string>('RABBITMQ_URL')?.trim();
  if (rabbitUrl) {
    try {
      app.connectMicroservice<MicroserviceOptions>(
        realtimeConsumerOptions(rabbitUrl, 'pendi.realtime.product'),
        { inheritAppConfig: true },
      );
      await app.startAllMicroservices();
    } catch (err) {
      // The realtime bus is best-effort — a broker hiccup must never keep the
      // HTTP API from booting. amqp-connection-manager reconnects on its own.
      new Logger('Bootstrap').warn(
        `Event bus consumer not started: ${(err as Error).message}`,
      );
    }
  }

  // Run the lifecycle now rather than leaving it to `listen`, so the scheduled
  // jobs are mounted and can be counted before this process accepts traffic. A
  // job that lost its name to another one registers nothing and reports
  // nothing, so this throws out of `bootstrap` and the process exits naming the
  // sites that collided. `listen` sees an initialised app and does not re-run
  // init.
  //
  // The two guards above fail OPEN and this one does not, which is a difference
  // in the CONDITION and not in how much each feature matters. A missing broker
  // or a stumbling session lookup is environmental and momentary: the next
  // request, or the next reconnect, can succeed, so refusing to serve would
  // throw away everything a retry was about to recover. A cron collision is
  // neither — it is deterministic and carried by the build, present on every
  // start of this image and no other, so no restart, wait or reconnect changes
  // the answer and serving anyway buys a live API with a sweep that will never
  // run. Refusing forfeits nothing that waiting would have saved. Do not
  // downgrade this to a warning to get a red boot green; the red boot is the
  // finding.
  await app.init();
  assertEveryCronRegistered(app);

  await app.listen(process.env.PORT ?? 3000);
}
void bootstrap();
