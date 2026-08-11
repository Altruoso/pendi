import { describe, expect, it, vi } from "vitest";
import { PendiAiError, PendiApiError } from "@pendi/client";
import type { ChatStreamEvent } from "@pendi/types";
import {
  RecordingReplyPort,
  fakeClient,
  fakeCtx,
  scripted,
} from "../testing/fakes";
import { commitStored, dismissStored, runAiTurn } from "./bridge";

/** A ctx whose chatStream replays a scripted event sequence. */
function ctxWithStream(events: ChatStreamEvent[], extra = {}) {
  const port = new RecordingReplyPort();
  const seen: { lookups?: boolean } = {};
  const ctx = fakeCtx({
    reply: port,
    api: fakeClient({
      chatStream: ((
        _msg: string,
        _sig?: AbortSignal,
        _health?: unknown,
        opts?: { lookups?: boolean },
      ) => {
        seen.lookups = opts?.lookups;
        return scripted(events);
      }) as never,
      ...extra,
    }),
  });
  return { ctx, port, seen };
}

describe("runAiTurn", () => {
  it("tells the server this caller cannot answer lookups", async () => {
    // Not politeness: without `lookups: false` the server waits on an answer a
    // bot can never give, and the turn stalls instead of degrading.
    const { ctx, seen } = ctxWithStream([{ type: "done" }]);
    await runAiTurn(ctx, "hello");
    expect(seen.lookups).toBe(false);
  });

  it("accumulates text deltas into one finished answer", async () => {
    const { ctx, port } = ctxWithStream([
      { type: "text", delta: "Sure — " },
      { type: "text", delta: "here's your day." },
      { type: "done" },
    ]);
    await runAiTurn(ctx, "what's on?");
    expect(port.final?.text).toBe("Sure — here's your day.");
  });

  it("finishes exactly once, after every update", async () => {
    const { ctx, port } = ctxWithStream([
      { type: "text", delta: "a" },
      { type: "tool_start", name: "get_day_plan" },
      { type: "tool_result", name: "get_day_plan", summary: "read" },
      { type: "text", delta: "b" },
      { type: "done" },
    ]);
    await runAiTurn(ctx, "x");
    expect(port.finishes).toHaveLength(1);
  });

  it("clears the activity line once its tool finishes", async () => {
    const { ctx, port } = ctxWithStream([
      { type: "tool_start", name: "search_media" },
      { type: "tool_result", name: "search_media", summary: "found 3" },
      { type: "text", delta: "Found a few." },
      { type: "done" },
    ]);
    await runAiTurn(ctx, "x");
    // A bot still saying "Searching…" after the search is a bot telling a lie.
    expect(port.final?.text).not.toContain("Searching");
    expect(port.final?.text).toContain("Found a few.");
  });

  it("mentions a shifted plan and points at the command that shows it", async () => {
    const { ctx, port } = ctxWithStream([
      { type: "text", delta: "Moved it." },
      { type: "plan_updated", dates: ["2026-08-11"] },
      { type: "done" },
    ]);
    await runAiTurn(ctx, "x");
    expect(port.final?.text).toContain("2026-08-11");
    expect(port.final?.text).toContain("/day");
  });

  it("does not repeat the same date twice", async () => {
    const { ctx, port } = ctxWithStream([
      { type: "plan_updated", dates: ["2026-08-11"] },
      { type: "plan_updated", dates: ["2026-08-11", "2026-08-12"] },
      { type: "done" },
    ]);
    await runAiTurn(ctx, "x");
    const hits = (port.final?.text ?? "").split("2026-08-11").length - 1;
    expect(hits).toBe(1);
  });

  it("turns a preview card into Confirm / Not now over a stored payload", async () => {
    const { ctx, port } = ctxWithStream([
      {
        type: "tool_result",
        name: "add_event",
        summary: "proposed",
        card: {
          kind: "preview",
          anchor: "block",
          action: "create",
          title: "Gym at 18:00",
          fields: [{ label: "When", value: "18:00" }],
          commit: { tool: "add_event", input: { title: "Gym" } },
        },
      },
      { type: "done" },
    ]);
    await runAiTurn(ctx, "add gym");

    const actions = port.final?.actions ?? [];
    expect(actions.map((a) => a.label)).toEqual(["Confirm", "Not now"]);

    // Nothing was written — a preview is an offer. The payload waits in the
    // store behind a nonce, because a `{tool, input}` object cannot fit in a
    // button id.
    const commit = actions[0].action;
    expect(commit).toMatchObject({ kind: "ai.commit" });
    const stored = await ctx.store.peek((commit as { nonce: string }).nonce);
    expect(stored).toEqual({ tool: "add_event", input: { title: "Gym" } });
  });

  it("overflows extra previews into follow-ups rather than dropping them", async () => {
    const preview = (title: string): ChatStreamEvent => ({
      type: "tool_result",
      name: "add_event",
      summary: "proposed",
      card: {
        kind: "preview",
        anchor: "block",
        action: "create",
        title,
        fields: [],
        commit: { tool: "add_event", input: { title } },
      },
    });
    const { ctx, port } = ctxWithStream([
      preview("One"),
      preview("Two"),
      preview("Three"),
      { type: "done" },
    ]);
    await runAiTurn(ctx, "x");

    const titles = [
      port.final?.card?.title,
      ...(port.final?.followUps ?? []).map((f) => f.card?.title),
    ];
    expect(titles).toEqual(["One", "Two", "Three"]);
  });

  it("draws a preview with no commit payload as a statement, not a dead button", async () => {
    const { ctx, port } = ctxWithStream([
      {
        type: "tool_result",
        name: "x",
        summary: "s",
        card: {
          kind: "preview",
          anchor: "block",
          action: "create",
          title: "Legacy card",
          fields: [],
        },
      },
      { type: "done" },
    ]);
    await runAiTurn(ctx, "x");
    expect(port.final?.actions ?? []).toHaveLength(0);
  });

  it("turns a media picker into a select, one commit per tile", async () => {
    const { ctx, port } = ctxWithStream([
      {
        type: "tool_result",
        name: "search_media",
        summary: "3 hits",
        card: {
          kind: "media_picker",
          items: [
            {
              title: "Frieren",
              mediaKind: "anime",
              commit: { tool: "track_media", input: { id: "1" } },
            },
            {
              title: "Frieren OVA",
              mediaKind: "anime",
              commit: { tool: "track_media", input: { id: "2" } },
            },
          ],
        },
      },
      { type: "done" },
    ]);
    await runAiTurn(ctx, "add frieren");

    const picker = (port.final?.followUps ?? [])[0];
    expect(picker?.choices?.options).toHaveLength(2);
    const nonces = picker?.choices?.options.map(
      (o) => (o.action as { nonce: string }).nonce,
    );
    // Distinct payloads, so picking the second adds the second.
    expect(new Set(nonces).size).toBe(2);
  });

  it("surfaces a stream error without losing the text so far", async () => {
    const { ctx, port } = ctxWithStream([
      { type: "text", delta: "Partly done" },
      { type: "error", message: "upstream exploded" },
      { type: "done" },
    ]);
    await runAiTurn(ctx, "x");
    expect(port.final?.text).toContain("Partly done");
    expect(port.final?.text).toContain("lost my thread");
    // The server's internal message is ours to handle, not theirs to read.
    expect(port.final?.text).not.toContain("upstream exploded");
  });
});

