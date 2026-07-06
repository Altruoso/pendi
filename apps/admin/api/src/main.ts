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

  // Lock CORS to an explicit allowlist of admin-web origin(s) — never a wildcard,
  // since credentials are allowed (a wildcard + credentials would let any origin
  // make credentialed requests to a god-mode API). ADMIN_CORS_ORIGIN is a
  // comma-separated list; defaults to the dev admin-web origin when unset.
  const origins = (process.env.ADMIN_CORS_ORIGIN ?? 'http://localhost:5174')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.enableCors({ origin: origins, credentials: true });

  // Everything lives under /admin/api so it can share a domain behind a reverse
  // proxy without colliding with the user-facing API's /api.
  app.setGlobalPrefix('admin/api');

  // Translate SIGTERM/SIGINT into Nest lifecycle hooks so DB connections close
  // cleanly on container stop (see DbService / AdminAuthModule onModuleDestroy).
  app.enableShutdownHooks();

  // Consume admin-facing cues off the RabbitMQ bus (a transient, per-instance
  // queue bound to the topic exchange → `realtime.admin.#`) and fan them to the
  // admin dashboard's SSE. Only when a broker is configured.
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
