import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { GameDisposition, type ClassifyGameResponse } from '@pendi/types';
import { classifyGameHeuristic } from '@pendi/engine';
import { CacheService } from '../cache/cache.service';

/**
 * Is a game an open-ended setup (amenity) or a finishable story (pursuit)?
 * The serious-leisure criterion (docs/GOALS.md): an amenity is a repeatable
 * need-satisfaction engine without a terminal state — Gran Turismo on a sim
 * rig, Beat Saber on a headset; Silksong is a story with an ending. Keyword
 * heuristic floor works keyless; Claude refines when configured. Answers
 * cache by title — "Gran Turismo 7" is the same answer for everyone.
 */
@Injectable()
export class GameClassifierService {
  private readonly logger = new Logger(GameClassifierService.name);
  private readonly client: Anthropic | null;
  private readonly model: string;

  constructor(
    config: ConfigService,
    private readonly cache: CacheService,
  ) {
    const key = config.get<string>('ANTHROPIC_API_KEY');
    this.client = key ? new Anthropic({ apiKey: key }) : null;
    this.model =
      config.get<string>('PENDI_SUGGEST_MODEL') ?? 'claude-haiku-4-5';
  }

  get aiAvailable(): boolean {
    return this.client !== null;
  }

  async classify(title: string): Promise<ClassifyGameResponse> {
    const h = classifyGameHeuristic(title);
    const heuristic: ClassifyGameResponse = {
      disposition: h.disposition,
      reason:
        h.disposition === 'amenity'
          ? 'Looks like a repeatable setup — sessions, not an ending.'
          : '',
      aiAvailable: this.aiAvailable,
      tags: h.tags,
    };
    if (!this.client) return heuristic;
    const cacheKey = `game:classify:v1:${title.trim().toLowerCase()}`;
    const cached = await this.cache.getJson<ClassifyGameResponse>(cacheKey);
    if (cached) return { ...cached, aiAvailable: true };
    try {
      const msg = await this.client.messages.create({
        model: this.model,
        max_tokens: 250,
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
      });
      const text = msg.content
        .map((c) => (c.type === 'text' ? c.text : ''))
        .join('');
      const json = JSON.parse(
        text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1),
      ) as { disposition?: string; reason?: string; tags?: string[] };
      const disposition = GameDisposition.safeParse(json.disposition);
      if (!disposition.success) return heuristic;
      const merged: ClassifyGameResponse = {
        // The LLM's "either" defers to a confident heuristic hit.
        disposition:
          disposition.data === 'either' && heuristic.disposition === 'amenity'
            ? 'amenity'
            : disposition.data,
        reason: (json.reason ?? heuristic.reason).slice(0, 200),
        aiAvailable: true,
        tags: [...new Set([...heuristic.tags, ...(json.tags ?? [])])].slice(
          0,
          8,
        ),
      };
      await this.cache.setJson(cacheKey, merged, 7 * 24 * 3600);
      return merged;
    } catch (err) {
      this.logger.warn(`Game classify failed: ${(err as Error).message}`);
      return heuristic;
    }
  }
}
