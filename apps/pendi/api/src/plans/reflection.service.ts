import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { createHash } from 'node:crypto';
import type { BalanceReflectionResponse, QuotaReport } from '@pendi/types';
import { ProfileRepository } from '../profile/profile.repository';
import { CacheService } from '../cache/cache.service';
import { PlansService } from './plans.service';

/**
 * One warm sentence about how a cycle's hours landed — the caption under the
 * balance donut. The numbers and states are the engine's; the AI only finds
 * the human angle, informed by age and the profile bio so the observation
 * fits the person's actual life (a light-obligations day reads differently
 * for a student than for someone retired). Keyless deployments get a short
 * deterministic line instead; answers cache by input hash.
 */
@Injectable()
export class ReflectionService {
  private readonly logger = new Logger(ReflectionService.name);
  private readonly client: Anthropic | null;
  private readonly model: string;

  constructor(
    config: ConfigService,
    private readonly profiles: ProfileRepository,
    private readonly plans: PlansService,
    private readonly cache: CacheService,
  ) {
    const key = config.get<string>('ANTHROPIC_API_KEY');
    this.client = key ? new Anthropic({ apiKey: key }) : null;
    this.model =
      config.get<string>('PENDI_SUGGEST_MODEL') ?? 'claude-haiku-4-5';
  }

  async reflect(
    userId: string,
    date: string,
  ): Promise<BalanceReflectionResponse> {
    const profile = await this.profiles.get(userId);
    if (!profile) throw new NotFoundException('No profile yet');
    const [day] = await this.plans.balanceHistory(userId, date, date);
    if (!day) return { date, text: '', aiAvailable: this.client !== null };

    const h = (min: number) => Math.round(min / 6) / 10;
    const youTime = day.quota?.youTime.plannedMin ?? 0;
    const social = day.balance.connectionMin ?? 0;
    const facts = {
      date,
      hours: {
        sleep: h(day.balance.sleepMin),
        obligations: h(day.balance.obligatedMin),
        youTime: h(youTime),
        social: h(social),
      },
      targets: day.quota
        ? {
            sleep: {
              h: h(day.quota.sleep.targetMin),
              state: day.quota.sleep.state,
              source: profile.quotas?.sleepMin != null ? 'user' : 'suggested',
            },
            youTime: {
              h: h(day.quota.youTime.targetMin),
              state: day.quota.youTime.state,
              source: profile.quotas?.youTimeMin != null ? 'user' : 'suggested',
            },
            obligationsMax: day.quota.obligated
              ? {
                  h: h(day.quota.obligated.maxMin),
                  state: day.quota.obligated.state,
                  source:
                    profile.quotas?.obligatedMaxMin != null
                      ? 'user'
                      : 'suggested',
                }
              : undefined,
          }
        : undefined,
      age: profile.age,
      bio: profile.bio ?? null,
    };

    const fallback = this.heuristic(day.quota);
    if (!this.client) return { date, text: fallback, aiAvailable: false };

    const hash = createHash('sha256')
      .update(JSON.stringify(facts))
      .digest('hex')
      .slice(0, 20);
    const cacheKey = `balance:reflect:v1:${userId}:${date}:${hash}`;
    const cached = await this.cache.getJson<string>(cacheKey);
    if (cached) return { date, text: cached, aiAvailable: true };

    try {
      const msg = await this.client.messages.create({
        model: this.model,
        max_tokens: 120,
        system:
          'You are Pendi, a warm, calm day-planning companion. Given one cycle of hours ' +
          '(sleep, obligations, you-time, social) against soft targets, write ONE sentence ' +
          '(under 30 words) reflecting on how the day is shaped. Rules: observe, never ' +
          'prescribe or diagnose; suggest at most, never push; no exclamation marks; no ' +
          "praise-speak. Targets marked source:'user' are the person's own and canonical; " +
          "'suggested' ones are research defaults — treat them as gentle context only. Read " +
          'age and bio for life situation: for someone of working or school age with a ' +
          'conventional job or studies, an unusually light obligations day may note softly ' +
          'that structure has its own comfort — long stretches without it can leave a person ' +
          'feeling adrift. But if the bio suggests retirement, running their own business, ' +
          'freelancing, caregiving, a sabbatical, or anything that blurs the work-life line, ' +
          'do NOT moralize about light obligations — their shape is theirs. Social time: ' +
          'humans need connection regardless of introversion — very little of it across days ' +
          'can isolate; a great deal can crowd out the quiet needed to hear oneself. Sleep ' +
          'under target gets care, not blame. Plenty of you-time is never a problem. If the ' +
          'date is in the past, use past tense. Return ONLY the sentence, no quotes.',
        messages: [{ role: 'user', content: JSON.stringify(facts) }],
      });
      const text = msg.content
        .map((c) => (c.type === 'text' ? c.text : ''))
        .join('')
        .trim()
        .replace(/^["']|["']$/g, '')
        .slice(0, 240);
      if (!text) return { date, text: fallback, aiAvailable: true };
      await this.cache.setJson(cacheKey, text, 48 * 3600);
      return { date, text, aiAvailable: true };
    } catch (err) {
      this.logger.warn(`Reflection failed: ${(err as Error).message}`);
      return { date, text: fallback, aiAvailable: true };
    }
  }

  /** Keyless floor: one deterministic line from the engine's states. */
  private heuristic(quota?: QuotaReport): string {
    if (!quota) return '';
    if (quota.sleep.state === 'under') {
      return 'Short on sleep this cycle — be gentle with the evening.';
    }
    if (quota.youTime.state === 'under') {
      return 'You-time ran tight — guard a gap where you can.';
    }
    if (quota.obligated?.state === 'over') {
      return 'A heavy load this cycle — an honest day, not a failing one.';
    }
    return 'A well-shaped cycle — sleep, obligations and you-time all found room.';
  }
}
