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
import { EVENTS_CLIENT, REALTIME_EXCHANGE } from "./contracts";
import { EventsPublisher } from "./events-publisher";

/** Build the publisher-side RMQ client, or `null` when no broker is set. */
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
 * With a URL it wires a RabbitMQ `ClientProxy` bound to the realtime topic
 * exchange (the publisher side of the fan-out). Without one, the client is `null`
 * and every publish no-ops — the app runs fine with no broker, just without live
 * cross-process cues. `@pendi/events` stays decoupled from `@nestjs/config`: the
 * caller supplies the factory + injectables.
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
        EventsPublisher,
      ],
      exports: [EventsPublisher],
    };
  }

  static forRootAsync(opts: ForRootAsyncOptions): DynamicModule {
    return {
      module: EventsModule,
      global: true,
      providers: [
        {
          provide: EVENTS_CLIENT,
          inject: opts.inject ?? [],
          // biome-ignore lint/suspicious/noExplicitAny: variadic DI factory args
          useFactory: async (...args: any[]): Promise<ClientProxy | null> => {
            const { url } = await opts.useFactory(...args);
            return makeClient(url);
          },
        },
        EventsPublisher,
      ],
      exports: [EventsPublisher],
    };
  }
}
