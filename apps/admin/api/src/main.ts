import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import type { MicroserviceOptions } from '@nestjs/microservices';
import { realtimeConsumerOptions } from '@pendi/events';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // An explicit allowlist and NEVER a wildcard: credentials are allowed here, so
  // a wildcard would let any origin make credentialed requests to a god-mode
  // API. `ADMIN_CORS_ORIGIN` is comma-separated.
  const origins = (process.env.ADMIN_CORS_ORIGIN ?? 'http://localhost:5174')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.enableCors({ origin: origins, credentials: true });

  // Under /admin/api so it can share a domain behind a reverse proxy without
  // colliding with the user-facing API's /api.
  app.setGlobalPrefix('admin/api');

  // Turns SIGTERM/SIGINT into Nest lifecycle hooks, so DB connections close
  // cleanly when the container stops.
  app.enableShutdownHooks();

  // A transient PER-INSTANCE queue: every replica needs its own copy of an
  // admin cue, since each one holds different dashboards open.
  const rabbitUrl = app.get(ConfigService).get<string>('RABBITMQ_URL')?.trim();
  if (rabbitUrl) {
    try {
      app.connectMicroservice<MicroserviceOptions>(
        realtimeConsumerOptions(rabbitUrl, 'pendi.realtime.admin'),
        { inheritAppConfig: true },
      );
      await app.startAllMicroservices();
    } catch (err) {
      // Best-effort: a broker hiccup must never keep the admin API from booting.
      new Logger('Bootstrap').warn(
        `Event bus consumer not started: ${(err as Error).message}`,
      );
    }
  }

  await app.listen(process.env.ADMIN_API_PORT ?? 3001);
}
void bootstrap();
