import { describe, expect, it, vi } from "vitest";
import { ChatCard } from "@pendi/types";
import type { ChatMessage, OnboardingProfile } from "@pendi/types";
import { runChatTurn, type ChatTurnDeps } from "./loop";
import type { ChatEvent } from "./events";
import type { ToolCtx } from "./ports";

/**
 * These tests exercise the agentic turn against a FAKE Anthropic client — a
 * scripted queue of `finalMessage()`s — plus a minimal real `ToolCtx`, so
 * `runLlmTool` genuinely runs `upsert_commitment`. No timers, no network.
 */

const PROFILE: OnboardingProfile = {
  name: "Sam",
  age: 30,
  sex: "female",
  wake: "07:00",
  sleep: "23:00",
  amenities: [],
  commitments: [],
  goals: [],
  location: { label: "Berlin" },
  essentials: {},
} as unknown as OnboardingProfile;

/** A minimal ctx that lets `upsert_commitment` actually save + rebuild. */
function fakeCtx() {
  const profile = { ...PROFILE };
  const save = vi.fn(async (_u: string, p: OnboardingProfile) => p);
  const appendVersion = vi.fn(
    async (_u: string, req: { priority?: number; blocks: { uid: string }[] }) =>
      req,
  );
  // Minimal exams port so update_exam_plan (the lone apply-gated tool) can
  // resolve a target and preview — used by the apply-gated commit test.
  const examsUpdate = vi.fn(async () => ({
    id: "e1",
    label: "CAT",
    examDate: "2026-12-01",
    status: "active",
  }));
  // Minimal focus port so stop_focus can read a live run and preview it — used
  // by the commitInput test below.
  const focusStop = vi.fn(async () => ({}));
  const ctx = {
    userId: "u1",
    profile,
    profiles: { get: vi.fn(async () => profile), save },
    plans: { appendVersion },
    exams: {
      list: vi.fn(async () => [{ id: "e1", label: "CAT" }]),
      update: examsUpdate,
    },
    focus: {
      get: vi.fn(async () => ({
        startedAt: "2026-08-11T09:00:00.000Z",
        workMin: 25,
        breakMin: 5,
        phase: "work",
        phaseStartedAt: "2026-08-11T09:00:00.000Z",
        phaseEndsAt: "2026-08-11T09:25:00.000Z",
        completedIntervals: 1,
        version: 3,
        updatedAt: "2026-08-11T09:00:00.000Z",
      })),
      stop: focusStop,
    },
  } as unknown as ToolCtx;
  return { ctx, save, appendVersion, examsUpdate, focusStop };
}

// ── Scripted provider messages ───────────────────────────────────────────────

type Block =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "server_tool_use"; id: string; name: string; input: unknown };

interface ScriptedMessage {
  content: Block[];
  usage: { input_tokens: number; output_tokens: number };
  stop_reason?: string;
}

function textMsg(text: string): ScriptedMessage {
  return {
    content: [{ type: "text", text }],
    usage: { input_tokens: 0, output_tokens: 0 },
  };
}

function toolMsg(name: string, input: unknown, id = "tu_1"): ScriptedMessage {
  return {
    content: [{ type: "tool_use", id, name, input }],
    usage: { input_tokens: 0, output_tokens: 0 },
  };
}

interface StreamCall {
  params: Record<string, unknown>;
  opts: unknown;
}

/**
 * Fake `client.messages.stream(params)`. Dequeues one scripted message per
 * call; its `on("text", cb)` synchronously replays the message's text so the
 * loop's `assistantText` accumulates exactly as it would over a real stream.
 */
function makeClient(scripted: ScriptedMessage[]) {
  const queue = [...scripted];
  const streamCalls: StreamCall[] = [];
  const stream = vi.fn((params: Record<string, unknown>, opts: unknown) => {
    streamCalls.push({ params, opts });
    const msg = queue.shift();
    const text = (msg?.content ?? [])
      .filter((b): b is Extract<Block, { type: "text" }> => b.type === "text")
      .map((b) => b.text)
      .join("");
    return {
      on: vi.fn((event: string, cb: (delta: string) => void) => {
        if (event === "text" && text) cb(text);
      }),
      finalMessage: async () => msg,
    };
  });
  const client = { messages: { stream } };
  return { client, streamCalls };
}

