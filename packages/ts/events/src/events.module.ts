import {
  type DynamicModule,
  type InjectionToken,
  Module,
} from "@nestjs/common";
import {
  type ClientProxy,
  ClientProxyFactory,
  Transport,
} from "@nestjs/microservices";
import { CommandsPublisher } from "./commands-publisher";
import {
  COMMANDS_CLIENT,
  COMMANDS_EXCHANGE,
  EVENTS_CLIENT,
  REALTIME_EXCHANGE,
} from "./contracts";
import { EventsPublisher } from "./events-publisher";

/** Build the realtime publisher's RMQ client, or `null` when no broker is set. */
function makeClient(url?: string | null): ClientProxy | null {
  const u = url?.trim();
  if (!u) return null;
  return ClientProxyFactory.create({
    transport: Transport.RMQ,
    options: {
      urls: [u],
      exchange: REALTIME_EXCHANGE,
      exchangeType: "topic",
      wildcards: true,
    },
  });
}

/**
 * Build the durable publisher's RMQ client, or `null` when no broker is set.
 *
 * `persistent: true` is the half of "durable" that lives on the PUBLISHER. A
 * durable queue survives a broker restart; the messages sitting in it do not,
 * unless each was published persistent. It is both halves or it is neither, and
 * the missing half is invisible until the one restart that mattered.
 */
function makeCommandsClient(url?: string | null): ClientProxy | null {
  const u = url?.trim();
  if (!u) return null;
  return ClientProxyFactory.create({
    transport: Transport.RMQ,
    options: {
      urls: [u],
      exchange: COMMANDS_EXCHANGE,
      exchangeType: "topic",
      wildcards: true,
      persistent: true,
    },
  });
}

/**
 * The broker URL, resolved once however many clients are built from it. Private
 * to this module: a caller's `useFactory` may read config, log, or await, and
 * running it once per client would make "how many exchanges does this package
 * publish to" observable from outside — a detail no caller should have to know.
 */
const RESOLVED_BROKER_URL = Symbol("PENDI_EVENTS_BROKER_URL");

interface ForRootAsyncOptions {
  inject?: InjectionToken[];
  // Heterogeneous DI args known only to the caller — Nest types these `any[]`
  // too; a stricter `unknown[]` rejects a typed `(c: ConfigService) => …`.
  useFactory: (
    // biome-ignore lint/suspicious/noExplicitAny: variadic DI factory args
    ...args: any[]
  ) => { url?: string | null } | Promise<{ url?: string | null }>;
}

/**
 * Provides the {@link EventsPublisher} app-wide (global). Register once per app.
 *
 * Prefer `forRootAsync` so the broker URL is resolved from the app's own
 * `ConfigService` at DI time — AFTER `.env` has loaded (a static `process.env`
 * read at import time would race the config load):
 *
 *   EventsModule.forRootAsync({
 *     inject: [ConfigService],
 *     useFactory: (c: ConfigService) => ({ url: c.get('RABBITMQ_URL') }),
 *   })
 *
 * With a URL it wires TWO RabbitMQ `ClientProxy`s — one bound to the realtime
 * topic exchange ({@link EventsPublisher}, the publisher side of the fan-out),
 * one to the durable commands exchange ({@link CommandsPublisher}) — because a
 * client speaks to exactly one exchange and the two tiers want opposite
 * guarantees. Without a URL both are `null` and every publish no-ops: the app
 * runs fine with no broker, just without live cross-process cues and without
 * proactive nudges. `@pendi/events` stays decoupled from `@nestjs/config`: the
 * caller supplies the factory + injectables.
 *
 * Every app registering this module gets both publishers, so one that only ever
 * emits realtime cues (the admin API) holds an idle second connection. That is
 * the accepted price of the module staying ONE registration with one URL — the
 * alternative is a per-tier flag that every future app has to get right, to save
 * a connection RabbitMQ charges nothing for.
 */
// A NestJS dynamic module must be a class with static factory methods (the same
// shape as Nest's own ClientsModule / ConfigModule) — not a plain function.
@Module({})
// biome-ignore lint/complexity/noStaticOnlyClass: NestJS dynamic module
export class EventsModule {
  static forRoot(opts: { url?: string | null }): DynamicModule {
    return {
      module: EventsModule,
      global: true,
      providers: [
        { provide: EVENTS_CLIENT, useValue: makeClient(opts.url) },
        { provide: COMMANDS_CLIENT, useValue: makeCommandsClient(opts.url) },
        EventsPublisher,
        CommandsPublisher,
      ],
      exports: [EventsPublisher, CommandsPublisher],
    };
  }

  static forRootAsync(opts: ForRootAsyncOptions): DynamicModule {
    return {
      module: EventsModule,
      global: true,
      providers: [
        {
          provide: RESOLVED_BROKER_URL,
          inject: opts.inject ?? [],
          // biome-ignore lint/suspicious/noExplicitAny: variadic DI factory args
          useFactory: async (...args: any[]): Promise<string | null> => {
            const { url } = await opts.useFactory(...args);
            return url ?? null;
          },
        },
        {
          provide: EVENTS_CLIENT,
          inject: [RESOLVED_BROKER_URL],
          useFactory: (url: string | null): ClientProxy | null =>
            makeClient(url),
        },
        {
          provide: COMMANDS_CLIENT,
          inject: [RESOLVED_BROKER_URL],
          useFactory: (url: string | null): ClientProxy | null =>
            makeCommandsClient(url),
        },
        EventsPublisher,
        CommandsPublisher,
      ],
      exports: [EventsPublisher, CommandsPublisher],
    };
  }
}
