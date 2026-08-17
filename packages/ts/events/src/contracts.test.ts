import { ChatPlatformKind, PushNotificationData } from "@pendi/types";
import { describe, expect, it } from "vitest";
import {
  commandConsumerOptions,
  realtimeConsumerOptions,
} from "./consumer-options";
import {
  CHAT_NUDGE_TTL_MS,
  chatNudgeKey,
  chatNudgeQueue,
  REALTIME_ADMIN_BINDING,
  REALTIME_USER_BINDING,
  toChatNudgeData,
} from "./contracts";

/** Every field a push payload can carry, populated with a value that names
 *  itself — so a leak is legible in a failure message rather than a `true`. */
const FULL_PUSH = PushNotificationData.parse({
  kind: "message",
  conversationId: "LEAK-conversation",
  circleId: "LEAK-circle",
  actorId: "LEAK-actor-a-pendi-user-id",
  storyId: "LEAK-story",
  projectId: "LEAK-project",
  entityId: "keep-entity",
  date: "2026-08-12",
  collapseKey: "LEAK-collapse",
});

describe("toChatNudgeData — the narrowing is a runtime boundary", () => {
  it("carries only the four fields a chat adapter needs", () => {
    // Exact keys, not a superset: the whole point is what is ABSENT.
    expect(Object.keys(toChatNudgeData(FULL_PUSH)).sort()).toEqual([
      "collapseTag",
      "date",
      "entityId",
      "kind",
    ]);
  });

  it("lets no dropped VALUE reach the wire under any name", () => {
    // Stronger than checking key names, which a rename would slip past: no
    // string that was in the push payload and is not allowed may appear
    // anywhere in the serialized output.
    const wire = JSON.stringify(toChatNudgeData(FULL_PUSH));
    expect(wire).not.toContain("LEAK");
    expect(wire).toContain("keep-entity");
  });

  it("names every push field it drops, so a NEW one is a decision", () => {
    // Derived from the schema rather than restated. A field added to
    // `PushNotificationData` lands here as a failure, which is the only way the
    // narrowing survives a payload that keeps growing — the alternative is a
    // future `recipientId` quietly inheriting a place on this wire.
    const known = new Set(Object.keys(PushNotificationData.shape));
    const kept = new Set(["kind", "entityId", "date", "collapseKey"]);
    expect([...known].filter((k) => !kept.has(k)).sort()).toEqual([
      "actorId",
      "circleId",
      "conversationId",
      "projectId",
      "storyId",
    ]);
  });

  it("defeats the assignment that type-checks and leaks", () => {
    // `PushNotificationData` structurally satisfies `ChatNudgeData`, so this is
    // what a caller writes when they believe the type is the guard. The seal is
    // what makes it harmless.
    const smuggled = toChatNudgeData(FULL_PUSH as never);
    expect(smuggled).not.toHaveProperty("actorId");
    expect(smuggled).not.toHaveProperty("conversationId");
  });

  it("omits absent fields rather than sending explicit undefined", () => {
    const bare = toChatNudgeData(PushNotificationData.parse({ kind: "story" }));
    expect(bare).toEqual({ kind: "story" });
  });
});

