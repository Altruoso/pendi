/**
 * The agentic chat turn, runtime-free: it streams through a `ChatSink`,
 * dispatches tools against a `ToolCtx`, loops until the model is done, persists
 * the exchange, and reports mutated dates.
 *
 * Two SDK constraints shape it. The forced `tool_choice: { type: 'any' }` retry
 * MUST drop `thinking` for that one call, and the persona carries a
 * `cache_control` breakpoint so prompt caching still hits.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type { ChatMessage, ChatToolUse } from "@pendi/types";
import type { ToolCtx } from "./ports.js";
import type { ChatSink } from "./events.js";
import { localDay } from "./clock.js";
import { PERSONA } from "./persona.js";
import { CHAT_TOOLS, runLlmTool } from "./tools/index.js";
import { toolFailureReason } from "./tools/tool-error.js";

const MAX_LOOPS = 8;
/** The replay window each turn loads. */
export const HISTORY_LIMIT = 30;

/** Almost every mutating tool commits on `confirm: true`. The exceptions here
 *  gate on `apply: true` instead, because their `confirm` is a slot-lock OBJECT
 *  a re-issue must keep intact. **Keep this in lockstep with the tools.** */
const APPLY_GATED_TOOLS = new Set(["update_exam_plan"]);

/** The model's original call plus the tool's OWN write flag forced on. Shared
 *  with the commit endpoint so both force the same one — a blind `confirm: true`
 *  clobbers an apply-gated tool's `confirm` object. */
export function commitInputFor(
  name: string,
  input: unknown,
): Record<string, unknown> {
  const base = { ...(input as Record<string, unknown>) };
  return APPLY_GATED_TOOLS.has(name)
    ? { ...base, apply: true }
    : { ...base, confirm: true };
}

export interface ChatTurnDeps {
  /** A ready Anthropic client (the caller checked availability/keys). */
  client: Anthropic;
  model: string;
  /** Bound user/profile/health + the tool ports. */
  ctx: ToolCtx;
  /** Transport sink — receives every event this turn emits. */
  sink: ChatSink;
  /** Pre-built volatile context block (`buildContextBlock`). */
  context: string;
  /** Conversation so far, oldest→newest (`ChatMessageRepository.history`). */
  history: ChatMessage[];
  /** Persist this turn (the user message + the assistant message w/ raw record). */
  persist: (turn: {
    userText: string;
    assistantText: string;
    tools: ChatToolUse[];
    raw?: Anthropic.MessageParam[];
  }) => Promise<void>;
  /** Optional failure hook (the server logs via its Nest Logger). */
  onError?: (err: unknown) => void;
  /** Optional per-model-call hook, fired once for each completed model request
   *  (a turn loops up to MAX_LOOPS times). The hosted server uses it to meter
   *  hub usage; the on-device path omits it. */
  onModelCall?: (call: {
    ok: boolean;
    latencyMs: number;
    inputTokens: number;
    outputTokens: number;
  }) => void;
  /** Optional abort signal — aborts the in-flight model request (the
   *  on-device generator wires the caller's signal here). */
  signal?: AbortSignal;
  /** Optional mid-turn budget guard, checked before each CONTINUATION model call
   *  (never the first — the request-start gate already vetted budget). Returning
   *  false stops the loop GRACEFULLY (persists the partial + closes with `done`),
   *  so the hosted path halts a turn that has burned the user's token budget
   *  without an abort-throw. Bounds a single turn's overshoot. */
  beforeModelCall?: () => boolean | Promise<boolean>;
  /** Automatic web lookups, chosen per provider by the caller:
   *  - `"native"` — Anthropic's server-side `web_search` tool (Anthropic-direct
   *    routes: hosted `anthropic` provider + on-device BYOK).
   *  - `"plugin"` — OpenRouter's model-agnostic web plugin, riding in the
   *    request body. Their `/messages` endpoint fans a model across upstreams
   *    that don't all take Anthropic server tools (Bedrock has none), so the
   *    plugin — which grounds BEFORE the model regardless of upstream — is the
   *    only shape that works for every routed model.
   *  Omitted/false = no web search. */
  webSearch?: "native" | "plugin" | false;
}