interface TurnLog {
  userText: string;
  assistantText: string;
  tools: { name: string; summary: string; card?: unknown }[];
  raw?: { role: string; content: unknown }[];
}

function setup(
  message: string,
  scripted: ScriptedMessage[],
  extra?: Partial<ChatTurnDeps>,
) {
  const { ctx, save, appendVersion, focusStop } = fakeCtx();
  const { client, streamCalls } = makeClient(scripted);
  const events: ChatEvent[] = [];
  const sink = { emit: (ev: ChatEvent) => events.push(ev) };
  const persist = vi.fn(async (_turn: TurnLog) => {});
  const deps = {
    client,
    model: "claude-opus-4-8",
    ctx,
    sink,
    context: "current context",
    history: [] as ChatMessage[],
    persist,
    ...extra,
  } as unknown as ChatTurnDeps;
  return {
    events,
    persist,
    streamCalls,
    save,
    appendVersion,
    focusStop,
    run: () => runChatTurn(message, deps),
  };
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe("runChatTurn — card emission", () => {
  it("emits a ChatCard on tool_result, logs it for persistence, and hides it from the model", async () => {
    const { events, persist, streamCalls, run } = setup(
      "add my work commitment",
      [
        toolMsg("upsert_commitment", {
          label: "Work",
          type: "work",
          days: ["MO", "TU", "WE", "TH", "FR"],
          start: "09:00",
          end: "17:00",
          commuteMin: 20,
          // confirm:true so the tool COMMITS and emits an anchor card (the
          // no-confirm path would only preview — kind "preview", ok:false).
          confirm: true,
        }),
        textMsg("Your work commitment is on the calendar."),
      ],
    );
    await run();

    // Two model calls: the tool turn, then the plain-text close.
    expect(streamCalls).toHaveLength(2);

    // The sink's tool_result carried a card that validates as a ChatCard anchor.
    const toolResult = events.find(
      (e): e is Extract<ChatEvent, { type: "tool_result" }> =>
        e.type === "tool_result",
    );
    expect(toolResult?.card).toBeDefined();
    const parsedCard = ChatCard.parse(toolResult!.card);
    expect(parsedCard.kind).toBe("anchor");

    // The persisted tool log kept the card.
    const turn = persist.mock.calls[0][0] as TurnLog;
    expect(turn.tools[0].card).toBeDefined();
    expect(ChatCard.parse(turn.tools[0].card).kind).toBe("anchor");

    // The model-facing tool_result content is outcome.result JSON — no card.
    const raw = turn.raw ?? [];
    const userToolMsg = raw.find(
      (m) =>
        m.role === "user" &&
        Array.isArray(m.content) &&
        (m.content as { type: string }[]).some((b) => b.type === "tool_result"),
    );
    expect(userToolMsg).toBeDefined();
    const resultBlock = (
      userToolMsg!.content as { type: string; content: string }[]
    ).find((b) => b.type === "tool_result")!;
    const modelResult = JSON.parse(resultBlock.content);
    expect(modelResult.ok).toBe(true);
    expect(modelResult).not.toHaveProperty("card");
  });
});

describe("runChatTurn — preview card carries a per-card commit payload", () => {
  it("attaches the exact tool call (confirm:true) so one Confirm commits one form", async () => {
    // A COMPLETE commitment with no `confirm` → the tool previews (needs_confirmation).
    const input = {
      label: "Work",
      type: "work",
      days: ["MO", "TU"],
      start: "09:00",
      end: "17:00",
    };
    const { events, persist, run } = setup("add my work commitment", [
      toolMsg("upsert_commitment", input),
      textMsg("Add your work commitment? Confirm below."),
    ]);
    await run();

    const toolResult = events.find(
      (e): e is Extract<ChatEvent, { type: "tool_result" }> =>
        e.type === "tool_result",
    );
    const card = toolResult?.card as
      | (Extract<ChatCard, { kind: "preview" }> & {
          commit?: { tool: string; input: Record<string, unknown> };
        })
      | undefined;
    expect(card?.kind).toBe("preview");
    // The commit re-issues THIS tool with confirm forced on — so the per-card
    // Confirm commits exactly one form, never the whole turn's batch.
    expect(card?.commit).toEqual({
      tool: "upsert_commitment",
      input: { ...input, confirm: true },
    });
    // The enriched card round-trips through the ChatCard schema.
    expect(ChatCard.parse(card).kind).toBe("preview");

    // Persisted with the commit intact, so a reloaded card still targets one form.
    const turn = persist.mock.calls[0][0] as TurnLog;
    const persisted = turn.tools[0].card as { kind: string; commit?: unknown };
    expect(persisted.kind).toBe("preview");
    expect(persisted.commit).toBeDefined();
  });

  it("freezes what the TOOL learned while previewing, not just the model's args", async () => {
    // stop_focus resolves WHICH run it previewed, and the model never supplied
    // it. Without this the per-card Confirm replays a bare commit that
    // re-resolves the live row — stopping whatever is running by then rather
    // than the run the person actually reviewed.
    const { events, run } = setup("stop my timer", [
      toolMsg("stop_focus", {}),
      textMsg("Stop the timer? Confirm below."),
    ]);
    await run();

    const toolResult = events.find(
      (e): e is Extract<ChatEvent, { type: "tool_result" }> =>
        e.type === "tool_result",
    );
    const card = toolResult?.card as
      | (Extract<ChatCard, { kind: "preview" }> & {
          commit?: { tool: string; input: Record<string, unknown> };
        })
      | undefined;
    expect(card?.kind).toBe("preview");
    expect(card?.commit).toEqual({
      tool: "stop_focus",
      input: { confirm: true, startedAt: "2026-08-11T09:00:00.000Z" },
    });
    expect(ChatCard.parse(card).kind).toBe("preview");
  });

  it("forces apply (not confirm) for the apply-gated update_exam_plan", async () => {
    const input = { label: "CAT", patch: { examDate: "2026-12-01" } };
    const { events, run } = setup("move the CAT to Dec 1", [
      toolMsg("update_exam_plan", input),
      textMsg("Move the CAT to Dec 1? Confirm below."),
    ]);
    await run();

    const toolResult = events.find(
      (e): e is Extract<ChatEvent, { type: "tool_result" }> =>
        e.type === "tool_result",
    );
    const card = toolResult?.card as
      | { kind: string; commit?: { input: Record<string, unknown> } }
      | undefined;
    expect(card?.kind).toBe("preview");
    // apply gates the write here; confirm must NOT be forced to a boolean (its
    // `confirm` is a slot-lock object — a boolean would fail the tool's schema).
    expect(card?.commit?.input).toMatchObject({ ...input, apply: true });
    expect(card?.commit?.input).not.toHaveProperty("confirm");
  });
});

describe("runChatTurn — the Life-anchor ask-first contract", () => {
  it("relays needs_fields without forcing a tool_choice retry", async () => {
    const { streamCalls, run } = setup("add a gym commitment", [
      // A create missing days/start/end → the tool returns needs_fields.
      toolMsg("upsert_commitment", { label: "Gym" }),
      // The model relays that as a question and calls nothing further.
      textMsg("What days and times does the gym slot into your week?"),
    ]);
    await run();

    // Exactly two calls — the tool turn already ran, so no forced third call.
    expect(streamCalls).toHaveLength(2);
    for (const call of streamCalls) {
      expect(call.params.tool_choice).toBeUndefined();
      expect(call.params.thinking).toEqual({ type: "adaptive" });
    }
  });
});

describe("runChatTurn — the forced-retry nudge", () => {
  it("exempts a question-ending affirmative reply (no retry)", async () => {
    const { streamCalls, run } = setup("yes, add it", [
      textMsg("Sure — what time should it start?"),
    ]);
    await run();

    // A reply that ends on a question is a legitimate zero-tool turn.
    expect(streamCalls).toHaveLength(1);
    expect(streamCalls[0].params.tool_choice).toBeUndefined();
  });

  it("still forces a tool call when a bare affirmative meets a prose claim", async () => {
    const { streamCalls, run } = setup("yes", [
      // Claims a change but ran no tool → must be nudged.
      textMsg("Done — all set."),
      // The forced second call closes the turn.
      textMsg("All taken care of."),
    ]);
    await run();

    expect(streamCalls).toHaveLength(2);
    // First call: normal adaptive thinking, unforced.
    expect(streamCalls[0].params.tool_choice).toBeUndefined();
    expect(streamCalls[0].params.thinking).toEqual({ type: "adaptive" });
    // Second call: forced tool_choice, thinking dropped (SDK requires it).
    expect(streamCalls[1].params.tool_choice).toEqual({ type: "any" });
    expect(streamCalls[1].params.thinking).toBeUndefined();
  });
});

describe("runChatTurn — failed model calls still meter", () => {
  /** One scripted stream: it replays `text` through `on("text")` (as a real
   *  stream would) and then either resolves the message or throws — so a drop
   *  BEFORE any output can be told apart from one mid-answer. */
  type Step =
    | ScriptedMessage
    | { throws: Error; textBefore?: string }
    | { throws: Error };

  function runFlaky(script: Step[]) {
    const { ctx } = fakeCtx();
    const queue = [...script];
    const stream = vi.fn(() => {
      const step = queue.shift();
      const dies = step && "throws" in step;
      const text = dies
        ? ((step as { textBefore?: string }).textBefore ?? "")
        : ((step as ScriptedMessage | undefined)?.content ?? [])
            .filter(
              (b): b is Extract<Block, { type: "text" }> => b.type === "text",
            )
            .map((b) => b.text)
            .join("");
      return {
        on: vi.fn((event: string, cb: (delta: string) => void) => {
          if (event === "text" && text) cb(text);
        }),
        finalMessage: async () => {
          if (dies) throw (step as { throws: Error }).throws;
          return step;
        },
      };
    });
    const events: ChatEvent[] = [];
    const calls: { ok: boolean }[] = [];
    const turn = runChatTurn("hey", {
      client: { messages: { stream } },
      model: "openai/gpt-oss-120b",
      ctx,
      sink: { emit: (ev: ChatEvent) => events.push(ev) },
      context: "current context",
      history: [],
      persist: vi.fn(async () => {}),
      onModelCall: (call: { ok: boolean }) => calls.push(call),
    } as unknown as ChatTurnDeps);
    return { turn, events, calls, stream };
  }

  it("retries a stream that died before emitting anything, and meters both calls", async () => {
    // The shape OpenRouter's /messages endpoint drops on the tool-heavy
    // payload: "stream closed before completion", nothing streamed yet.
    const { turn, events, calls, stream } = runFlaky([
      { throws: new Error("stream closed before completion") },
      textMsg("Here's your day."),
    ]);
    await turn;

    expect(stream).toHaveBeenCalledTimes(2);
    // Both calls meter — the dead one as a failure, so the hub's error rate
    // still sees a provider having a bad day.
    expect(calls.map((c) => c.ok)).toEqual([false, true]);
    // The user never learns: they get the answer, not an error.
    expect(events.map((e) => e.type)).toEqual(["text", "done"]);
  });

  it("does NOT retry once text is on screen — that would re-stream the answer", async () => {
    const { turn, events, calls, stream } = runFlaky([
      { throws: new Error("stream closed"), textBefore: "Let me look…" },
      textMsg("(never reached)"),
    ]);
    await turn;

    expect(stream).toHaveBeenCalledTimes(1);
    expect(calls.map((c) => c.ok)).toEqual([false]);
    // The partial answer stands, then the failure surfaces — no duplicate text.
    expect(events.map((e) => e.type)).toEqual(["text", "error", "done"]);
  });

  it("does NOT retry a 4xx — a wrong request stays wrong", async () => {
    const bad = Object.assign(new Error("invalid model"), { status: 400 });
    const { turn, stream, calls } = runFlaky([
      { throws: bad },
      textMsg("(never reached)"),
    ]);
    await turn;

    expect(stream).toHaveBeenCalledTimes(1);
    expect(calls.map((c) => c.ok)).toEqual([false]);
  });

  it("reports ok:false to onModelCall when the retry fails too, then closes gracefully", async () => {
    const { turn, events, calls, stream } = runFlaky([
      { throws: new Error("provider down") },
      { throws: new Error("provider down") },
    ]);
    await turn;

    expect(stream).toHaveBeenCalledTimes(2);
    // Both failures land in metering (the hub's error count sees them) …
    expect(calls).toEqual([
      expect.objectContaining({ ok: false }),
      expect.objectContaining({ ok: false }),
    ]);
    // … and the turn still closed the sink contract: error, then done.
    expect(events.map((e) => e.type)).toEqual(["error", "done"]);
  });
});

describe("runChatTurn — web search", () => {
  const searchMsg = (
    query: string,
    text: string,
    stop_reason?: string,
  ): ScriptedMessage => ({
    content: [
      {
        type: "server_tool_use",
        id: "srv_1",
        name: "web_search",
        input: { query },
      },
      { type: "text", text },
    ],
    usage: { input_tokens: 0, output_tokens: 0 },
    ...(stop_reason ? { stop_reason } : {}),
  });

  it("native mode appends the server tool; default leaves CHAT_TOOLS untouched", async () => {
    const native = setup("look this up", [textMsg("hi")], {
      webSearch: "native",
    });
    await native.run();
    const nativeTools = native.streamCalls[0].params.tools as {
      type?: string;
    }[];
    expect(nativeTools.some((t) => t.type === "web_search_20250305")).toBe(
      true,
    );

    const plain = setup("hello", [textMsg("hi")]);
    await plain.run();
    const plainTools = plain.streamCalls[0].params.tools as { type?: string }[];
    expect(plainTools.some((t) => t.type === "web_search_20250305")).toBe(
      false,
    );
    expect(plain.streamCalls[0].params.plugins).toBeUndefined();
  });

  it("plugin mode rides OpenRouter's web plugin in the body, not the tools array", async () => {
    const { streamCalls, run } = setup("look this up", [textMsg("hi")], {
      webSearch: "plugin",
    });
    await run();
    expect(streamCalls[0].params.plugins).toEqual([{ id: "web" }]);
    const tools = streamCalls[0].params.tools as { type?: string }[];
    expect(tools.some((t) => t.type === "web_search_20250305")).toBe(false);
  });

  it("continues a pause_turn by re-sending the paused message, and chips each search", async () => {
    const { events, persist, streamCalls, run } = setup(
      "what's the latest node LTS?",
      [
        searchMsg("node.js latest LTS version", "Let me check.", "pause_turn"),
        searchMsg("node.js LTS schedule", "Node 24 is the current LTS."),
      ],
      { webSearch: "native" },
    );
    await run();

    // The paused turn triggered a continuation call whose messages end with
    // the paused assistant content, re-sent unchanged.
    expect(streamCalls).toHaveLength(2);
    const msgs = streamCalls[1].params.messages as {
      role: string;
      content: unknown;
    }[];
    const last = msgs[msgs.length - 1];
    expect(last.role).toBe("assistant");
    expect(Array.isArray(last.content)).toBe(true);
    expect(
      (last.content as { type: string }[]).some(
        (b) => b.type === "server_tool_use",
      ),
    ).toBe(true);

    // One chip per completed search, live and persisted.
    const chips = events.filter(
      (e): e is Extract<ChatEvent, { type: "tool_result" }> =>
        e.type === "tool_result" && e.name === "web_search",
    );
    expect(chips).toHaveLength(2);
    expect(chips[0].summary).toContain("node.js latest LTS version");
    const turn = persist.mock.calls[0][0] as TurnLog;
    expect(turn.tools.filter((t) => t.name === "web_search")).toHaveLength(2);
  });
});
