import type { Provider } from "@nestjs/common";
import { ClientProxyFactory } from "@nestjs/microservices";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandsPublisher } from "./commands-publisher";
import {
  COMMANDS_CLIENT,
  COMMANDS_EXCHANGE,
  EVENTS_CLIENT,
  REALTIME_EXCHANGE,
  chatNudgeKey,
} from "./contracts";
import { EventsModule } from "./events.module";
import { EventsPublisher } from "./events-publisher";

/**
 * The wiring, defended here rather than by a boot.
 *
 * Nothing about a dynamic module is visible to `tsc`: which tokens exist, how
 * many clients they build, and which exchange each is pointed at are facts about
 * an object literal assembled at runtime. Two apps register this module, so a
 * mistake in it is a mistake in both, and the failure mode of the durable half
 * is silence — a nudge published onto the wrong exchange is discarded by
 * RabbitMQ without an error anywhere.
 *
 * The clients are never dialled: `ClientProxyFactory.create` does not connect,
 * and here it is stubbed anyway. What is under test is the CONFIGURATION handed
 * to it.
 */

const URL = "amqp://pendi:pw@rabbitmq:5672";

/** The options every `ClientProxyFactory.create` call was made with. */
function captureClientOptions(): { calls: () => Record<string, unknown>[] } {
  const spy = vi
    .spyOn(ClientProxyFactory, "create")
    .mockImplementation(() => ({ id: "stub-client" }) as never);
  return {
    calls: () =>
      spy.mock.calls.map(
        (c) => (c[0] as { options?: Record<string, unknown> }).options ?? {},
      ),
  };
}

const providersOf = (mod: { providers?: Provider[] }): Provider[] =>
  mod.providers ?? [];

function providerFor(mod: { providers?: Provider[] }, token: unknown) {
  return providersOf(mod).find(
    (p): p is Extract<Provider, { provide: unknown }> =>
      typeof p === "object" && "provide" in p && p.provide === token,
  );
}

/**
 * Resolve a token the way Nest would, INCLUDING the part that matters here:
 * a provider is a singleton, so its factory runs once per module however many
 * dependents ask for it. The memo is not a shortcut, it is the semantics — and
 * it is half of why the caller's factory runs once. The other half is topology,
 * pinned separately below: there is exactly ONE provider that calls it.
 */
async function resolve(
  mod: { providers?: Provider[] },
  token: unknown,
  memo = new Map<unknown, Promise<unknown>>(),
): Promise<unknown> {
  const cached = memo.get(token);
  if (cached) return cached;
  const p = providerFor(mod, token);
  if (!p) throw new Error(`no provider for ${String(token)}`);
  const value = (async () => {
    if ("useValue" in p) return p.useValue;
    if ("useFactory" in p) {
      const deps = await Promise.all(
        (p.inject ?? []).map((d) => resolve(mod, d, memo)),
      );
      return p.useFactory(...deps);
    }
    throw new Error("unsupported provider shape");
  })();
  memo.set(token, value);
  return value;
}

/** The tokens a factory-provider declares as dependencies. */
function injectsOf(mod: { providers?: Provider[] }, token: unknown): unknown[] {
  const p = providerFor(mod, token);
  return p && "useFactory" in p ? (p.inject ?? []) : [];
}

afterEach(() => vi.restoreAllMocks());

describe("EventsModule.forRoot", () => {
  it("builds two clients, one per exchange, and they are distinct", () => {
    const cap = captureClientOptions();
    EventsModule.forRoot({ url: URL });
    const exchanges = cap.calls().map((o) => o.exchange);
    expect(exchanges).toEqual([REALTIME_EXCHANGE, COMMANDS_EXCHANGE]);
    expect(new Set(exchanges).size).toBe(2);
  });

  it("marks messages persistent on the durable tier ONLY", () => {
    // A durable queue survives a broker restart; the messages in it do not
    // unless published persistent. The realtime tier must NOT pay for that —
    // its cues are best-effort by design.
    const cap = captureClientOptions();
    EventsModule.forRoot({ url: URL });
    const [realtime, commands] = cap.calls();
    expect(realtime.persistent).toBeUndefined();
    expect(commands.persistent).toBe(true);
    // Both publish onto topic exchanges with the routing key as the pattern.
    for (const o of cap.calls()) {
      expect(o.exchangeType).toBe("topic");
      expect(o.wildcards).toBe(true);
    }
  });

  it("builds nothing without a broker, including for a blank string", () => {
    // Compose interpolates an unset variable to "", so "the key is present" is
    // never the question worth asking.
    for (const url of [null, undefined, "", "   "]) {
      const cap = captureClientOptions();
      const mod = EventsModule.forRoot({ url });
      expect(cap.calls()).toHaveLength(0);
      expect(providerFor(mod, EVENTS_CLIENT)).toMatchObject({
        useValue: null,
      });
      expect(providerFor(mod, COMMANDS_CLIENT)).toMatchObject({
        useValue: null,
      });
      vi.restoreAllMocks();
    }
  });

  it("provides and exports both publishers, globally", () => {
    const mod = EventsModule.forRoot({ url: null });
    expect(providersOf(mod)).toContain(EventsPublisher);
    expect(providersOf(mod)).toContain(CommandsPublisher);
    expect(mod.exports).toEqual([EventsPublisher, CommandsPublisher]);
    expect(mod.global).toBe(true);
  });
});

