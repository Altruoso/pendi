import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { MicroserviceOptions } from '@nestjs/microservices';
import { NestExpressApplication } from '@nestjs/platform-express';
import {
  CHAT_NUDGE_TTL_MS,
  chatNudgeQueue,
  commandConsumerOptions,
  realtimeConsumerOptions,
} from '@pendi/events';
import { AppModule } from './app.module';
import { claimPort } from './claim-port';
import { DiscordBotConfig } from './config/discord-bot.config';
import { DiscordClientProvider } from './discord/discord-client.provider';

/**
 * How many nudges the broker may hand over before this process acknowledges
 * one. **Nest's default is 0 — UNLIMITED**, and what a bound buys is not rate
 * limiting (discord.js already serialises per bucket) but three other things:
 *
 * - **A visible failure**: a consumer that stops acknowledging stops receiving
 *   once the window fills, rather than never stopping while messages age out
 *   against a TTL nobody watches.
 * - **A bounded redelivery**: a crash re-delivers only what was in flight.
 * - **A bounded interleave**, which is what `NudgeService`'s collapse claim is
 *   defending against.
 *
 * The cost: discord.js retries a 429 without counting it against its retry
 * budget, so ten handlers parked on a rate limit hold the window shut for as
 * long as Discord keeps saying "later".
 */
const NUDGE_PREFETCH = 10;

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // No global prefix and no CORS: this process serves exactly one route, to an
  // orchestrator on the same network. Everything else it does as a CLIENT.

  // Translate SIGTERM/SIGINT into Nest lifecycle hooks so the gateway socket is
  // closed on container stop rather than abandoned (DiscordClientProvider).
  app.enableShutdownHooks();

  // Two consumers on one broker, not interchangeable. Realtime cues take a
  // TRANSIENT per-instance queue, so every replica gets its own copy; nudges
  // take the DURABLE tier — one shared queue per platform, manual ack, a
  // ten-minute TTL — because three replicas on the transient tier would send
  // three DMs. Without a broker the bot answers commands exactly as before.
  //
  // **Nest binds EVERY `@EventPattern` in the app onto EVERY microservice**, so
  // the two queues are cross-bound. Nothing publishes across the tiers today,
  // but a nudge arriving on the REALTIME queue would run the nudge handler
  // against a `noAck: true` channel and call `ack()` on it —
  // PRECONDITION_FAILED, which closes the channel. **Anyone adding a routing
  // key to either tier is adding it to both.**
  const rabbitUrl = app.get(ConfigService).get<string>('RABBITMQ_URL')?.trim();
  if (rabbitUrl) {
    try {
      app.connectMicroservice<MicroserviceOptions>(
        realtimeConsumerOptions(rabbitUrl, 'pendi.realtime.discord-bot'),
        { inheritAppConfig: true },
      );
      const nudges = commandConsumerOptions(
        rabbitUrl,
        chatNudgeQueue('discord'),
        CHAT_NUDGE_TTL_MS,
      );
      app.connectMicroservice<MicroserviceOptions>(
        // `prefetchCount` on top of the shared options: how many DMs this
        // process has in flight is the ADAPTER's business, not the contract's.
        // See {@link NUDGE_PREFETCH} for what the bound buys.
        {
          ...nudges,
          options: { ...nudges.options, prefetchCount: NUDGE_PREFETCH },
        },
        { inheritAppConfig: true },
      );
      await app.startAllMicroservices();
    } catch (err) {
      // Best-effort: a broker hiccup must never keep the bot from answering
      // commands, and amqp-connection-manager reconnects on its own. One catch
      // for both, since `startAllMicroservices` starts them together.
      new Logger('Bootstrap').warn(
        `Event bus consumers not started: ${(err as Error).message}`,
      );
    }
  }

  // **The port first, THEN Discord, and the order is load-bearing.** Logging in
  // from an `onApplicationBootstrap` hook runs inside `app.init()`, before the
  // bind — so a process seconds from dying on `EADDRINUSE` opens a gateway
  // session, Discord routes real interactions to it, and it defers one and
  // exits. Nobody ever answers, so "Pendi is thinking…" sits there until
  // Discord expires it fifteen minutes later. `claimPort` waits out a
  // predecessor still shutting down; anything else still throws.
  //
  // Through the CONFIG, not off `process.env`: `app.listen` takes a port OR a
  // named pipe, so a malformed `DISCORD_BOT_PORT` passed raw is opened as a
  // unix socket called "abc" and the health check fails against a process that
  // looks like it started fine.
  const port = app.get(DiscordBotConfig).port();
  const log = new Logger('Bootstrap');
  await claimPort(() => app.listen(port), {
    onBusy: (left) =>
      log.warn(`Port ${port} is still held — retrying (${left} left)`),
  });

  await app.get(DiscordClientProvider).connect();
}
void bootstrap();
