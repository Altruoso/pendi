/**
 * The model-hub provider seam. Every LLM provider (Anthropic, Sarvam, …) is a
 * strategy behind this one interface, so a feature can be pointed at a
 * different provider/model with zero change to the calling service.
 *
 * The request shape is deliberately the small, provider-neutral surface our
 * request/response features actually need — a system prompt, a few messages, a
 * token cap, and an optional JSON schema for structured output. Streaming +
 * tool-use chat is intentionally out of scope here (it has its own path in
 * `@pendi/agent`); this seam is for "fill this form" calls: classification,
 * enrichment, short judges.
 */

export type LlmRole = 'system' | 'user' | 'assistant';

export interface LlmMessage {
  role: LlmRole;
  content: string;
}

/** A JSON Schema (draft 2020-12 subset) the provider should constrain output to. */
export interface LlmJsonSchema {
  /** Short identifier for the schema (Sarvam names it; Anthropic embeds it). */
  name: string;
  /** The JSON Schema object — usually produced by `z.toJSONSchema(...)`. */
  schema: Record<string, unknown>;
}

export interface LlmRequest {
  /** Provider-specific model id; the hub fills this from the feature's route. */
  model: string;
  /** Optional system prompt. */
  system?: string;
  /** User/assistant turns (classification uses a single user turn). */
  messages: LlmMessage[];
  /** Hard output cap. */
  maxTokens: number;
  /** 0–2; omitted = the provider's own default. */
  temperature?: number;
  /** When set, the provider returns JSON shaped by this schema. */
  json?: LlmJsonSchema;
}

/** Token usage for one completion, normalized across providers. */
export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface LlmResponse {
  /** Raw assistant text (the model's reply — JSON or prose). */
  text: string;
  /** Parsed object when `json` was requested and the reply parsed cleanly. */
  json?: unknown;
  /** Which provider served the call (for logging / telemetry). */
  provider: string;
  /** The model that served it. */
  model: string;
  /** Token usage when the provider reports it. */
  usage?: LlmUsage;
}

export interface LlmProvider {
  /** Stable id used in routes and logs: 'anthropic' | 'sarvam' | 'openrouter'. */
  readonly id: string;
  /** True once an API key is configured for this provider. */
  isConfigured(): boolean;
  /** Run a single (non-streaming) completion. Throws on transport/API error. */
  complete(req: LlmRequest): Promise<LlmResponse>;
  /**
   * An Anthropic-Messages-compatible SDK client, when this provider can drive
   * the streaming tool-use chat loop in `@pendi/agent` (Anthropic natively;
   * OpenRouter via its `/messages` compat endpoint). Absent/null = the
   * provider can't serve the `chat` feature — the hub scopes chat's route
   * candidates to providers that implement this.
   */
  agentClient?(): import('@anthropic-ai/sdk').default | null;
}

/**
 * Pull the first balanced-looking JSON object out of a model reply and parse it.
 * Tolerates leading prose or a ```json fence a model might add even when asked
 * for bare JSON. Returns undefined when nothing parses — the caller then falls
 * back to its deterministic floor.
 */
export function parseJsonLoose(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

/**
 * Strip the `$schema` header that `z.toJSONSchema(...)` emits — some
 * OpenAI-compatible `response_format` validators (Sarvam's included) reject the
 * key. The body is otherwise a clean, strict-compatible schema.
 */
export function jsonSchemaBody(
  schema: Record<string, unknown>,
): Record<string, unknown> {
  const copy = { ...schema };
  delete copy.$schema;
  return copy;
}
