import { describe, expect, it } from "vitest";
import { ChatCard, ChatMessage, ChatStreamEvent, ChatToolUse } from "./index";

// The whole chat-history pipeline hinges on these schemas being additive: an
// old server never sends a `card`, an old stored row never has one, and neither
// path may break when a new card rides along. These tests pin that contract.

describe("ChatStreamEvent protocol compat", () => {
  it("accepts a card-less tool_result frame (old server) with no card key", () => {
    const frame = {
      type: "tool_result",
      name: "moveBlock",
      summary: "Moved Reading to 21:00",
    };

    const parsed = ChatStreamEvent.parse(frame);

    expect(parsed).toEqual(frame);
    // `card` is optional and absent in input → it must not be materialized.
    expect("card" in parsed).toBe(false);
  });

  it("strips an unknown extra key on a tool_result frame (forward compat)", () => {
    const frame = {
      type: "tool_result",
      name: "trackMedia",
      summary: "Tracked Frieren",
      // A field a newer server might add that this client doesn't know yet.
      futureField: { some: "payload" },
    };

    const parsed = ChatStreamEvent.parse(frame);

    // Unknown key is dropped, not fatal.
    expect(parsed).not.toHaveProperty("futureField");
    expect(parsed).toEqual({
      type: "tool_result",
      name: "trackMedia",
      summary: "Tracked Frieren",
    });
  });

  it("round-trips a tool_result carrying a media card (https imageUrl)", () => {
    const mediaCard = {
      kind: "media",
      title: "Frieren: Beyond Journey's End",
      mediaKind: "anime",
      imageUrl: "https://cdn.example.com/frieren.jpg",
      subtitle: "Ep 12 out now",
      entityId: "tm_1",
    };
    const frame = {
      type: "tool_result",
      name: "trackMedia",
      summary: "Now tracking Frieren",
      card: mediaCard,
    };

    const parsed = ChatStreamEvent.parse(frame);

    expect(parsed).toEqual(frame);
    // Narrow the discriminated union so the card survives typed access.
    expect(parsed.type).toBe("tool_result");
    if (parsed.type === "tool_result") {
      expect(parsed.card).toEqual(mediaCard);
    }
  });

  it("round-trips a tool_result carrying an anchor card (with fields)", () => {
    const anchorCard = {
      kind: "anchor",
      anchor: "commitment",
      verb: "created",
      title: "Morning gym",
      fields: [
        { label: "Time", value: "18:00" },
        { label: "Days", value: "Mon, Wed, Fri" },
      ],
      entityId: "c_1",
    };
    const frame = {
      type: "tool_result",
      name: "createCommitment",
      summary: "Added Morning gym",
      card: anchorCard,
    };

    const parsed = ChatStreamEvent.parse(frame);

    expect(parsed).toEqual(frame);
    if (parsed.type === "tool_result") {
      expect(parsed.card).toEqual(anchorCard);
    }
  });

  it("round-trips a tool_result carrying a removed card", () => {
    const removedCard = {
      kind: "removed",
      anchor: "todo",
      title: "Buy milk",
    };
    const frame = {
      type: "tool_result",
      name: "deleteTodo",
      summary: "Removed Buy milk",
      card: removedCard,
    };

    const parsed = ChatStreamEvent.parse(frame);

    expect(parsed).toEqual(frame);
    if (parsed.type === "tool_result") {
      expect(parsed.card).toEqual(removedCard);
    }
  });
});

describe("ChatCard validation", () => {
  it("rejects a non-URL imageUrl on a media card", () => {
    const bad = ChatCard.safeParse({
      kind: "media",
      title: "Some Movie",
      mediaKind: "movie",
      imageUrl: "not a url at all",
    });
    expect(bad.success).toBe(false);

    const good = ChatCard.safeParse({
      kind: "media",
      title: "Some Movie",
      mediaKind: "movie",
      imageUrl: "https://cdn.example.com/poster.jpg",
    });
    expect(good.success).toBe(true);
  });

  it("caps anchor card fields at 12 rows", () => {
    const rows = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        label: `Field ${i}`,
        value: `Value ${i}`,
      }));

    const twelve = ChatCard.safeParse({
      kind: "anchor",
      anchor: "rhythm",
      verb: "updated",
      title: "Wind down",
      fields: rows(12),
    });
    expect(twelve.success).toBe(true);

    const thirteen = ChatCard.safeParse({
      kind: "anchor",
      anchor: "rhythm",
      verb: "updated",
      title: "Wind down",
      fields: rows(13),
    });
    expect(thirteen.success).toBe(false);
  });

  it("defaults anchor fields to an empty array when omitted", () => {
    const parsed = ChatCard.parse({
      kind: "anchor",
      anchor: "reminder",
      verb: "created",
      title: "Call the dentist",
    });
    expect(parsed).toMatchObject({ kind: "anchor", fields: [] });
  });

  it("rejects an unknown anchor enum value", () => {
    const bad = ChatCard.safeParse({
      kind: "removed",
      anchor: "banana",
      title: "Nope",
    });
    expect(bad.success).toBe(false);
  });

  it("rejects an unknown card kind (no matching discriminant)", () => {
    const bad = ChatCard.safeParse({
      kind: "poster",
      title: "Nope",
    });
    expect(bad.success).toBe(false);
  });
});

describe("ChatMessage / ChatToolUse persistence compat", () => {
  it("parses an OLD stored row whose tools carry no card", () => {
    const oldRow = {
      id: "msg_1",
      role: "assistant",
      text: "Moved your reading block.",
      tools: [{ name: "moveBlock", summary: "Moved Reading to 21:00" }],
      createdAt: "2026-07-04T10:00:00.000Z",
    };

    const parsed = ChatMessage.parse(oldRow);

    expect(parsed.tools).toHaveLength(1);
    // Card is optional on a stored tool use — an old row simply has none.
    expect(parsed.tools[0].card).toBeUndefined();
  });

  it("keeps tools[0].card alive through parsing of a NEW stored row (zod-strip regression)", () => {
    const card = {
      kind: "media",
      title: "Frieren: Beyond Journey's End",
      mediaKind: "anime",
      imageUrl: "https://cdn.example.com/frieren.jpg",
    };
    const newRow = {
      id: "msg_2",
      role: "assistant",
      text: "Now tracking Frieren.",
      tools: [{ name: "trackMedia", summary: "Tracked Frieren", card }],
      createdAt: "2026-07-04T10:05:00.000Z",
    };

    const parsed = ChatMessage.parse(newRow);

    // The whole history-replay pipeline depends on the card NOT being stripped.
    expect(parsed.tools[0].card).toEqual(card);
  });

  it("treats card as optional on a bare ChatToolUse", () => {
    const bare = ChatToolUse.parse({
      name: "moveBlock",
      summary: "Moved Reading to 21:00",
    });
    expect(bare.card).toBeUndefined();
  });
});
