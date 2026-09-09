import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "@pendi/types";
import { runChatTurn, type ChatTurnDeps } from "./loop";
import type { ChatEvent } from "./events";
import type { ToolCtx } from "./ports";

/**
 * The replayed transcript against a FAKE Anthropic client: one scripted
 * text-only reply, so the assertions read the `messages` the loop sent.
 *
 * The clock is Asia/Kolkata on purpose — +05:30 puts an evening UTC instant on
 * the NEXT local day, so a stamp computed in UTC reads as a different date
 * rather than passing by luck.
 */
const CLOCK = {
  localTime: "2026-09-08 21:40",
  weekday: "Tuesday",
  timezone: "Asia/Kolkata",
};

function fakeCtx(clock: unknown = CLOCK): ToolCtx {
  return {
    userId: "u1",
    profile: { location: { label: "home" } },
    ...(clock ? { clock } : {}),
  } as unknown as ToolCtx;
}

let seq = 0;
const user = (text: string, createdAt: string): ChatMessage => ({
  id: `m${++seq}`,
  role: "user",
  text,
  tools: [],
  createdAt,
});
const assistant = (
  text: string,
  createdAt: string,
  extra: Partial<ChatMessage> = {},
): ChatMessage => ({
  id: `m${++seq}`,
  role: "assistant",
  text,
  tools: [],
  createdAt,
  ...extra,
});

/** Runs one turn and hands back the `messages` array the model was sent. */
async function replay(history: ChatMessage[], ctx: ToolCtx = fakeCtx()) {
  const params: Record<string, unknown>[] = [];
  const client = {
    messages: {
      stream: vi.fn((p: Record<string, unknown>) => {
        params.push(p);
        return {
          on: vi.fn(),
          finalMessage: async () => ({
            content: [{ type: "text", text: "ok" }],
            usage: { input_tokens: 0, output_tokens: 0 },
          }),
        };
      }),
    },
  };
  await runChatTurn("for today add to my to-do: pay rent", {
    client,
    model: "claude-opus-4-8",
    ctx,
    sink: { emit: (_ev: ChatEvent) => {} },
    context: "current context",
    history,
    persist: vi.fn(async () => {}),
  } as unknown as ChatTurnDeps);
  return params[0].messages as { role: string; content: unknown }[];
}

const texts = (messages: { role: string; content: unknown }[]) =>
  messages
    .filter((m) => typeof m.content === "string")
    .map((m) => m.content as string);

const stamps = (messages: { role: string; content: unknown }[]) =>
  texts(messages).flatMap(
    (t) => t.match(/\[server note: sent [^\]]*\]/g) ?? [],
  );

afterEach(() => vi.useRealTimers());

describe("runChatTurn — the replayed transcript carries its days", () => {
  it("marks each day boundary once, and never mid-day", async () => {
    const messages = await replay([
      user("plan my sunday", "2026-09-05T09:00:00.000Z"),
      assistant("here's sunday", "2026-09-05T09:00:10.000Z"),
      user("push the run later", "2026-09-05T15:00:00.000Z"),
      assistant("moved it", "2026-09-05T15:00:10.000Z"),
      user("what's on today?", "2026-09-06T04:00:00.000Z"),
      assistant("your day", "2026-09-06T04:00:10.000Z", {
        tools: [{ name: "get_day_plan", summary: "Read Sunday's plan" }],
      }),
      user("add gym at 7", "2026-09-08T05:00:00.000Z"),
    ]);

    expect(stamps(messages)).toEqual([
      "[server note: sent on 2026-09-05 — the user's local date.]",
      "[server note: sent on 2026-09-06 — the user's local date.]",
      "[server note: sent today, 2026-09-08 — the user's local date.]",
      "[server note: sent today, 2026-09-08 — the user's local date.]",
    ]);
    // The second message of the 5th carries no stamp of its own.
    expect(texts(messages)).toContain("push the run later");
    // The day note leads; the previous turn's tool note still follows it.
    const withTools = texts(messages).find((t) => t.includes("add gym at 7"));
    expect(withTools).toMatch(
      /^\[server note: sent today, 2026-09-08[^\]]*\]\n\n\[server note: your previous reply executed these tools/,
    );
  });

  it("stamps a same-day thread exactly once — on the live message", async () => {
    const messages = await replay([
      user("morning", "2026-09-08T03:00:00.000Z"),
      assistant("morning!", "2026-09-08T03:00:10.000Z"),
      user("move lunch to 1", "2026-09-08T06:00:00.000Z"),
      assistant("moved", "2026-09-08T06:00:10.000Z"),
    ]);

    expect(stamps(messages)).toEqual([
      "[server note: sent today, 2026-09-08 — the user's local date.]",
    ]);
    const live = texts(messages).at(-1) as string;
    expect(live).toBe(
      "[server note: sent today, 2026-09-08 — the user's local date.]\n\nfor today add to my to-do: pay rent",
    );
  });

  it("dates an instant in the user's zone, not UTC", async () => {
    // 19:30Z on the 7th is 01:00 on the 8th in Kolkata, and 20:00Z on the 5th
    // is 01:30 on the 6th — a UTC reading would stamp the day before each.
    const messages = await replay([
      user("late night thought", "2026-09-05T20:00:00.000Z"),
      assistant("noted", "2026-09-05T20:00:10.000Z"),
      user("still up", "2026-09-07T19:30:00.000Z"),
      assistant("get some sleep", "2026-09-07T19:30:10.000Z"),
    ]);

    expect(stamps(messages)).toEqual([
      "[server note: sent on 2026-09-06 — the user's local date.]",
      "[server note: sent today, 2026-09-08 — the user's local date.]",
      "[server note: sent today, 2026-09-08 — the user's local date.]",
    ]);
    expect(texts(messages).join("\n")).not.toMatch(/2026-09-05|2026-09-07/);
  });

  it("leaves history undated when no zone is known, and still dates the live message", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 8, 8, 10, 0));
    const messages = await replay(
      [
        user("plan my sunday", "2026-09-05T09:00:00.000Z"),
        assistant("here's sunday", "2026-09-05T09:00:10.000Z"),
      ],
      fakeCtx(null),
    );

    expect(stamps(messages)).toHaveLength(1);
    expect(texts(messages).at(-1)).toMatch(/^\[server note: sent today, /);
  });

  it("keeps a spliced raw turn's block sequence intact", async () => {
    const raw = [
      {
        role: "assistant",
        content: [
          { type: "tool_use", id: "tu_1", name: "create_todo", input: {} },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "tu_1", content: '{"ok":true}' },
        ],
      },
      { role: "assistant", content: [{ type: "text", text: "added" }] },
    ];
    const messages = await replay([
      user("add pay rent", "2026-09-05T09:00:00.000Z"),
      assistant("added", "2026-09-05T09:00:10.000Z", { raw }),
    ]);

    expect(
      messages.map((m) =>
        typeof m.content === "string"
          ? `${m.role}:text`
          : `${m.role}:${(m.content as { type: string }[])[0].type}`,
      ),
    ).toEqual([
      "user:text",
      "assistant:tool_use",
      "user:tool_result",
      "assistant:text",
      "user:text",
    ]);
    expect(messages.slice(1, 4)).toEqual(raw);
  });
});
