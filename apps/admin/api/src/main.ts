import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Lock CORS to the admin web origin(s). ADMIN_CORS_ORIGIN is a comma-separated
  // allowlist; falls back to any origin only in dev (when unset).
  const origins = (process.env.ADMIN_CORS_ORIGIN ?? process.env.ADMIN_WEB_URL)
    ?.split(',')
    .map((o) => o.trim());
  app.enableCors({ origin: origins ?? true, credentials: true });

  // Everything lives under /admin/api so it can share a domain behind a reverse
  // proxy without colliding with the user-facing API's /api.
  app.setGlobalPrefix('admin/api');

  await app.listen(process.env.ADMIN_API_PORT ?? 3001);
}
void bootstrap();
