import { hostname } from "node:os";
import { type RmqOptions, Transport } from "@nestjs/microservices";
import { COMMANDS_EXCHANGE, REALTIME_EXCHANGE } from "./contracts";

/**
 * Microservice options for a LIVE-UI consumer, passed to `connectMicroservice`.
 *
 * Each instance gets its OWN transient, auto-deleting queue (name =
 * `<prefix>.<host>.<pid>`) bound to the shared realtime topic exchange — so
 * every instance receives every matching event and fans it out to its local SSE
 * sockets, instead of competing for one shared queue (which would let only one
 * instance's clients see an update). Non-durable + `noAck`: these are best-effort
 * refresh cues, not work to be guaranteed. The queue's binding keys come from the
 * consumer's `@EventPattern(...)` decorators (topic wildcards, `wildcards: true`).
 */
export function realtimeConsumerOptions(
  url: string,
  queuePrefix: string,
): RmqOptions {
  return {
    transport: Transport.RMQ,
    options: {
      urls: [url],
      exchange: REALTIME_EXCHANGE,
      exchangeType: "topic",
      wildcards: true,
      queue: `${queuePrefix}.${hostname()}.${process.pid}`,
      queueOptions: { durable: false, autoDelete: true },
      noAck: true,
    },
  };
}

/**
 * Microservice options for a RELIABLE-COMMAND consumer — today, a chat-platform
 * adapter taking its own nudges (`chatNudgeQueue(platform)`). A DURABLE, named
 * queue (shared across instances = competing consumers, process-once) with
 * manual ack (`noAck: false`) so an unacked message is redelivered after a
 * crash.
 *
 * **Manual ack is the caller's obligation, and forgetting it does not fail
 * loudly.** A handler that never acks leaves messages unacknowledged until the
 * channel's prefetch window fills, after which the queue simply stops delivering
 * to that consumer — a bot that handled a few nudges and then went quiet with no
 * error anywhere. Every `@EventPattern` bound through these options must ack (or
 * nack) its message off the `RmqContext`, including on the paths where it
 * decided to do nothing.
 *
 * `messageTtlMs` has no default, deliberately. A durable queue with no TTL is an
 * unbounded on-disk record of whatever its messages contain, and "nobody chose"
 * is how it gets one — so every caller states how long its work stays worth
 * doing. For nudges that is {@link CHAT_NUDGE_TTL_MS}, which argues the number.
 *
 * **Queue arguments are immutable once declared.** RabbitMQ answers a redeclare
 * with different arguments with `PRECONDITION_FAILED` and closes the channel, so
 * changing the TTL of a queue that already exists means deleting it first. It
 * costs whatever was waiting in it, which for a nudge is nothing worth keeping.
 */
export function commandConsumerOptions(
  url: string,
  queue: string,
  messageTtlMs: number,
): RmqOptions {
  return {
    transport: Transport.RMQ,
    options: {
      urls: [url],
      exchange: COMMANDS_EXCHANGE,
      exchangeType: "topic",
      wildcards: true,
      queue,
      queueOptions: { durable: true, messageTtl: messageTtlMs },
      noAck: false,
    },
  };
}
