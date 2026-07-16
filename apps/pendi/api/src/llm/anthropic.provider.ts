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
 * Anthropic (Claude) provider. Structured output is requested by embedding the
 * JSON schema in the system prompt and parsing the reply — version-proof across
 * SDK releases and valid on every Claude model, with the caller's Zod check as
 * the real gate. (Claude's native `output_config.format` could replace this
 * later; prompt-embedding keeps the seam dependency-light for now.) Configured
 * from `ANTHROPIC_API_KEY`; dormant + hidden when that's unset.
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

  /** The native Anthropic client — drives the chat agent loop directly. */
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
