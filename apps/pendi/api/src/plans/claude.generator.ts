import { Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import {
  GeneratedDayPlan,
  type HealthSnapshot,
  type OnboardingProfile,
} from '@pendi/types';
import type {
  PlanGenerator,
  RefineExtras,
  RefineUsage,
} from './plan-generator';
import { healthContextFor } from '@pendi/engine';

/**
 * Claude refines the deterministically-expanded day: it rewrites the
 * recommendation copy + greeting in Pendi's warm voice over the same blocks and
 * energy curve. On any failure it falls back to the engine's own copy — the
 * schedule + science never change.
 */
export class ClaudeGenerator implements PlanGenerator {
  readonly kind = 'claude';
  private readonly logger = new Logger(ClaudeGenerator.name);
  private readonly client: Anthropic;

  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey });
  }

  async refine(
    base: GeneratedDayPlan,
    profile: OnboardingProfile,
    health?: HealthSnapshot,
    extras?: RefineExtras,
    onUsage?: (usage: RefineUsage) => void,
  ): Promise<GeneratedDayPlan> {
    try {
      const system =
        "You are Pendi, a warm, calm day-planning companion. Rewrite each block's " +
        'recommendation and the intro greeting to feel personal and encouraging — never ' +
        'pushy, never guilt or streaks. Keep each recommendation to 1–2 sentences. Honor ' +
        "the block's kind and the person's interests/amenities. When a `health` section " +
        'is present it is real data from their device — let it color the copy naturally ' +
        '(acknowledge a short night gently, celebrate a finished workout, endorse the ' +
        'suggested nap), but never lecture, never diagnose, never shame. When a block ' +
        'belongs to a `pursuits` entry (a finite quest — finish a game/show/book), the ' +
        'copy may note warmly how close the ending is — celebrate distance covered, never ' +
        'scold distance left. If `quota` shows tight you-time, the tone is pressure-relief, ' +
        'not optimization. Return ONLY JSON.';
      // Pursuit/quota context joins the payload only when the day actually
      // touches it — keeps the Haiku payload lean on ordinary days.
      const pursuitDay =
        (extras?.pursuits?.length ?? 0) > 0 &&
        (base.blocks.some((b) => b.uid.startsWith('pursuit-')) ||
          extras!.pursuits!.some((p) => (p.distance ?? 1) <= 0.33));
      // The profile goes to the model for tone/context — but never the user's
      // precise saved places (home/gym coordinates). Strip them here; the chat
      // context and BYOK refine already curate their fields positively.
      // TODO: flip this payload to positive curation like agent/context.ts.
      const { places: _places, ...profileForModel } = profile;
      const payload = {
        profile: profileForModel,
        health: healthContextFor(health),
        ...(pursuitDay ? { pursuits: extras?.pursuits } : {}),
        ...(pursuitDay && base.quota ? { quota: base.quota } : {}),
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
      // Report usage so the caller meters this paid rewrite against the user's
      // rolling budget (previously the refine path spent tokens uncounted).
      onUsage?.({
        inputTokens: msg.usage?.input_tokens ?? 0,
        outputTokens: msg.usage?.output_tokens ?? 0,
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
