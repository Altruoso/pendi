import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { MicroserviceOptions } from '@nestjs/microservices';
import { NestExpressApplication } from '@nestjs/platform-express';
import { realtimeConsumerOptions } from '@pendi/events';
import { AppModule } from './app.module';
import { DiscordBotConfig } from './config/discord-bot.config';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // No global prefix and no CORS: this process serves exactly one route, to an
  // orchestrator on the same network. Everything else it does, it does as a
  // CLIENT — to Discord over a websocket, to Pendi over HTTP.

  // Translate SIGTERM/SIGINT into Nest lifecycle hooks so the gateway socket is
  // closed on container stop rather than abandoned (see DiscordClientProvider).
  app.enableShutdownHooks();

  // Consume realtime cues off the RabbitMQ bus (a transient, per-instance queue
  // bound to the topic exchange → `realtime.user.#`), so a focus card drawn here
  // follows a timer paused on somebody's phone. Only when a broker is
  // configured; without one the bot works and the card is simply as fresh as
  // the last press.
  const rabbitUrl = app.get(ConfigService).get<string>('RABBITMQ_URL')?.trim();
  if (rabbitUrl) {
    try {
      app.connectMicroservice<MicroserviceOptions>(
        realtimeConsumerOptions(rabbitUrl, 'pendi.realtime.discord-bot'),
        { inheritAppConfig: true },
      );
      await app.startAllMicroservices();
    } catch (err) {
      // Best-effort: a broker hiccup must never keep the bot from answering
      // commands. amqp-connection-manager reconnects on its own.
      new Logger('Bootstrap').warn(
        `Event bus consumer not started: ${(err as Error).message}`,
      );
    }
  }

  // Through the config, not off `process.env`: `app.listen` takes a port OR a
  // named pipe, so a malformed `DISCORD_BOT_PORT` passed raw is not rejected —
  // it is opened as a unix socket called "abc", and the health check then fails
  // against a process that looks like it started fine.
  await app.listen(app.get(DiscordBotConfig).port());
}
void bootstrap();