/** Per-turn cap on server-side searches — cost guard, not a capability knob
 *  (simple lookups use 1–3; the model stops early on its own). */
const WEB_SEARCH_MAX_USES = 5;

/** The basic (non-dynamic-filtering) variant on purpose: it works on every
 *  web-search-capable Claude model incl. Haiku 4.5 (BYOK users pick their own
 *  model), and never provisions the code-execution sandbox that the
 *  `web_search_20260209` variant runs its result filtering in. */
const WEB_SEARCH_TOOL: Anthropic.ToolUnion = {
  type: "web_search_20250305",
  name: "web_search",
  max_uses: WEB_SEARCH_MAX_USES,
};

/** The `YYYY-MM-DD` `iso` fell on in `zone`. `localDay(ctx)` answers what day
 *  it is NOW and so cannot date a past instant; with no zone to read one in,
 *  the instant goes undated rather than dated in UTC. */
function dayIn(iso: string, zone: string | undefined): string | undefined {
  if (!zone) return undefined;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return undefined;
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(at);
  } catch {
    return undefined;
  }
}

/** Folded into a user message rather than pushed as one: a standalone message
 *  between an assistant `tool_use` and its `tool_result` is a provider error. */
const dayStamp = (day: string, isToday: boolean) =>
  `[server note: sent ${isToday ? `today, ${day}` : `on ${day}`} — the user's local date.]\n\n`;

/**
 * Run one agentic turn for `message`. Emits `text`/`tool_start`/`tool_result`/
 * `plan_updated` through the sink, always closing with `done` (and `error`
 * first if the turn threw). Never rejects.
 */
