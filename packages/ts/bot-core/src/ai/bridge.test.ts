import { describe, expect, it, vi } from "vitest";
import { PendiAiError, PendiApiError } from "@pendi/client";
import type { ChatStreamEvent, ClientClock } from "@pendi/types";
import type { ZoneContext } from "../ctx";
import { DISCORD_LIMITS } from "../limits";
import type { Reply, ReplyCapabilities } from "../replies";
import {
  RICH_CAPS,
  RecordingReplyPort,
  fakeClient,
  fakeCtx,
  scripted,
} from "../testing/fakes";
import { nowMinutes, today } from "../time";
import { commitStored, dismissStored, runAiTurn } from "./bridge";

/** A platform that has actually declared what it draws. The default fixture
 *  caps supply no `limits`, so they report the conservative one card and ten
 *  select rows — right as a floor, and not what a real rich adapter passes. */
const CARD_CAPS: ReplyCapabilities = { ...RICH_CAPS, limits: DISCORD_LIMITS };

/** A ctx whose chatStream replays a scripted event sequence. */
function ctxWithStream(
  events: ChatStreamEvent[],
  extra = {},
  caps?: ReplyCapabilities,
  zone?: ZoneContext,
) {
  const port = new RecordingReplyPort();
  const seen: { lookups?: boolean; client?: ClientClock } = {};
  const ctx = fakeCtx({
    reply: port,
    ...(caps ? { caps } : {}),
    ...(zone ? { zone } : {}),
    api: fakeClient({
      chatStream: ((
        _msg: string,
        _sig?: AbortSignal,
        _health?: unknown,
        opts?: { lookups?: boolean; client?: ClientClock },
      ) => {
        seen.lookups = opts?.lookups;
        seen.client = opts?.client;
        return scripted(events);
      }) as never,
      ...extra,
    }),
  });
  return { ctx, port, seen };
}

/** Somebody standing in `timezone` at `atMs`, wherever the bot host is. */
function standingIn(timezone: string | undefined, atMs: number): ZoneContext {
  const at = new Date(atMs);
  return {
    ...(timezone ? { timezone } : {}),
    today: () => today(timezone, at),
    nowMin: () => nowMinutes(timezone, at),
    nowMs: () => atMs,
    shouldMentionGuess: () => false,
  };
}

/** 23:30 UTC: already Wednesday in Auckland, still Tuesday afternoon in
 *  Honolulu. No host is in both zones, so a turn stamped with the host's clock
 *  cannot answer for both people. */
const ACROSS_MIDNIGHT_MS = Date.parse("2026-08-11T23:30:00.000Z");

