import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import express from 'express';
import { toNodeHandler } from 'better-auth/node';
import { AppModule } from './app.module';
import { BETTER_AUTH, type AuthInstance } from './auth/better-auth';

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
  expressApp.all('/api/auth/*splat', toNodeHandler(auth));

  // Now parse JSON for every other route (Nest controllers).
  app.use(express.json());

  await app.listen(process.env.PORT ?? 3000);
}
void bootstrap();
