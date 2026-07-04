/**
 * The loop is transport-agnostic: instead of writing SSE directly, it emits
 * through a `ChatSink`. The server's sink writes `event:/data:` SSE frames; the
 * on-device client's sink pushes onto a queue an async-generator drains. These
 * shapes are byte-identical to the `ChatStreamEvent` union in `@pendi/types`,
 * so the wire protocol and the chat UI never change.
 */
import type { ChatCard } from "@pendi/types";

export type ChatEvent =
  | { type: "text"; delta: string }
  | { type: "tool_start"; name: string }
  | { type: "tool_result"; name: string; summary: string; card?: ChatCard }
  | { type: "plan_updated"; dates: string[] }
  | { type: "error"; message: string }
  | { type: "done" };

export interface ChatSink {
  emit(ev: ChatEvent): void;
}
