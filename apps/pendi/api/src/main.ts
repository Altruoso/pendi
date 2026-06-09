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
  // different origin. CORS_ORIGIN is a comma-separated allowlist; defaults to any
  // origin in development.
  const origins = process.env.CORS_ORIGIN?.split(',').map((o) => o.trim());
  app.enableCors({ origin: origins ?? true, credentials: true });

  // Mount Better Auth on the raw Express instance. Express 5 requires a NAMED
  // wildcard (`*splat`), so the catch-all under /api/auth is `/api/auth/*splat`.
  const auth = app.get<AuthInstance>(BETTER_AUTH);
  app.use('/api/auth/*splat', toNodeHandler(auth));

  // Now parse JSON for every other route (Nest controllers).
  app.use(express.json());

  await app.listen(process.env.PORT ?? 3000);
}
void bootstrap();
