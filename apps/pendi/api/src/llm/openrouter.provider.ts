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
 * One adapter, many models: every OpenRouter model id is just a model string on
 * this provider, so the admin switch UI can trial models per feature with no
 * further code.
 *
 * Completions go through the OpenAI-compatible `/chat/completions`, while the
 * chat agent loop goes through {@link agentClient} — OpenRouter also serves an
 * Anthropic-Messages-compatible `/messages`, so the Anthropic SDK drives it on a
 * baseURL swap and `@pendi/agent` stays untouched.
 *
 * Dormant and hidden unless `OPEN_ROUTER_API_KEY` (or `OPENROUTER_API_KEY`) is
 * set.
 */
@Injectable()
export class OpenRouterProvider implements LlmProvider {
  readonly id = 'openrouter';
  private readonly logger = new Logger(OpenRouterProvider.name);
  private readonly apiKey: string | undefined;
  private readonly baseUrl: string;
  private agent: Anthropic | null = null;

  constructor(config: ConfigService) {
    // Empty-string-safe: prod forwards optional vars as `${VAR:-}`.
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

  /** Null when no key is set. The SDK appends `/v1/messages` itself, so its
   *  baseURL is the REST base MINUS the trailing `/v1`. */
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

    // The schema ALSO rides in the system prompt, because a routed host can
    // ignore `response_format` and answer in prose. `parseJsonLoose` and the
    // caller's Zod check are still the real gate.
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
      // One model fans out across many backend hosts, not all of which honour a
      // schema; this routes only to those that support every parameter sent.
      body.provider = { require_parameters: true };
      // A reasoning model spends `max_tokens` on thought before the JSON, so a
      // classification-sized cap truncates the content to EMPTY. `enabled:false`
      // is rejected by models that cannot switch reasoning off, hence low.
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
      // Slow responses arrive padded with whitespace keep-alives, which
      // `JSON.parse` tolerates.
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