describe("runAiTurn", () => {
  it("tells the server this caller cannot answer lookups", async () => {
    // Not politeness: without `lookups: false` the server waits on an answer a
    // bot can never give, and the turn stalls instead of degrading.
    const { ctx, seen } = ctxWithStream([{ type: "done" }]);
    await runAiTurn(ctx, "hello");
    expect(seen.lookups).toBe(false);
  });

  it("stamps the turn with the person's wall clock, not the host's", async () => {
    const auckland = ctxWithStream(
      [{ type: "done" }],
      {},
      undefined,
      standingIn("Pacific/Auckland", ACROSS_MIDNIGHT_MS),
    );
    await runAiTurn(auckland.ctx, "add this for today");
    expect(auckland.seen.client).toEqual({
      localTime: "2026-08-12 11:30",
      weekday: "Wednesday",
      timezone: "Pacific/Auckland",
    });

    const honolulu = ctxWithStream(
      [{ type: "done" }],
      {},
      undefined,
      standingIn("Pacific/Honolulu", ACROSS_MIDNIGHT_MS),
    );
    await runAiTurn(honolulu.ctx, "add this for today");
    expect(honolulu.seen.client).toEqual({
      localTime: "2026-08-11 13:30",
      weekday: "Tuesday",
      timezone: "Pacific/Honolulu",
    });
  });

  it("says it has no clock when no zone resolved", async () => {
    // Explicitly none, not merely absent: absent means "stamp me with the
    // caller's clock", and the caller is a host the user has never been near.
    // The server then falls back to the zone it holds for this person.
    const { ctx, seen } = ctxWithStream(
      [{ type: "done" }],
      {},
      undefined,
      standingIn(undefined, ACROSS_MIDNIGHT_MS),
    );
    await runAiTurn(ctx, "hello");
    expect(seen.client).toBeNull();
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

  it("never shows an internal tool identifier to a person", async () => {
    // De-underscoring is a thin disguise: "set understanding narrative" is
    // still the backend leaking into the UI.
    const { ctx, port } = ctxWithStream([
      { type: "tool_start", name: "set_understanding_narrative" },
      { type: "done" },
    ]);
    await runAiTurn(ctx, "x");
    const shown = [...port.updates, port.final]
      .map((r) => r?.text ?? "")
      .join("\n");
    expect(shown).not.toContain("understanding");
    expect(shown).not.toContain("_");
    expect(shown).toContain("Working on that");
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

  it("does not let a commit-less card steal the slot from a real offer", async () => {
    // The bug: a legacy card with no commit occupied the inline slot while
    // leaving `final.actions` undefined, so the NEXT preview — seeing no
    // actions — took the slot again and overwrote it. Two changes offered, one
    // shown, and the one that vanished was the actionable one.
    const legacy: ChatStreamEvent = {
      type: "tool_result",
      name: "x",
      summary: "s",
      card: {
        kind: "preview",
        anchor: "block",
        action: "create",
        title: "Legacy, no commit",
        fields: [],
      },
    };
    const real: ChatStreamEvent = {
      type: "tool_result",
      name: "add_event",
      summary: "proposed",
      card: {
        kind: "preview",
        anchor: "block",
        action: "create",
        title: "Real offer",
        fields: [],
        commit: { tool: "add_event", input: { a: 1 } },
      },
    };

    const { ctx, port } = ctxWithStream([legacy, real, { type: "done" }]);
    await runAiTurn(ctx, "x");

    // The actionable one takes the inline slot, buttons and all.
    expect(port.final?.card?.title).toBe("Real offer");
    expect(port.final?.actions).toHaveLength(2);
    // And the legacy card is still shown, not silently dropped.
    const titles = (port.final?.followUps ?? []).map((f) => f.card?.title);
    expect(titles).toContain("Legacy, no commit");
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

  it("gives every AI affordance a runnable fallback, not a description", async () => {
    // The commands' own guard (commands.test.ts) defers these three to here,
    // because a nonce cannot be typed: the honest door for a preview on a
    // button-less surface is the conversational one, and /pendi is a real
    // command that carries it.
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
          fields: [],
          commit: { tool: "add_event", input: { title: "Gym" } },
        },
      },
      {
        type: "tool_result",
        name: "search_media",
        summary: "2 hits",
        card: {
          kind: "media_picker",
          items: [
            {
              title: "Frieren",
              mediaKind: "anime",
              commit: { tool: "track_media", input: { id: "1" } },
            },
          ],
        },
      },
      { type: "done" },
    ]);
    await runAiTurn(ctx, "x");

    const collect = (r: Reply | undefined): string[] => {
      if (!r) return [];
      return [
        ...(r.actions ?? []).map((a) => a.textFallback),
        ...(r.choices?.options ?? []).map((o) => o.textFallback ?? ""),
        ...(r.followUps ?? []).flatMap(collect),
      ];
    };

    const lines = collect(port.final);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      // A typed command, never "Confirm: …" or a raw nonce.
      expect(line, line).toMatch(/^\/(pendi|playlist) \S/);
      expect(line).not.toMatch(/^(Confirm|Skip|Add):/);
    }
    // And specifically the doors we intend.
    expect(lines).toContain("/pendi yes — Gym at 18:00");
    expect(lines).toContain("/pendi not that one");
    expect(lines).toContain("/playlist add Frieren");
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

  it("shows the picker's artwork, inset, beside the rows it is choosing between", async () => {
    // The server sends `imageUrl` with every tile and the bridge used to drop
    // it, which is how "which Frieren?" arrived as a list of identical words.
    const { ctx, port } = ctxWithStream(
      [
        {
          type: "tool_result",
          name: "search_media",
          summary: "2 hits",
          card: {
            kind: "media_picker",
            items: [
              {
                title: "Frieren",
                mediaKind: "anime",
                subtitle: "2023",
                imageUrl: "https://art.test/1.jpg",
                commit: { tool: "track_media", input: { id: "1" } },
              },
              {
                title: "Frieren OVA",
                mediaKind: "anime",
                imageUrl: "https://art.test/2.jpg",
                commit: { tool: "track_media", input: { id: "2" } },
              },
            ],
          },
        },
        { type: "done" },
      ],
      {},
      CARD_CAPS,
    );
    await runAiTurn(ctx, "add frieren");

    const picker = (port.final?.followUps ?? [])[0];
    const cards = [picker?.card, ...(picker?.cards ?? [])];
    expect(cards).toHaveLength(2);
    // In the same order as the options, so the third poster belongs to the
    // third row rather than to whichever one happened to be built first.
    expect(cards.map((c) => c?.title)).toEqual(
      picker?.choices?.options.map((o) => o.label),
    );
    for (const card of cards) {
      // `inset`: several tiles at full width stop being a list of choices.
      expect(card?.image?.prominence).toBe("inset");
    }
    expect(cards[0]?.image?.url).toBe("https://art.test/1.jpg");
    expect(cards[0]?.subtitle).toBe("2023");
  });

  it("never trades a way to pick for a picture it cannot draw", async () => {
    // Twelve tiles on caps reporting one card: one poster, and still twelve
    // ways to choose. An option is a door; a card is decoration.
    const items = Array.from({ length: 12 }, (_, i) => ({
      title: `Match ${i}`,
      mediaKind: "anime" as const,
      imageUrl: `https://art.test/${i}.jpg`,
      commit: { tool: "track_media", input: { id: String(i) } },
    }));
    const { ctx, port } = ctxWithStream(
      [
        {
          type: "tool_result",
          name: "search_media",
          summary: "12 hits",
          card: { kind: "media_picker", items },
        },
        { type: "done" },
      ],
      {},
      // Draws ONE card and takes twenty-five select rows. That asymmetry is the
      // test: the two are bounded independently, so running out of pictures
      // never costs somebody a way to choose.
      { ...RICH_CAPS, limits: { ...DISCORD_LIMITS, cards: 1 } },
    );
    await runAiTurn(ctx, "add something");

    const picker = (port.final?.followUps ?? [])[0];
    expect(picker?.choices?.options).toHaveLength(12);
    expect([picker?.card, ...(picker?.cards ?? [])]).toHaveLength(1);
  });

  it("parks a store entry only for the tiles it actually offers", async () => {
    // The bound is BEFORE the loop, not left to `degrade` after it: every
    // option offered costs a pending-store write, and forty of them to show
    // twenty-five is work done purely to be thrown away. `runAiTurn` does not
    // degrade, so what comes back is what the bridge itself decided.
    const items = Array.from({ length: 40 }, (_, i) => ({
      title: `Match ${i}`,
      mediaKind: "anime" as const,
      commit: { tool: "track_media", input: { id: String(i) } },
    }));
    const { ctx, port } = ctxWithStream(
      [
        {
          type: "tool_result",
          name: "search_media",
          summary: "40 hits",
          card: { kind: "media_picker", items },
        },
        { type: "done" },
      ],
      {},
      CARD_CAPS,
    );
    await runAiTurn(ctx, "add something");

    const picker = (port.final?.followUps ?? [])[0];
    expect(picker?.choices?.options).toHaveLength(DISCORD_LIMITS.choiceOptions);
  });

  it("shows a preview's artwork at full width — one change, shown properly", async () => {
    const { ctx, port } = ctxWithStream([
      {
        type: "tool_result",
        name: "track_media",
        summary: "ready",
        card: {
          kind: "preview",
          anchor: "media",
          action: "create",
          title: "Frieren",
          fields: [],
          imageUrl: "https://art.test/frieren.jpg",
          commit: { tool: "track_media", input: { id: "1" } },
        },
      },
      { type: "done" },
    ]);
    await runAiTurn(ctx, "add frieren");

    expect(port.final?.card?.image).toMatchObject({
      url: "https://art.test/frieren.jpg",
      prominence: "hero",
      alt: "Frieren",
    });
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
    // The property is "no sell", and it is asserted as one rather than as a
    // phrase. This used to pin the literal "comes back shortly", which made the
    // test a record of one wording — it passed for the sentence it was written
    // against and would have passed for a sentence that had quietly grown a
    // sell, as long as those three words survived.
    expect(reply?.actions ?? []).toHaveLength(0);
    for (const sell of ["upgrade", "subscription", "see plans", "checkout"]) {
      expect(reply?.text.toLowerCase(), sell).not.toContain(sell);
    }
    // And it says WHEN it comes back, in whatever words: "you have reached a
    // limit" with no horizon on it is the half of the message that sends
    // somebody looking for a way to pay, which is the sell arriving by omission.
    expect(reply?.text).toMatch(/frees up|comes back/);
  });

  it("says a turn is already in flight on 409 — as the client ACTUALLY throws it", async () => {
    // `chatStream` does not build a PendiApiError for anything but 402/429: it
    // throws a plain Error with this exact message. A branch written against
    // `instanceof PendiApiError` never fired, and this reply was dead code.
    const reply = await turnThatThrows(
      new Error("Pendi API 409 Conflict for /chat"),
    );
    expect(reply?.text).toContain("mid-thought");
  });

  it("still handles a typed 409, for when the client is fixed", async () => {
    const reply = await turnThatThrows(new PendiApiError(409, "busy"));
    expect(reply?.text).toContain("mid-thought");
  });

  it("does not read a 500 as a 409", async () => {
    const reply = await turnThatThrows(
      new Error("Pendi API 500 Internal Server Error for /chat"),
    );
    expect(reply?.text).toContain("lost my thread");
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
    expect(commitToolCard).toHaveBeenCalledWith(
      { tool: "add_event", input: { a: 1 } },
      {
        localTime: "2026-08-11 10:00",
        weekday: "Tuesday",
        timezone: "Asia/Kolkata",
      },
    );

    // Single-use: a double tap must not commit twice.
    const second = await commitStored(ctx, nonce);
    expect(second.text).toContain("already settled or expired");
    expect(commitToolCard).toHaveBeenCalledOnce();
  });

  it("mentions the plan moving without claiming to know WHICH day", async () => {
    // `ChatCommitResult.planUpdated` is a bare boolean. Naming today was a
    // guess, and wrong for every commit that shifted tomorrow.
    const ctx = fakeCtx({
      api: fakeClient({
        commitToolCard: async () => ({ summary: "Done", planUpdated: true }),
      } as never),
    });
    const nonce = await ctx.store.put({ tool: "t", input: {} });
    const reply = await commitStored(ctx, nonce);
    expect(reply.text).toContain("/day");
    expect(reply.text).not.toContain("2026-08-11");
    expect(reply.text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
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

  it("commits against the person's wall clock, not the host's", async () => {
    const commitToolCard = vi.fn(async () => ({
      summary: "Added Gym at 18:00",
      planUpdated: false,
    }));
    const ctx = fakeCtx({
      api: fakeClient({ commitToolCard } as never),
      zone: standingIn("Pacific/Auckland", ACROSS_MIDNIGHT_MS),
    });
    const nonce = await ctx.store.put({ tool: "add_event", input: { a: 1 } });

    await commitStored(ctx, nonce);
    expect(commitToolCard).toHaveBeenCalledWith(
      { tool: "add_event", input: { a: 1 } },
      {
        localTime: "2026-08-12 11:30",
        weekday: "Wednesday",
        timezone: "Pacific/Auckland",
      },
    );
  });

  it("says it has no clock when committing with no zone resolved", async () => {
    const commitToolCard = vi.fn(async () => ({
      summary: "Done",
      planUpdated: false,
    }));
    const ctx = fakeCtx({
      api: fakeClient({ commitToolCard } as never),
      zone: standingIn(undefined, ACROSS_MIDNIGHT_MS),
    });
    const nonce = await ctx.store.put({ tool: "t", input: {} });

    await commitStored(ctx, nonce);
    expect(commitToolCard).toHaveBeenCalledWith({ tool: "t", input: {} }, null);
  });

  it("answers a missing nonce warmly rather than throwing", async () => {
    const ctx = fakeCtx();
    expect((await commitStored(ctx, "nope")).text).toContain("ask me again");
  });
});
