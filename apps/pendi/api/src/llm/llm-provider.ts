/**
 * The model-hub provider seam: every LLM provider is a strategy behind this one
 * interface, so a feature can be re-pointed with no change to its service.
 *
 * Scoped to request/response "fill this form" calls — classification,
 * enrichment, short judges. Streaming tool-use chat has its own path in
 * `@pendi/agent` and is deliberately not modelled here.
 */

export type LlmRole = 'system' | 'user' | 'assistant';

export interface LlmMessage {
  role: LlmRole;
  content: string;
}

/** A draft 2020-12 subset, which is all every provider here accepts. */
export interface LlmJsonSchema {
  name: string;
  schema: Record<string, unknown>;
}

export interface LlmRequest {
  /** Provider-specific; the hub fills it from the feature's route. */
  model: string;
  system?: string;
  messages: LlmMessage[];
  maxTokens: number;
  /** 0–2. Absent leaves the provider's own default. */
  temperature?: number;
  /** Present asks the provider to shape its reply to this schema. */
  json?: LlmJsonSchema;
}

/** One completion's usage, normalized across providers. */
export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface LlmResponse {
  text: string;
  /** Present only when `json` was asked for AND the reply parsed cleanly. */
  json?: unknown;
  provider: string;
  model: string;
  /** Absent when the provider reports none. */
  usage?: LlmUsage;
}

export interface LlmProvider {
  /** The id routes and logs are written in terms of. */
  readonly id: string;
  isConfigured(): boolean;
  /** Non-streaming. Throws on transport or API error. */
  complete(req: LlmRequest): Promise<LlmResponse>;
  /**
   * An Anthropic-Messages-compatible client for the streaming tool-use loop in
   * `@pendi/agent` — natively, or through a provider's `/messages` compat
   * endpoint. Absent or null means this provider cannot serve the `chat`
   * feature at all, and the hub scopes chat's route candidates accordingly.
   */
  agentClient?(): import('@anthropic-ai/sdk').default | null;
}

/**
 * The first balanced-looking JSON object in a model reply, tolerating leading
 * prose or a fence a model adds even when asked for bare JSON. `undefined` when
 * nothing parses, which is the caller's cue to use its deterministic floor.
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
 * Strips the `$schema` header `z.toJSONSchema(...)` emits: some OpenAI-compatible
 * `response_format` validators reject the key outright.
 */
export function jsonSchemaBody(
  schema: Record<string, unknown>,
): Record<string, unknown> {
  const copy = { ...schema };
  delete copy.$schema;
  return copy;
}