describe("EventsModule.forRootAsync", () => {
  it("runs the caller's factory exactly once for both clients", async () => {
    // A caller's factory may read config, log, or await. Building two clients
    // must not make "how many exchanges does this package use" observable from
    // outside it.
    const cap = captureClientOptions();
    const useFactory = vi.fn(() => ({ url: URL }));
    const mod = EventsModule.forRootAsync({ useFactory });

    const memo = new Map<unknown, Promise<unknown>>();
    await resolve(mod, EVENTS_CLIENT, memo);
    await resolve(mod, COMMANDS_CLIENT, memo);

    expect(useFactory).toHaveBeenCalledTimes(1);
    expect(cap.calls().map((o) => o.exchange)).toEqual([
      REALTIME_EXCHANGE,
      COMMANDS_EXCHANGE,
    ]);
  });

  it("gets that from ONE shared provider, not from luck", async () => {
    // The topology half of the guarantee, independent of any model of Nest's
    // injector: both clients depend on the same single token, and that token is
    // the only provider carrying the caller's `inject` list. Two providers each
    // calling `opts.useFactory` would pass the count test above under a
    // memoising injector and still run it twice the day one of them moved.
    const marker = Symbol("caller-dep");
    const mod = EventsModule.forRootAsync({
      inject: [marker],
      useFactory: () => ({ url: URL }),
    });

    const [eventsDep, ...eventsRest] = injectsOf(mod, EVENTS_CLIENT);
    const [commandsDep, ...commandsRest] = injectsOf(mod, COMMANDS_CLIENT);
    expect(eventsRest).toHaveLength(0);
    expect(commandsRest).toHaveLength(0);
    expect(eventsDep).toBe(commandsDep);

    const callers = providersOf(mod).filter(
      (p) =>
        typeof p === "object" &&
        "inject" in p &&
        (p.inject ?? []).includes(marker),
    );
    expect(callers).toHaveLength(1);
    expect(providerFor(mod, eventsDep)).toBe(callers[0]);
  });

  it("no-ops both tiers when the factory yields no url", async () => {
    const cap = captureClientOptions();
    const mod = EventsModule.forRootAsync({ useFactory: () => ({}) });
    expect(await resolve(mod, EVENTS_CLIENT)).toBeNull();
    expect(await resolve(mod, COMMANDS_CLIENT)).toBeNull();
    expect(cap.calls()).toHaveLength(0);
  });
});

describe("CommandsPublisher", () => {
  it("degrades to nothing at all with no broker", async () => {
    // The whole feature has to be optional: a deployment with no bus runs, and
    // simply has nobody to nudge.
    const publisher = new CommandsPublisher(null);
    expect(() =>
      publisher.sendChatNudge({
        platform: "discord",
        platformUserId: "1",
        title: "t",
        body: "b",
        data: { kind: "planBlock" },
      }),
    ).not.toThrow();
    await expect(publisher.onApplicationBootstrap()).resolves.toBeUndefined();
    await expect(publisher.onApplicationShutdown()).resolves.toBeUndefined();
  });

  it("publishes on the platform's key, sealed against a leaky payload", () => {
    // The caller here did what the type system permits: handed over a full push
    // bag. Sealing at the wire is what makes that harmless.
    const emit = vi.fn(() => ({ subscribe: vi.fn() }));
    const publisher = new CommandsPublisher({ emit } as never);
    publisher.sendChatNudge({
      platform: "discord",
      platformUserId: "1",
      title: "Deep Work",
      body: "starts in 10 minutes",
      data: {
        kind: "message",
        actorId: "u-2",
        conversationId: "conv-7",
        entityId: "b-1",
      } as never,
    });

    expect(emit).toHaveBeenCalledTimes(1);
    const [key, payload] = emit.mock.calls[0] as unknown as [string, unknown];
    expect(key).toBe(chatNudgeKey("discord"));
    expect(JSON.stringify(payload)).not.toContain("u-2");
    expect(JSON.stringify(payload)).not.toContain("conv-7");
    expect(payload).toMatchObject({
      data: { kind: "message", entityId: "b-1" },
    });
  });

  it("never throws a bus failure into the work that decided to nudge", () => {
    const publisher = new CommandsPublisher({
      emit: () => {
        throw new Error("broker gone");
      },
    } as never);
    expect(() =>
      publisher.sendChatNudge({
        platform: "discord",
        platformUserId: "1",
        title: "t",
        body: "b",
        data: { kind: "reminder" },
      }),
    ).not.toThrow();
  });
});
