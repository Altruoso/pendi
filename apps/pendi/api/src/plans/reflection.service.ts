import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { createHash } from 'node:crypto';
import type { BalanceReflectionResponse, QuotaReport } from '@pendi/types';
import { HealthSnapshotRepository } from '@pendi/data';
import { ProfileRepository } from '../profile/profile.repository';
import { CacheService } from '../cache/cache.service';
import { EntitlementService } from '@pendi/billing';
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
    private readonly healthSnapshots: HealthSnapshotRepository,
    private readonly cache: CacheService,
    private readonly ent: EntitlementService,
  ) {
    const key = config.get<string>('ANTHROPIC_API_KEY');
    this.client = key ? new Anthropic({ apiKey: key }) : null;
    this.model =
      config.get<string>('PENDI_SUGGEST_MODEL')?.trim() || 'claude-haiku-4-5';
  }

  async reflect(
    userId: string,
    date: string,
    clientToday?: string,
  ): Promise<BalanceReflectionResponse> {
    // Tense anchors on the CLIENT's local date when given (containers run
    // UTC; the user's today is what matters).
    const anchor = clientToday ?? new Date().toISOString().slice(0, 10);
    const tense: 'past' | 'today' | 'future' =
      date < anchor ? 'past' : date > anchor ? 'future' : 'today';
    const profile = await this.profiles.get(userId);
    if (!profile) throw new NotFoundException('No profile yet');
    const [day] = await this.plans.balanceHistory(userId, date, date);
    if (!day) return { date, text: '', aiAvailable: this.client !== null };

    const h = (min: number) => Math.round(min / 6) / 10;
    const youTime = day.quota?.youTime.plannedMin ?? 0;
    const social =
      day.quota?.social.plannedMin ?? day.balance.connectionMin ?? 0;
    // Reality over allotment: where the phone measured the night, the
    // measured number speaks — the plan is only the fallback.
    const snapshot = await this.healthSnapshots.get(userId).catch(() => null);
    const sleptActual =
      snapshot?.nights.find((n) => n.date === date)?.asleepMin ?? null;
    const facts = {
      date,
      tense,
      hours: {
        sleepPlanned: h(day.balance.sleepMin),
        sleepMeasured: sleptActual != null ? h(sleptActual) : null,
        obligations: h(day.balance.obligatedMin),
        freeDay: day.quota?.obligated?.loaded === false,
        youTimeSolo: h(youTime),
        social: h(social),
        // User-logged reality (reality over allotment, like measured sleep).
        socialLogged:
          day.actuals?.socialMin != null ? h(day.actuals.socialMin) : null,
        youTimeLogged:
          day.actuals?.youTimeMin != null ? h(day.actuals.youTimeMin) : null,
        // The leisure lens: restorative-character hours across all budgets.
        leisure: day.quota?.leisure
          ? {
              h: h(day.quota.leisure.plannedMin),
              state: day.quota.leisure.state,
            }
          : null,
        // Body movement, plus deliberate practice PER STREAM (never summed).
        movement: day.quota?.movement
          ? {
              h: h(day.quota.movement.plannedMin),
              state: day.quota.movement.state,
            }
          : null,
        practice:
          day.balance.practice?.map((p) => ({
            label: p.label,
            h: h(p.minutes),
          })) ?? null,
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
            social: {
              h: h(day.quota.social.targetMin),
              state: day.quota.social.state,
              source: profile.quotas?.socialMin != null ? 'user' : 'suggested',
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
      personality: profile.personality ?? null,
    };

    const fallback = this.heuristic(day.quota, sleptActual, tense);
    // Hosted-AI reflection is gated; an unentitled user gets the deterministic
    // heuristic caption (the Free floor), never a hard failure or an upsell.
    if (!this.client || !(await this.ent.isAiEntitled(userId)))
      return { date, text: fallback, aiAvailable: false };

    const hash = createHash('sha256')
      .update(JSON.stringify(facts))
      .digest('hex')
      .slice(0, 20);
    const cacheKey = `balance:reflect:v2:${userId}:${date}:${hash}`;
    const cached = await this.cache.getJson<string>(cacheKey);
    if (cached) return { date, text: cached, aiAvailable: true };

    // The Claude call below costs credits, so rate-limit it like chat (a cache hit
    // above is free and skips this). Over budget / burst spike → the deterministic
    // caption, never a hard 429 — reflection is ambient copy, not a user action.
    try {
      await this.ent.enforceRateLimit(userId);
    } catch {
      return { date, text: fallback, aiAvailable: false };
    }

    try {
      const msg = await this.client.messages.create({
        model: this.model,
        max_tokens: 120,
        system:
          'You are Pendi, a warm, calm day-planning companion. Given one cycle of hours ' +
          '(sleep, obligations, you-time, social) against soft targets, write ONE sentence ' +
          '(under 30 words) reflecting on how the day is shaped. THE FIRST RULE IS TENSE — ' +
          'the user message starts with TENSE=…, and the sentence MUST be written in it: ' +
          'TENSE=today → present continuous, the day is STILL UNFOLDING ("Your day is ' +
          'holding steady obligations…", "You\'re carrying…") — past tense here is an ' +
          'error; TENSE=past → simple past ("Your day held…"); TENSE=future → it is only ' +
          'a plan, not a fact — conditional/plan-speak ("The plan ahead would hold…", ' +
          '"Tuesday is set to carry…"). Then: observe, never ' +
          'prescribe or diagnose; suggest at most, never push; no exclamation marks; no ' +
          "praise-speak. Targets marked source:'user' are the person's own and canonical; " +
          "'suggested' ones are research defaults — treat them as gentle context only. Read " +
          'age and bio for life situation: for someone of working or school age with a ' +
          'conventional job or studies, an unusually light obligations day may note softly ' +
          'that structure has its own comfort — long stretches without it can leave a person ' +
          'feeling adrift. But if the bio suggests retirement, running their own business, ' +
          'freelancing, caregiving, a sabbatical, or anything that blurs the work-life line, ' +
          'do NOT moralize about light obligations — their shape is theirs. freeDay:true ' +
          "means the person's OWN schedule holds nothing obligated that cycle — free days " +
          'are defined by their commitments alone; never say "weekend" or assume societal ' +
          'calendars. Social time is its own category (never part of you-time): humans need ' +
          'connection regardless of introversion — very little across days can isolate; a ' +
          'great deal can crowd out the quiet needed to hear oneself; a user social target ' +
          'of 0 is a choice to respect in silence. socialLogged / youTimeLogged, when ' +
          'present, are hours the person explicitly recorded — like sleepMeasured, they beat ' +
          'the planned figures. personality, when set, weighs them: for an introvert, social ' +
          'hours are energy deliberately spent — acknowledge the effort warmly, never ' +
          'prescribe more, and thin social on their own say-so is fine; for an extrovert, ' +
          'solo you-time is the deliberate act — honor it when it appears, and a packed ' +
          'social day is their element, not an excess. Never name the trait back to them. ' +
          "hours.practice lists the day's deliberate-practice streams, EACH ITS OWN " +
          'envelope (~0.5–4 h per skill, Ericsson) — never sum them, never compare them to ' +
          'the workday; one stream past ~4 h may earn a warm note that rest is part of ' +
          'training. Movement none/thin on a rest day is rest. Speak to these only when it ' +
          'adds something kind. ' +
          'hours.leisure is the leisure LENS — restorative-character time across all ' +
          'budgets (a leisure work-meetup counts). Leisure is a need and a luxury at once: ' +
          'state none on a loaded day is circumstance (time poverty is real — never ' +
          'moralize it); state high is only worth a word as a soft pattern, never a ' +
          'verdict. ' +
          'sleepMeasured, when present, is what the ' +
          'device actually recorded — speak to it, not the planned figure. Sleep under ' +
          'target gets care, not blame. Plenty of you-time is never a problem. For past ' +
          'cycles the numbers reflect what actually happened (overrides applied); for ' +
          'future cycles every number is intention, not fact. ' +
          'Return ONLY the sentence, no quotes.',
        messages: [
          {
            role: 'user',
            content: `TENSE=${tense}\n${JSON.stringify(facts)}`,
          },
        ],
      });
      // Meter this gated hosted-AI call against the user's rolling budget, same
      // as chat — so an entitled user's total token spend is accounted honestly
      // (best-effort, never blocks the reflection).
      void this.ent
        .recordTokens(
          userId,
          (msg.usage?.input_tokens ?? 0) + (msg.usage?.output_tokens ?? 0),
        )
        .catch(() => undefined);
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
  private heuristic(
    quota?: QuotaReport,
    sleptActual?: number | null,
    tense: 'past' | 'today' | 'future' = 'today',
  ): string {
    if (!quota) return '';
    if (tense === 'future') {
      if (quota.sleep.state === 'under')
        return 'The plan ahead would run short on sleep — there is still time to soften it.';
      if (quota.youTime.state === 'under')
        return 'The plan ahead squeezes your you-time — a gap could still be guarded.';
      if (quota.obligated?.state === 'over')
        return 'The plan ahead runs heavy — it can still be thinned.';
      return 'The plan ahead holds its shape — rest, work and your own time all have room.';
    }
    const past = tense === 'past';
    if (sleptActual != null && sleptActual < quota.sleep.targetMin - 30) {
      return past
        ? 'That night ran short on sleep.'
        : 'Last night ran short — tonight can be gentle.';
    }
    if (quota.sleep.state === 'under') {
      return past
        ? 'Sleep ran short that cycle.'
        : 'Sleep is running short this cycle — the evening can still give it back.';
    }
    if (quota.youTime.state === 'under') {
      return past
        ? 'You-time ran tight that day.'
        : 'You-time is running tight — guard a gap where you can.';
    }
    if (quota.social.state === 'under' && quota.social.targetMin > 0) {
      return past
        ? 'Connection ran thin that day.'
        : 'Connection is running thin today — even a short call counts.';
    }
    if (quota.obligated?.state === 'over') {
      return past
        ? 'That was a heavy cycle — an honest one, not a failing one.'
        : 'Today is carrying a heavy load — an honest day, not a failing one.';
    }
    return past
      ? 'A well-shaped cycle — rest, work, company and your own time all found room.'
      : 'Today is holding its shape — rest, work, company and your own time all have room.';
  }
}
