import { ChatCommitBody, ChatCommitRequest } from "@pendi/types";
import { describe, expect, it } from "vitest";
import { ChatMessageRepository } from "./chat.repository";

/**
 * A preview card freezes the exact call that commits it, and a commit settles
 * that card by matching the call by value. The clock a client sends with the
 * commit is per-request data, so it rides in `ChatCommitBody` around the frozen
 * call rather than in `ChatCommitRequest`, and a card stored before any client
 * sent one keeps settling.
 */

interface Call {
  sql: string;
  params: Record<string, unknown>;
}

const INPUT = { date: "2026-08-10", uid: "b1", confirm: true };

/** A stored assistant turn holding one pending preview card. */
const stored = () => ({
  id: "m1",
  role: "assistant",
  text: "Want me to move it?",
  createdAt: "2026-08-10T20:00:00.000Z",
  tools: [
    {
      name: "moveBlock",
      summary: "Move Reading to 21:00",
      card: {
        kind: "preview",
        anchor: "block",
        action: "update",
        title: "Reading",
        fields: [],
        commit: { tool: "moveBlock", input: INPUT },
      },
    },
  ],
});

function repo(results: unknown[][] = []) {
  const calls: Call[] = [];
  let i = 0;
  const db = {
    query: async (sql: string, params: Record<string, unknown> = {}) => {
      calls.push({ sql, params });
      return [results[i++] ?? []];
    },
  };
  return {
    r: new ChatMessageRepository({ getDb: () => db as never } as never),
    calls,
  };
}

const merged = (calls: Call[]) =>
  calls.find((c) => c.sql.includes("MERGE"))?.params.__data as
    | { tools?: Array<{ summary?: string; card?: { kind?: string } }> }
    | undefined;

const BODY = ChatCommitBody.parse({
  tool: "moveBlock",
  input: INPUT,
  client: {
    localTime: "2026-08-11 04:00",
    weekday: "Tuesday",
    timezone: "Asia/Kolkata",
  },
});

describe("a commit body carrying a clock against a card stored without one", () => {
  it("settles the stored preview", async () => {
    const { r, calls } = repo([[stored()], []]);

    const settled = await r.settlePreview("u1", ChatCommitRequest.parse(BODY), {
      summary: "Moved Reading to 21:00",
    });

    expect(settled).toBe(true);
    expect(merged(calls)?.tools?.[0].summary).toBe("Moved Reading to 21:00");
    expect(merged(calls)?.tools?.[0].card).toBeUndefined();
  });

  it("dismisses the stored preview", async () => {
    const { r, calls } = repo([[stored()], []]);

    await r.dismissPreview("u1", ChatCommitRequest.parse(BODY));

    expect(merged(calls)?.tools?.[0].card).toMatchObject({
      kind: "preview",
      dismissed: true,
    });
  });

  it("keeps the clock out of the frozen call the match is keyed on", () => {
    expect(ChatCommitRequest.parse(BODY)).toEqual({
      tool: "moveBlock",
      input: INPUT,
    });
  });

  it("still accepts a body from a client that sends no clock", () => {
    const old = ChatCommitBody.parse({ tool: "moveBlock", input: INPUT });
    expect("client" in old).toBe(false);
  });
});
