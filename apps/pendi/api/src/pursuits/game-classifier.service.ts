import { Injectable, Logger, Optional } from '@nestjs/common';
import { z } from 'zod';
import { ClassifyGameResponse } from '@pendi/types';
import { classifyGameHeuristic } from '@pendi/engine';
import { EntitlementService } from '@pendi/billing';
import { CacheService } from '../cache/cache.service';
import { ModelHubService } from '../llm/model-hub.service';
import { jsonSchemaBody } from '../llm/llm-provider';

/** What the model returns for a game — we set aiAvailable / hltb ourselves. */
const GameClassifyLlmOutput = ClassifyGameResponse.pick({
  disposition: true,
  reason: true,
  tags: true,
});
const GAME_CLASSIFY_SCHEMA = jsonSchemaBody(
  z.toJSONSchema(GameClassifyLlmOutput) as Record<string, unknown>,
);

/**
 * Is a game an open-ended setup (amenity) or a finishable story (pursuit)?
 * The serious-leisure criterion (docs/GOALS.md): an amenity is a repeatable
 * need-satisfaction engine without a terminal state — Gran Turismo on a sim
 * rig, Beat Saber on a headset; Silksong is a story with an ending. Keyword
 * heuristic floor works keyless; the configured provider (Sarvam by default,
 * Claude as fallback) refines via the model hub. Answers cache by title —
 * "Gran Turismo 7" is the same answer for everyone.
 */
@Injectable()
export class GameClassifierService {
  private readonly logger = new Logger(GameClassifierService.name);

  constructor(
    private readonly cache: CacheService,
    private readonly hub: ModelHubService,
    @Optional() private readonly ent?: EntitlementService,
  ) {}

  get aiAvailable(): boolean {
    return this.hub.isAvailable('game-classify');
  }

  /** Whether the paid AI refinement may run: entitled AND within budget. The
   *  heuristic classification is always returned regardless (AI.md); a 429
   *  degrades to it. Open-access / no entitlement layer → allowed. */
  private async aiAllowed(userId?: string): Promise<boolean> {
    if (!this.ent || !userId) return true;
    if (!(await this.ent.isAiEntitled(userId))) return false;
    try {
      await this.ent.enforceRateLimit(userId);
      return true;
    } catch {
      return false;
    }
  }

  async classify(
    title: string,
    userId?: string,
  ): Promise<ClassifyGameResponse> {
    const h = classifyGameHeuristic(title);
    const aiAvailable = this.hub.isAvailable('game-classify');
    const heuristic: ClassifyGameResponse = {
      disposition: h.disposition,
      reason:
        h.disposition === 'amenity'
          ? 'Looks like a repeatable setup — sessions, not an ending.'
          : '',
      aiAvailable,
      tags: h.tags,
    };
    if (!aiAvailable) return heuristic;
    // Heuristic disposition is the open floor; AI refinement is the paid layer, so
    // an unentitled / over-budget user keeps the heuristic (aiAvailable:false)
    // instead of a 402 that would kill open-ended marking + the amenity chip.
    if (!(await this.aiAllowed(userId)))
      return { ...heuristic, aiAvailable: false };
    const cacheKey = `game:classify:v1:${title.trim().toLowerCase()}`;
    const cached = await this.cache.getJson<ClassifyGameResponse>(cacheKey);
    if (cached) return { ...cached, aiAvailable: true };
    try {
      const res = await this.hub.complete(
        'game-classify',
        {
          maxTokens: 250,
          system:
            'Classify a video game for a day-planning app using the serious-leisure criterion. ' +
            '"amenity" = a repeatable need-satisfaction engine with NO terminal state — racing/flight sims, ' +
            'sandbox builders, live-service/competitive multiplayer, fitness/rhythm games (casual leisure: ' +
            'sessions forever, nothing to finish). "pursuit" = a narrative or campaign game with a real ending ' +
            'or 100%-able finish line (project-based leisure: it can be completed). "either" only when it ' +
            'genuinely supports both (e.g. a story game with a strong endless mode). ' +
            'Return ONLY JSON: {"disposition":"amenity|pursuit|either","reason":string,"tags":string[]} — ' +
            'reason is one warm sentence; tags are lowercase capability markers (sim, racing, vr, cardio, ' +
            'sandbox, multiplayer, live-service, narrative, metroidvania…).',
          messages: [{ role: 'user', content: `Game: ${title}` }],
          json: { name: 'game_classification', schema: GAME_CLASSIFY_SCHEMA },
        },
        userId,
      );
      const out = GameClassifyLlmOutput.safeParse(res?.json);
      if (!out.success) return heuristic;
      const merged: ClassifyGameResponse = {
        // The model's "either" defers to a confident heuristic hit.
        disposition:
          out.data.disposition === 'either' &&
          heuristic.disposition === 'amenity'
            ? 'amenity'
            : out.data.disposition,
        reason: (out.data.reason || heuristic.reason).slice(0, 200),
        aiAvailable: true,
        tags: [...new Set([...heuristic.tags, ...out.data.tags])].slice(0, 8),
      };
      await this.cache.setJson(cacheKey, merged, 7 * 24 * 3600);
      return merged;
    } catch (err) {
      this.logger.warn(`Game classify failed: ${(err as Error).message}`);
      return heuristic;
    }
  }
}
