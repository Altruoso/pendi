/**
 * The loop is transport-agnostic: instead of writing SSE directly, it emits
 * through a `ChatSink`. The server's sink writes `event:/data:` SSE frames; the
 * on-device client's sink pushes onto a queue an async-generator drains. These
 * shapes are byte-identical to the `ChatStreamEvent` union in `@pendi/types`,
 * so the wire protocol and the chat UI never change.
 */
import type { ChatCard, MediaKind } from "@pendi/types";

export type ChatEvent =
  | { type: "text"; delta: string }
  | { type: "tool_start"; name: string }
  | { type: "tool_result"; name: string; summary: string; card?: ChatCard }
  | { type: "plan_updated"; dates: string[] }
  // Mid-turn client delegation (hosted only): emitted by the server's hybrid
  // mediaSearch port, never by the loop itself — the browser runs the keyless
  // lookup on the user's own IP and posts results back out-of-band.
  | { type: "lookup"; id: string; query: string; kind?: MediaKind }
  | { type: "error"; message: string }
  | { type: "done" };

export interface ChatSink {
  emit(ev: ChatEvent): void;
}
