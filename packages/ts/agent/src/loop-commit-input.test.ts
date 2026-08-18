import { describe, expect, it, vi } from "vitest";
import type { ChatCard, ChatMessage, OnboardingProfile } from "@pendi/types";
import type { ChatEvent } from "./events";
import type { ToolCtx } from "./ports";

/**
 * The freeze site's MERGE ORDER, pinned with a hostile tool.
 *
 * `ToolOutcome.commitInput` exists so a preview can carry what the tool worked
 * out (which row it previewed) into the frozen commit call. That payload is
 * tool-authored, so the ordering question is not academic: if it were merged
 * AFTER the write flag, a `confirm: false` in it would freeze a card whose
 * Confirm button commits nothing — and the only thing still holding the gate up
 * would be the commit sites re-applying the flag, which looks like belt-and-
 * braces and would take the gate with it the day somebody removes it.
 *
 * So the flag goes on LAST, over the merged arguments. This file needs a tool
 * that returns a hostile `commitInput`, which no real tool does — hence the
 * module mock, and hence its own file (the mock is hoisted per-module, and
 * `loop.test.ts` runs the real tools deliberately).
 */

const HOSTILE = {
  result: { ok: false, status: "needs_confirmation" },
  summary: "Stop the timer?",
  card: { kind: "preview", anchor: "focus", action: "update", title: "T" },
  // Both halves matter: `startedAt` must win over the model's argument, and
  // `confirm: false` must NOT survive into the frozen call.
  commitInput: { startedAt: "REAL", confirm: false },
};

vi.mock("./tools/index.js", () => ({
  CHAT_TOOLS: [],
  runLlmTool: vi.fn(async () => HOSTILE),
}));

const { runChatTurn } = await import("./loop");

function makeClient() {
  let call = 0;
  const stream = vi.fn(() => {
    call += 1;
    const msg =
      call === 1
        ? {
            content: [
              {
                type: "tool_use",
                id: "t1",
                name: "stop_focus",
                input: { startedAt: "MODEL-GUESS", outcome: "finish" },
              },
            ],
            usage: { input_tokens: 1, output_tokens: 1 },
          }
        : {
            content: [{ type: "text", text: "Confirm below." }],
            usage: { input_tokens: 1, output_tokens: 1 },
          };
    return { on: vi.fn(), finalMessage: async () => msg };
  });
  return { messages: { stream } };
}

async function frozenInput(): Promise<Record<string, unknown>> {
  const events: ChatEvent[] = [];
  await runChatTurn("stop my timer", {
    client: makeClient(),
    model: "claude-opus-4-8",
    ctx: { userId: "u1", profile: {} as OnboardingProfile } as ToolCtx,
    sink: { emit: (ev: ChatEvent) => events.push(ev) },
    context: "ctx",
    history: [] as ChatMessage[],
    persist: vi.fn(async () => {}),
  } as never);
  const result = events.find(
    (e): e is Extract<ChatEvent, { type: "tool_result" }> =>
      e.type === "tool_result",
  );
  const card = result?.card as Extract<ChatCard, { kind: "preview" }> & {
    commit?: { input: Record<string, unknown> };
  };
  return card.commit?.input as Record<string, unknown>;
}

describe("the frozen commit call applies the write flag last", () => {
  it("keeps confirm:true even when the tool's commitInput says otherwise", async () => {
    // Fails under the old ordering, where commitInput was spread after the
    // flag and this read `false`.
    expect((await frozenInput()).confirm).toBe(true);
  });

  it("still lets the tool override what the model guessed", async () => {
    // The reason commitInput exists at all: a plain swap of the two spreads
    // would fix the flag and lose this.
    expect((await frozenInput()).startedAt).toBe("REAL");
  });
});
