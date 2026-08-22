import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type LlmProvider,
  type LlmRequest,
  type LlmResponse,
  parseJsonLoose,
} from './llm-provider';

interface SarvamChatResponse {
  choices?: { message?: { content?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/**
 * An OpenAI-compatible chat-completions API behind an `api-subscription-key`
 * header. Dormant and hidden from the hub when `SARVAM_API_KEY` is unset.
 */
@Injectable()
export class SarvamProvider implements LlmProvider {
  readonly id = 'sarvam';
  private readonly logger = new Logger(SarvamProvider.name);
  private readonly apiKey: string | undefined;
  private readonly baseUrl: string;

  constructor(config: ConfigService) {
    // trim + `||`: prod forwards optional vars as `${VAR:-}`, and an empty key
    // must read as NO key rather than a present-but-blank one.
    this.apiKey = config.get<string>('SARVAM_API_KEY')?.trim() || undefined;
    this.baseUrl = (
      config.get<string>('PENDI_SARVAM_BASE_URL')?.trim() ||
      'https://api.sarvam.ai/v1'
    ).replace(/\/+$/, '');
  }

  isConfigured(): boolean {
    return !!this.apiKey;
  }

  async complete(req: LlmRequest): Promise<LlmResponse> {
    if (!this.apiKey) throw new Error('Sarvam provider is not configured');

    const messages = [
      ...(req.system ? [{ role: 'system', content: req.system }] : []),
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
        json_schema: { name: req.json.name, schema: req.json.schema },
      };
      // Otherwise `content` opens with a reasoning preamble instead of the
      // bare object the schema promised.
      body.reasoning_effort = null;
    }

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-subscription-key': this.apiKey,
      },
      body: JSON.stringify(body),
    });

    // Read once: the body is a stream, and the error path needs it too.
    const raw = await res.text();
    this.logger.log(`Sarvam ${res.status} (${req.model}) → ${raw}`);

    if (!res.ok) {
      throw new Error(`Sarvam ${res.status}: ${raw.slice(0, 200)}`);
    }
    let data: SarvamChatResponse;
    try {
      data = JSON.parse(raw) as SarvamChatResponse;
    } catch {
      throw new Error('Sarvam: response body was not valid JSON');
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
