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
 * How many nudges the broker may hand over before this process acknowledges one.
 *
 * Ten, which is deliberately small. Nest's default is 0 — UNLIMITED — and what
 * that costs is not rate limiting: discord.js already serialises requests per
 * bucket, and `POST /users/@me/channels` has no major parameter, so concurrent
 * `createDM` calls queue inside the library whatever this number says. The bound
 * buys three other things:
 *
 * - **A visible failure.** A consumer that stops acknowledging stops receiving
 *   once the window fills. Under the unlimited default it never stops at all,
 *   and unacknowledged messages instead age out against the queue's TTL with no
 *   threshold anyone can watch.
 * - **A bounded redelivery.** A crash re-delivers only what was in flight.
 * - **A bounded interleave.** At most this many deliveries are inside
 *   `NudgeService.deliver` together, which is what the collapse claim there is
 *   defending against.
 *
 * The cost, worth knowing: discord.js retries a 429 without counting it against
 * its retry budget, so ten handlers parked on a rate limit hold the window shut
 * for as long as Discord keeps saying "later". That is self-healing, and the
 * nudges waiting behind them expire against a ten-minute TTL that this design
 * already treats as the correct outcome for a nudge nobody could deliver in time.
 */
const NUDGE_PREFETCH = 10;

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // No global prefix and no CORS: this process serves exactly one route, to an
  // orchestrator on the same network. Everything else it does, it does as a
  // CLIENT — to Discord over a websocket, to Pendi over HTTP.

  // Translate SIGTERM/SIGINT into Nest lifecycle hooks so the gateway socket is
  // closed on container stop rather than abandoned (see DiscordClientProvider).
  app.enableShutdownHooks();

  // Two consumers on one broker, and they are not interchangeable.
  //
  // The FIRST is realtime cues (a transient, per-instance queue bound to
  // `realtime.user.#`), so a focus card drawn here follows a timer paused on
  // somebody's phone. Every replica gets its own queue and its own copy.
  //
  // The SECOND is nudges — Pendi speaking first — on the durable tier: one
  // shared queue per platform, manual ack, a ten-minute TTL. Shared is the whole
  // point, because three replicas on the transient tier would send three DMs.
  // See nudge/nudge-consumer.controller.ts.
  //
  // Both only when a broker is configured; without one the bot answers commands
  // exactly as before, the card is simply as fresh as the last press, and no
  // nudge is delivered because none is published either.
  //
  // **Nest binds EVERY `@EventPattern` in the app onto EVERY microservice**, so
  // these two queues are cross-bound: the durable nudge queue also carries
  // `realtime.user.#`, and the transient realtime queue also carries
  // `chat.nudge.discord`. Nothing publishes across the tiers today, so it is
  // unreachable — but the second half is the dangerous one, because a nudge
  // arriving on the REALTIME queue would run the nudge handler against a
  // `noAck: true` channel and call `ack()` on it, which is PRECONDITION_FAILED
  // and closes the channel. Anyone adding a routing key to either tier needs to
  // know they are adding it to both. (The ack is wrapped, so the throw is logged
  // rather than fatal — but the channel is gone either way.)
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
        // `prefetchCount` on top of the shared options, because how many DMs
        // this process will have in flight at once is the ADAPTER's business,
        // not the contract's. Nest's default is 0 — unlimited — which means an
        // un-acked consumer never stops receiving and a backlog is handed over
        // all at once. A bound makes the failure mode the documented one (the
        // window fills and delivery stops), caps concurrent Discord calls so a
        // burst cannot become a rate-limit spiral, and bounds how many nudges a
        // crash can redeliver. It is also what makes the collapse claim in
        // `NudgeService` finite: at most this many deliveries interleave.
        {
          ...nudges,
          options: { ...nudges.options, prefetchCount: NUDGE_PREFETCH },
        },
        { inheritAppConfig: true },
      );
      await app.startAllMicroservices();
    } catch (err) {
      // Best-effort: a broker hiccup must never keep the bot from answering
      // commands. amqp-connection-manager reconnects on its own.
      //
      // One catch for both, deliberately. `startAllMicroservices` starts them
      // together, so there is no state where one is running and the other threw
      // — and a bot that can answer but not be spoken through is still a working
      // bot, which is the property this whole block exists to protect.
      new Logger('Bootstrap').warn(
        `Event bus consumers not started: ${(err as Error).message}`,
      );
    }
  }

  // ── The port first, THEN Discord ──────────────────────────────────────────
  //
  // This order is load-bearing, and the reason is what happens to somebody
  // mid-command when it is reversed. Logging in used to be an
  // `onApplicationBootstrap` hook, which Nest runs inside `app.init()` — before
  // the bind. A process that was seconds from dying on `EADDRINUSE` therefore
  // opened a gateway session first, Discord routed real interactions to it, and
  // it deferred one and then exited. Nobody ever answered it, so "Pendi is
  // thinking…" sat there until Discord expired it fifteen minutes later.
  //
  // So the socket is claimed while this process is still incapable of accepting
  // an interaction, and only a process that owns its port goes on to ask for
  // work. `claimPort` waits out a predecessor still shutting down (see the file
  // for why the overlap exists at all); anything else, or a port genuinely held
  // by somebody else, still throws with the original error on it.
  //
  // Through the config, not off `process.env`: `app.listen` takes a port OR a
  // named pipe, so a malformed `DISCORD_BOT_PORT` passed raw is not rejected —
  // it is opened as a unix socket called "abc", and the health check then fails
  // against a process that looks like it started fine.
  const port = app.get(DiscordBotConfig).port();
  const log = new Logger('Bootstrap');
  await claimPort(() => app.listen(port), {
    onBusy: (left) =>
      log.warn(`Port ${port} is still held — retrying (${left} left)`),
  });

  await app.get(DiscordClientProvider).connect();
}
void bootstrap();
