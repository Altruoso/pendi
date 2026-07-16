import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import {
  type LlmProvider,
  type LlmRequest,
  type LlmResponse,
  parseJsonLoose,
} from './llm-provider';

interface OpenRouterChatResponse {
  choices?: { message?: { content?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/**
 * OpenRouter provider — one adapter, many models: any OpenRouter model id
 * (`openai/gpt-oss-120b`, `google/gemini-2.5-flash-lite`, …) is just a model
 * string on this one provider, so the admin switch UI can trial models per
 * feature with no further code.
 *
 * Single-shot completions use OpenRouter's OpenAI-compatible
 * `/chat/completions`. Structured output uses `response_format: json_schema`
 * plus `provider.require_parameters` so OpenRouter only routes to backend
 * hosts that actually honor the schema (it multiplexes each model across many
 * hosts, not all of which support structured output).
 *
 * The chat agent loop runs through {@link agentClient}: OpenRouter also
 * exposes an Anthropic-Messages-compatible `/messages` endpoint (streaming,
 * tools, thinking — verified), so the official Anthropic SDK drives it with
 * just a baseURL + key swap and `@pendi/agent` stays untouched.
 *
 * Configured from `OPEN_ROUTER_API_KEY` (or `OPENROUTER_API_KEY`); dormant +
 * hidden when unset.
 */
@Injectable()
export class OpenRouterProvider implements LlmProvider {
  readonly id = 'openrouter';
  private readonly logger = new Logger(OpenRouterProvider.name);
  private readonly apiKey: string | undefined;
  private readonly baseUrl: string;
  private agent: Anthropic | null = null;

  constructor(config: ConfigService) {
    // Empty-string-safe (prod forwards optional vars as `${VAR:-}`).
    this.apiKey =
      config.get<string>('OPEN_ROUTER_API_KEY')?.trim() ||
      config.get<string>('OPENROUTER_API_KEY')?.trim() ||
      undefined;
    this.baseUrl = (
      config.get<string>('PENDI_OPENROUTER_BASE_URL')?.trim() ||
      'https://openrouter.ai/api/v1'
    ).replace(/\/+$/, '');
  }

  isConfigured(): boolean {
    return !!this.apiKey;
  }

  /** Anthropic-SDK client pointed at OpenRouter's `/messages` compat endpoint,
   *  for the streaming tool-use chat loop. Null when no key is set.
   *  The SDK itself appends `/v1/messages`, so its baseURL is the REST base
   *  minus the trailing `/v1` (https://openrouter.ai/api). */
  agentClient(): Anthropic | null {
    if (!this.apiKey) return null;
    this.agent ??= new Anthropic({
      apiKey: this.apiKey,
      baseURL: this.baseUrl.replace(/\/v1$/, ''),
    });
    return this.agent;
  }

  async complete(req: LlmRequest): Promise<LlmResponse> {
    if (!this.apiKey) throw new Error('OpenRouter provider is not configured');

    // Belt and braces for structured output (mirrors the Anthropic adapter):
    // the schema ALSO rides in the system prompt, because a routed host can
    // ignore `response_format` and reply in prose. parseJsonLoose + the
    // caller's Zod check remain the real gate.
    const system = req.json
      ? `${req.system ?? ''}\n\nReturn ONLY a JSON object conforming to this JSON Schema — no prose, no markdown fences:\n${JSON.stringify(req.json.schema)}`.trim()
      : req.system;
    const messages = [
      ...(system ? [{ role: 'system', content: system }] : []),
      ...req.messages,
    ];
    const body: Record<string, unknown> = {
      model: req.model,
      messages,
      max_tokens: req.maxTokens,
      ...(req.temperature !== undefined
        ? { temperature: req.temperature }
        : {}),
    };
    if (req.json) {
      body.response_format = {
        type: 'json_schema',
        json_schema: {
          name: req.json.name,
          strict: true,
          schema: req.json.schema,
        },
      };
      // OpenRouter fans a model out across many backend hosts; only route to
      // ones that support every requested parameter (i.e. the schema).
      body.provider = { require_parameters: true };
      // Reasoning models burn max_tokens on thought before the JSON — a
      // classification-sized cap then truncates to EMPTY content
      // (finish_reason: length). Keep reasoning minimal on schema'd calls;
      // `enabled:false` is rejected by models that can't switch it off.
      body.reasoning = { effort: 'low' };
    }

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
    });

    const raw = await res.text();
    if (!res.ok) {
      this.logger.warn(`OpenRouter ${res.status} (${req.model}) → ${raw}`);
      throw new Error(`OpenRouter ${res.status}: ${raw.slice(0, 200)}`);
    }
    let data: OpenRouterChatResponse;
    try {
      // OpenRouter pads slow responses with leading whitespace keep-alives;
      // JSON.parse tolerates it.
      data = JSON.parse(raw) as OpenRouterChatResponse;
    } catch {
      throw new Error('OpenRouter: response body was not valid JSON');
    }
    const text = data.choices?.[0]?.message?.content ?? '';
    return {
      text,
      json: req.json ? parseJsonLoose(text) : undefined,
      provider: this.id,
      model: req.model,
      usage: data.usage
        ? {
            inputTokens: data.usage.prompt_tokens ?? 0,
            outputTokens: data.usage.completion_tokens ?? 0,
          }
        : undefined,
    };
  }
}