describe("runAiTurn — the gates", () => {
  /** A stream that opens and then fails on its first pull — the shape a
   *  gated or dropped turn actually takes. The trailing `yield` is
   *  unreachable; it is there so this stays a generator. */
  async function* throwing(err: unknown): AsyncGenerator<ChatStreamEvent> {
    if (err) throw err;
    yield { type: "done" };
  }

  async function turnThatThrows(err: unknown) {
    const port = new RecordingReplyPort();
    const ctx = fakeCtx({
      reply: port,
      api: fakeClient({ chatStream: (() => throwing(err)) as never }),
    });
    await runAiTurn(ctx, "x");
    return port.final;
  }

  it("offers an upsell on 402 that names the doors still open", async () => {
    const reply = await turnThatThrows(
      new PendiAiError("AI_ENTITLEMENT_REQUIRED", 402, "no sub"),
    );
    expect(reply?.text).toContain("subscription");
    // The important half: a person must not conclude the bot is broken.
    expect(reply?.text).toContain("/day");
    expect(reply?.text).toContain("without it");
    expect(reply?.actions?.[0]).toMatchObject({
      url: "https://pendi.test/plans",
    });
  });

  it("never upsells on 429 — they are already paying", async () => {
    const reply = await turnThatThrows(
      new PendiAiError("AI_QUOTA_EXCEEDED", 429, "over budget"),
    );
    expect(reply?.text).toContain("comes back shortly");
    expect(reply?.actions ?? []).toHaveLength(0);
    expect(reply?.text.toLowerCase()).not.toContain("upgrade");
    expect(reply?.text.toLowerCase()).not.toContain("subscription");
  });

  it("says a turn is already in flight on 409", async () => {
    const reply = await turnThatThrows(new PendiApiError(409, "busy"));
    expect(reply?.text).toContain("mid-thought");
  });

  it("apologises and invites a retry on anything else", async () => {
    const reply = await turnThatThrows(new Error("socket hangup"));
    expect(reply?.text).toContain("lost my thread");
  });
});

describe("commitStored / dismissStored", () => {
  it("commits the stored payload once", async () => {
    const commitToolCard = vi.fn(async () => ({
      summary: "Added Gym at 18:00",
      planUpdated: false,
    }));
    const ctx = fakeCtx({ api: fakeClient({ commitToolCard } as never) });
    const nonce = await ctx.store.put({ tool: "add_event", input: { a: 1 } });

    const first = await commitStored(ctx, nonce);
    expect(first.text).toContain("Added Gym at 18:00");
    expect(commitToolCard).toHaveBeenCalledWith({
      tool: "add_event",
      input: { a: 1 },
    });

    // Single-use: a double tap must not commit twice.
    const second = await commitStored(ctx, nonce);
    expect(second.text).toContain("already settled or expired");
    expect(commitToolCard).toHaveBeenCalledOnce();
  });

  it("mentions the plan moving when the commit moved it", async () => {
    const ctx = fakeCtx({
      api: fakeClient({
        commitToolCard: async () => ({ summary: "Done", planUpdated: true }),
      } as never),
    });
    const nonce = await ctx.store.put({ tool: "t", input: {} });
    expect((await commitStored(ctx, nonce)).text).toContain("/day");
  });

  it("settles a dismissal durably and only once", async () => {
    const dismissToolCard = vi.fn(async () => {});
    const ctx = fakeCtx({ api: fakeClient({ dismissToolCard } as never) });
    const nonce = await ctx.store.put({ tool: "t", input: {} });

    expect((await dismissStored(ctx, nonce)).text).toContain(
      "Left it as it was",
    );
    expect((await dismissStored(ctx, nonce)).text).toContain("already settled");
    expect(dismissToolCard).toHaveBeenCalledOnce();
  });

  it("answers a missing nonce warmly rather than throwing", async () => {
    const ctx = fakeCtx();
    expect((await commitStored(ctx, "nope")).text).toContain("ask me again");
  });
});
