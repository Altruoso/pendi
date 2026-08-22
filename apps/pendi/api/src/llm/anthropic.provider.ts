import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import {
  type LlmProvider,
  type LlmRequest,
  type LlmResponse,
  parseJsonLoose,
} from './llm-provider';

/**
 * Structured output is requested by embedding the JSON schema in the system
 * prompt and parsing the reply — valid on every Claude model whatever the SDK
 * version, with the caller's Zod check as the real gate. Dormant and hidden
 * when `ANTHROPIC_API_KEY` is unset.
 */
@Injectable()
export class AnthropicProvider implements LlmProvider {
  readonly id = 'anthropic';
  private readonly client: Anthropic | null;

  constructor(config: ConfigService) {
    const key = config.get<string>('ANTHROPIC_API_KEY');
    this.client = key ? new Anthropic({ apiKey: key }) : null;
  }

  isConfigured(): boolean {
    return this.client !== null;
  }

  /** The native client, for the chat agent loop. */
  agentClient(): Anthropic | null {
    return this.client;
  }

  async complete(req: LlmRequest): Promise<LlmResponse> {
    if (!this.client) throw new Error('Anthropic provider is not configured');

    const system = req.json
      ? `${req.system ?? ''}\n\nReturn ONLY a JSON object conforming to this JSON Schema — no prose, no markdown fences:\n${JSON.stringify(req.json.schema)}`.trim()
      : req.system;

    const msg = await this.client.messages.create({
      model: req.model,
      max_tokens: req.maxTokens,
      ...(system ? { system } : {}),
      // Only forward temperature when explicitly asked — newer Claude models
      // reject the parameter, so the default path must omit it.
      ...(req.temperature !== undefined
        ? { temperature: req.temperature }
        : {}),
      messages: req.messages.map((m) => ({
        role:
          m.role === 'assistant' ? ('assistant' as const) : ('user' as const),
        content: m.content,
      })),
    });

    const text = msg.content
      .map((c) => (c.type === 'text' ? c.text : ''))
      .join('');
    return {
      text,
      json: req.json ? parseJsonLoose(text) : undefined,
      provider: this.id,
      model: req.model,
      usage: msg.usage
        ? {
            inputTokens: msg.usage.input_tokens,
            outputTokens: msg.usage.output_tokens,
          }
        : undefined,
    };
  }
}
