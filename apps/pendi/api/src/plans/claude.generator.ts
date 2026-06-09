import { Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { generateDayPlan } from '@pendi/engine';
import {
  GeneratedDayPlan,
  type GenerateDayPlanRequest,
  type WeatherSummary,
} from '@pendi/types';
import type { PlanGenerator } from './plan-generator';

/**
 * Claude wraps the engine: the energy curve + blocks are computed deterministically,
 * then Claude rewrites the recommendation copy + greeting in Pendi's warm voice.
 * On any failure it falls back to the engine's own copy — the science never changes.
 */
export class ClaudeGenerator implements PlanGenerator {
  private readonly logger = new Logger(ClaudeGenerator.name);
  private readonly client: Anthropic;

  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey });
  }

  async generate(
    req: GenerateDayPlanRequest,
    weather?: WeatherSummary,
  ): Promise<GeneratedDayPlan> {
    const base = generateDayPlan(req.profile, req.date, weather, req.history);
    try {
      const system =
        "You are Pendi, a warm, calm day-planning companion. Rewrite each block's " +
        'recommendation and the intro greeting to feel personal and encouraging — never ' +
        'pushy, never guilt or streaks. Keep each recommendation to 1–2 sentences. Honor ' +
        "the block's kind and the person's interests/amenities. Return ONLY JSON.";
      const payload = {
        profile: req.profile,
        intro: base.intro,
        blocks: base.blocks.map((b) => ({
          id: b.id,
          kind: b.kind,
          title: b.title,
          energy: b.energy,
          interest: b.interest,
          recommendation: b.recommendation,
        })),
      };
      const msg = await this.client.messages.create({
        model: 'claude-haiku-4-5',
        max_tokens: 1500,
        system,
        messages: [
          {
            role: 'user',
            content:
              'Rewrite the copy for this day. Return JSON exactly as ' +
              '{"intro": string, "blocks": [{"id": string, "recommendation": string}]}.\n\n' +
              JSON.stringify(payload),
          },
        ],
      });
      const text = msg.content
        .map((c) => (c.type === 'text' ? c.text : ''))
        .join('');
      const json = JSON.parse(
        text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1),
      ) as {
        intro?: string;
        blocks?: { id: string; recommendation: string }[];
      };
      const byId = new Map(json.blocks?.map((b) => [b.id, b.recommendation]));
      const merged: GeneratedDayPlan = {
        ...base,
        intro: json.intro || base.intro,
        blocks: base.blocks.map((b) => ({
          ...b,
          recommendation: byId.get(b.id) || b.recommendation,
        })),
      };
      return GeneratedDayPlan.parse(merged);
    } catch (err) {
      this.logger.warn(
        `Claude generation failed (${(err as Error).message}) — using heuristic copy.`,
      );
      return base;
    }
  }
}