describe("collapseTag — dedupe without the identifier", () => {
  const tagOf = (collapseKey: string) =>
    toChatNudgeData(
      PushNotificationData.parse({ kind: "message", collapseKey }),
    ).collapseTag;

  it("hides the two collapse keys that really do carry ids", () => {
    // Not hypothetical: `messages.service.ts` sets `collapseKey` to the raw
    // conversation id, and one tracker-comparison key interpolates an actorId.
    // Narrowing `data` while forwarding these verbatim would have been theatre.
    const conversation = "conv-7f3a91";
    const comparison = "comparison-joined-cmp-1-u-2";
    expect(tagOf(conversation)).not.toContain(conversation);
    expect(tagOf(comparison)).not.toContain("u-2");
    expect(tagOf(comparison)).not.toContain("cmp-1");
  });

  it("compares equal for the same notice and differs for another", () => {
    // Equality is the ONLY thing any consumer asks of a collapse key, so this
    // is the whole of what the digest has to preserve.
    expect(tagOf("plan-block:2026-08-12:b1")).toBe(
      tagOf("plan-block:2026-08-12:b1"),
    );
    expect(tagOf("plan-block:2026-08-12:b1")).not.toBe(
      tagOf("plan-block:2026-08-12:b2"),
    );
  });

  it("survives a second sealing, so re-sealing on the way out is safe", () => {
    // `CommandsPublisher` seals again at the wire. If that dropped the tag,
    // every redelivery would arrive undeduplicable.
    const once = toChatNudgeData(FULL_PUSH);
    expect(toChatNudgeData(once)).toEqual(once);
  });
});

describe("routing keys and the queue", () => {
  it("keeps every platform's key to three dot-free words", () => {
    // The no-wildcard argument rests on this, and nothing enforces it in the
    // enum: a value like `ms.teams` would split one key into two words and stop
    // matching the binding its consumer wrote, silently.
    for (const platform of ChatPlatformKind.options) {
      expect(chatNudgeKey(platform).split(".")).toHaveLength(3);
      expect(chatNudgeQueue(platform).split(".")).toHaveLength(4);
    }
  });

  it("cannot be caught by either realtime binding", () => {
    // Both tiers share a broker; a nudge that matched `realtime.#` would be
    // fanned to every API replica's SSE hub instead of one adapter.
    const toRegExp = (binding: string) =>
      new RegExp(`^${binding.replace(/\./g, "\\.").replace(/#/g, ".*")}$`);
    for (const platform of ChatPlatformKind.options) {
      expect(toRegExp(REALTIME_USER_BINDING).test(chatNudgeKey(platform))).toBe(
        false,
      );
      expect(
        toRegExp(REALTIME_ADMIN_BINDING).test(chatNudgeKey(platform)),
      ).toBe(false);
    }
  });

  it("bounds the durable queue's retention", () => {
    // A durable queue with no TTL is an unbounded on-disk record of somebody's
    // notification copy. Ten minutes cannot outlive the shortest notice a nudge
    // carries ("starts in ten minutes"), which is the argument for the number.
    expect(CHAT_NUDGE_TTL_MS).toBe(600_000);
    const opts = commandConsumerOptions(
      "amqp://x",
      chatNudgeQueue("discord"),
      CHAT_NUDGE_TTL_MS,
    );
    expect(opts.options?.queueOptions).toEqual({
      durable: true,
      messageTtl: CHAT_NUDGE_TTL_MS,
    });
    // Manual ack, or a redelivery after a crash is a nudge nobody ever gets.
    expect(opts.options?.noAck).toBe(false);
  });

  it("leaves the in-flight bound to the caller, and says so", () => {
    // The docblock on `commandConsumerOptions` turns on this absence. With no
    // `prefetchCount`, Nest applies RQM_DEFAULT_PREFETCH_COUNT = 0, which AMQP
    // reads as UNLIMITED — so a consumer that forgets to ack keeps receiving,
    // and the "window fills, delivery stops" symptom belongs only to a caller
    // that layered a bound on top (today `apps/discord/bot/src/main.ts`).
    // Setting one here would make that doc false for every caller at once,
    // which is what this pins.
    const opts = commandConsumerOptions(
      "amqp://x",
      chatNudgeQueue("discord"),
      CHAT_NUDGE_TTL_MS,
    );
    expect(opts.options).not.toHaveProperty("prefetchCount");
    // The realtime tier is `noAck`, so nothing there is ever held unacknowledged
    // and a bound would only throttle best-effort cues.
    expect(realtimeConsumerOptions("amqp://x", "p").options).not.toHaveProperty(
      "prefetchCount",
    );
  });
});