export async function runChatTurn(
  message: string,
  deps: ChatTurnDeps,
): Promise<void> {
  const { client, model, ctx, sink, context, history } = deps;
  const mutated = new Set<string>();
  const toolLog: ChatToolUse[] = [];
  let assistantText = "";
  try {
    // Replay history so the model's in-context past SHOWS real tool calling.
    // Text-only replay taught it that prose claims are how edits happen —
    // recent assistant turns therefore splice their raw provider blocks
    // (tool_use + tool_result) back in verbatim; older or raw-less turns
    // fall back to clean text with a user-side summary note.
    const RAW_REPLAY_TURNS = 6;
    const rawEligible = new Set(
      history
        .map((m, i) => ({ m, i }))
        .filter(
          ({ m }) =>
            m.role === "assistant" && Array.isArray(m.raw) && m.raw.length,
        )
        .slice(-RAW_REPLAY_TURNS)
        .map(({ i }) => i),
    );
    const messages: Anthropic.MessageParam[] = [];
    let pendingToolNote = "";
    // A replayed thread reads as one undated sitting, so mark where the day
    // CHANGES — and always the live message, so today sits beside the thing
    // being answered and not only in the system block.
    const today = localDay(ctx);
    const zone = ctx.clock?.timezone ?? ctx.profile?.location?.timezone;
    let stampedDay = today;
    history.forEach((m, i) => {
      if (m.role === "assistant") {
        if (rawEligible.has(i)) {
          messages.push(...(m.raw as Anthropic.MessageParam[]));
          return;
        }
        // Strip the legacy "[actions taken: …]" lines older threads carry
        // inside the stored text — the model imitates anything it sees.
        const cleanText = m.text
          .replace(/\[actions taken:[^\]]*\]/gi, "")
          .trim();
        messages.push({ role: "assistant", content: cleanText || "…" });
        if (m.tools?.length) {
          pendingToolNote = `[server note: your previous reply executed these tools — ${m.tools
            .map((t) => t.summary)
            .join("; ")}. Their effects are already applied.]\n\n`;
        }
      } else {
        const day = dayIn(m.createdAt, zone);
        let dayNote = "";
        if (day && day !== stampedDay) {
          dayNote = dayStamp(day, day === today);
          stampedDay = day;
        }
        messages.push({
          role: "user",
          content: `${dayNote}${pendingToolNote}${m.text || "…"}`,
        });
        pendingToolNote = "";
      }
    });
    messages.push({
      role: "user",
      content: `${dayStamp(today, true)}${pendingToolNote}${message}`,
    });
    // Everything pushed past this point is this turn's raw record.
    const rawStart = messages.length;

    const system: Anthropic.TextBlockParam[] = [
      {
        type: "text",
        text: PERSONA,
        cache_control: { type: "ephemeral" },
      },
      {
        type: "text",
        text: `Current context (refreshed each turn):\n${context}`,
      },
    ];

    // Failure shape this guards: the model ANSWERS with prose that claims a
    // change ("Done — …", "now runs 18:30") or accepts a proposal turn,
    // while calling zero tools. One deterministic retry: tool_choice "any"
    // physically forces a tool call (thinking must be off for that request).
    const isAffirmative =
      message.trim().length <= 120 &&
      /^(yes|yeah|yep|sure|ok(ay)?|please|do it|go ahead|sounds good|fit|perfect|alright)\b/i.test(
        message.trim(),
      );
    const CLAIM_RE =
      /(^|[.!]\s*)(done|fixed|sorted|all set)\b|\b(i('|’)ve|i have|just|now) (added|moved|removed|updated|swapped|rescheduled|placed|set|shifted|cleared)\b|\bnow (runs|starts|sits)\b/i;
    let toolsThisTurn = 0;
    let forceToolsNext = false;
    let nudged = false;
    let finalContent: Anthropic.ContentBlock[] | null = null;
    const tools: Anthropic.ToolUnion[] =
      deps.webSearch === "native"
        ? [...CHAT_TOOLS, WEB_SEARCH_TOOL]
        : CHAT_TOOLS;
    for (let loop = 0; loop < MAX_LOOPS; loop++) {
      // Mid-turn budget stop: the first call always runs (start-gate vetted it);
      // a continuation call that would push past the token budget stops the loop
      // gracefully so the partial answer is still streamed + persisted below.
      if (loop > 0 && deps.beforeModelCall && !(await deps.beforeModelCall())) {
        const note =
          "\n\n(Pausing here for now. You've reached your Pendi AI limit, which resets soon.)";
        // Append to assistantText too, so the persisted + replayed message
        // matches what the user actually saw streamed.
        assistantText += note;
        sink.emit({ type: "text", delta: note });
        break;
      }
      const forced = forceToolsNext;
      forceToolsNext = false;
      const openStream = () => {
        const s = client.messages.stream(
          {
            model,
            max_tokens: 8000,
            // Forced tool choice is incompatible with thinking — the
            // corrective retry trades thought for a guaranteed tool call.
            ...(forced
              ? { tool_choice: { type: "any" as const } }
              : { thinking: { type: "adaptive" as const } }),
            system,
            tools,
            messages,
            // OpenRouter's web plugin — an extra body field their /messages
            // endpoint reads and Anthropic never sees (the SDK passes unknown
            // params through). Engine is left on auto: native provider search
            // where the upstream supports it, Exa otherwise.
            ...(deps.webSearch === "plugin"
              ? { plugins: [{ id: "web" }] }
              : {}),
          } as Anthropic.MessageStreamParams,
          deps.signal ? { signal: deps.signal } : undefined,
        );
        s.on("text", (delta) => {
          assistantText += delta;
          sink.emit({ type: "text", delta });
        });
        // Surface each server-side search as it starts, so the UI shows a live
        // "working" chip through the pause instead of a silently stalled stream.
        s.on("streamEvent", (ev) => {
          if (
            ev.type === "content_block_start" &&
            ev.content_block.type === "server_tool_use" &&
            ev.content_block.name === "web_search"
          ) {
            sink.emit({ type: "tool_start", name: "web_search" });
          }
        });
        return s;
      };
      // A gateway can drop a stream mid-flight and take the whole turn with it
      // ("stream closed before completion"). Measured against OpenRouter's
      // /messages endpoint with the full tool set: google/gemini-2.5-flash-lite
      // dropped roughly two calls in three, openai/gpt-oss-120b none. One
      // retry, and ONLY while the dead call streamed nothing — text already on
      // screen must never be re-streamed, so a mid-answer drop still surfaces.
      let msg: Anthropic.Message | undefined;
      const textAtCallStart = assistantText.length;
      let callStart = Date.now();
      for (let attempt = 0; ; attempt++) {
        callStart = Date.now();
        try {
          msg = await openStream().finalMessage();
          break;
        } catch (err) {
          // A failed model call still meters (ok:false, no usage) — otherwise
          // the hub only ever records successes and the dashboard's chat error
          // rate reads 100% healthy through a provider outage.
          deps.onModelCall?.({
            ok: false,
            latencyMs: Date.now() - callStart,
            inputTokens: 0,
            outputTokens: 0,
          });
          // A 4xx is the request itself being wrong (bad key, unsupported
          // param) — deterministic, so a retry only doubles the wait.
          const status = (err as { status?: number }).status;
          const retryable =
            attempt === 0 &&
            assistantText.length === textAtCallStart &&
            !deps.signal?.aborted &&
            !(typeof status === "number" && status >= 400 && status < 500);
          // No `onError` on a recovered drop — that hook means "the turn
          // failed", and this one didn't. The ok:false meter above is the
          // signal a flaky provider shows up as.
          if (!retryable) throw err;
        }
      }
      deps.onModelCall?.({
        ok: true,
        latencyMs: Date.now() - callStart,
        inputTokens: msg.usage.input_tokens,
        outputTokens: msg.usage.output_tokens,
      });
      // Settle each of this call's completed searches into a chip: the sink
      // event closes the "working" indicator live, and the toolLog entry makes
      // the chip survive a reload. Server-side searches already ran — there is
      // nothing to execute client-side.
      for (const b of msg.content) {
        if (b.type !== "server_tool_use" || b.name !== "web_search") continue;
        const query = (b.input as { query?: unknown } | null)?.query;
        const summary =
          typeof query === "string" && query
            ? `Searched the web: “${query}”`
            : "Searched the web";
        toolLog.push({ name: "web_search", summary });
        sink.emit({ type: "tool_result", name: "web_search", summary });
      }
      // A long-running server-tool loop can pause mid-turn — re-send the
      // paused assistant message unchanged and the API resumes where it left
      // off. Without this, a paused search turn would read as a finished one.
      if (msg.stop_reason === "pause_turn") {
        messages.push({ role: "assistant", content: msg.content });
        continue;
      }
      const toolUses = msg.content.filter(
        (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
      );
      if (!toolUses.length) {
        const claimsAction = CLAIM_RE.test(assistantText);
        // A reply that ENDS on a question is a legitimate zero-tool turn: the
        // Life-anchor contract requires asking for missing form fields before
        // creating anything. Prose that CLAIMS a change still always nudges.
        const asksQuestion = /\?\s*$/.test(assistantText.trim());
        if (
          toolsThisTurn === 0 &&
          !nudged &&
          (claimsAction || (isAffirmative && !asksQuestion))
        ) {
          nudged = true;
          forceToolsNext = true;
          messages.push({ role: "assistant", content: msg.content });
          messages.push({
            role: "user",
            content:
              "[server note: the user's last message required action, but your reply changed nothing — no tool ran. If they just confirmed a change you previewed, re-call that same tool now with confirm:true to commit it. Otherwise make the change with the proper tool calls (get_day_plan first if you need fresh uids), then confirm in one short sentence. If genuinely nothing should change, say so plainly instead of claiming an edit. If you cannot act because required Life-anchor fields are missing, ask for them plainly instead — never claim a create you haven't made.]",
          });
          continue;
        }
        finalContent = msg.content;
        break;
      }
      toolsThisTurn += toolUses.length;

      messages.push({ role: "assistant", content: msg.content });
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const tu of toolUses) {
        sink.emit({ type: "tool_start", name: tu.name });
        try {
          const outcome = await runLlmTool(tu.name, ctx, tu.input);
          // A preview card carries the exact call that commits IT alone, so a
          // per-card Confirm re-issues just this one tool with confirm:true —
          // instead of a vague "yes" that would commit every pending preview in
          // the turn (the reported "one confirm added four entries" bug).
          //
          // `commitInput` is folded in over the model's arguments so the frozen
          // call can also carry what the TOOL learned while previewing — which
          // row it was actually looking at. Without it the commit re-resolves
          // its target and can act on a different one than the person read.
          const card =
            outcome.card?.kind === "preview"
              ? {
                  ...outcome.card,
                  commit: {
                    tool: tu.name,
                    // The write flag is applied LAST, over the merged
                    // arguments — so what the tool learned still overrides what
                    // the model sent, but neither can unset the flag. Merging
                    // `commitInput` after `commitInputFor` instead would let a
                    // `confirm: false` freeze a card that commits nothing,
                    // leaving the gate standing only on the commit sites'
                    // re-application — which reads as redundant and would take
                    // the gate with it the day somebody tidies it away.
                    input: commitInputFor(tu.name, {
                      ...(tu.input as Record<string, unknown>),
                      ...(outcome.commitInput ?? {}),
                    }),
                  },
                }
              : outcome.card;
          toolLog.push({
            name: tu.name,
            summary: outcome.summary,
            ...(card ? { card } : {}),
          });
          if (outcome.mutatedDate) mutated.add(outcome.mutatedDate);
          sink.emit({
            type: "tool_result",
            name: tu.name,
            summary: outcome.summary,
            ...(card ? { card } : {}),
          });
          results.push({
            type: "tool_result",
            tool_use_id: tu.id,
            content: JSON.stringify(outcome.result).slice(0, 8000),
          });
        } catch (err) {
          // A legible one-liner, not the ZodError's JSON dump: the model needs
          // the field + allowed values to make its retry DIFFER, and the user
          // sees this same string on the tool chip.
          const why = toolFailureReason(err, tu.input);
          sink.emit({
            type: "tool_result",
            name: tu.name,
            summary: `Couldn't ${tu.name}: ${why}`,
          });
          results.push({
            type: "tool_result",
            tool_use_id: tu.id,
            content: `Error: ${why}`,
            is_error: true,
          });
        }
      }
      messages.push({ role: "user", content: results });
    }

    if (mutated.size) sink.emit({ type: "plan_updated", dates: [...mutated] });

    // Persist the provider-format record of this turn (minus thinking
    // blocks — droppable across turns) so future replays show the real
    // tool_use/tool_result sequence instead of prose claims.
    const stripThinking = (
      m: Anthropic.MessageParam,
    ): Anthropic.MessageParam =>
      Array.isArray(m.content)
        ? {
            ...m,
            content: m.content.filter(
              (b) =>
                (b as { type?: string }).type !== "thinking" &&
                (b as { type?: string }).type !== "redacted_thinking",
            ),
          }
        : m;
    const rawTurn = messages
      .slice(rawStart)
      .map(stripThinking)
      .filter((m) => !Array.isArray(m.content) || m.content.length > 0);
    // The final tool-less response never got pushed onto `messages` —
    // append exactly THAT content (not the accumulated text, which would
    // duplicate prose already inside earlier blocks).
    if (finalContent) {
      const closer = stripThinking({
        role: "assistant",
        content: finalContent,
      });
      if (Array.isArray(closer.content) && closer.content.length) {
        rawTurn.push(closer);
      }
    } else if (rawTurn.length && rawTurn[rawTurn.length - 1].role === "user") {
      // MAX_LOOPS exhausted mid-tools: close on an assistant message so the
      // spliced replay keeps strict alternation.
      rawTurn.push({
        role: "assistant",
        content: assistantText.trim() || "…",
      });
    }

    await deps.persist({
      userText: message,
      assistantText: assistantText.trim() || "(adjusted your plan)",
      tools: toolLog,
      raw: rawTurn.length ? rawTurn : undefined,
    });
  } catch (err) {
    deps.onError?.(err);
    sink.emit({
      type: "error",
      message: "Something hiccuped on my side — try that once more?",
    });
  } finally {
    sink.emit({ type: "done" });
  }
}
