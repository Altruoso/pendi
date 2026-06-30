import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import Anthropic from '@anthropic-ai/sdk';
import {
  AmenityCategory,
  AmenitySuggestion,
  EnrichAmenityResponse,
  ExamSuggestion,
  FeedSuggestion,
  GoalSuggestion,
  type AssessPlanResponse,
  type GenerateMotivationResponse,
  type GeneratedDayPlan,
  type OnboardingProfile,
  type SuggestKind,
  type SuggestResponse,
} from '@pendi/types';
import { inferAmenityTags } from '@pendi/engine';
import { CacheService } from '../cache/cache.service';
import { ModelHubService } from '../llm/model-hub.service';
import { jsonSchemaBody } from '../llm/llm-provider';

/** JSON Schema for the amenity-enrichment structured output (shared shape). */
const AMENITY_ENRICH_SCHEMA = jsonSchemaBody(
  z.toJSONSchema(EnrichAmenityResponse) as Record<string, unknown>,
);

/** Heuristic category for a free-text amenity label (AI refines when keyed). */
function inferCategory(label: string): AmenityCategory {
  const l = label.toLowerCase();
  if (
    /saber|supernatural|fitxr|ring fit|just dance|zwift|stardew|chess|valorant|minecraft|fortnite|golf/.test(
      l,
    )
  )
    return 'game';
  if (
    /quest|psvr|vive|index|switch|playstation|ps5|xbox|gaming pc|e-?reader|kindle|tablet|headphone|tv|monitor/.test(
      l,
    )
  )
    return 'tech';
  if (
    /gym|dumbbell|kettlebell|treadmill|elliptical|yoga|mat|rope|weights|barbell|bike trainer|running shoes/.test(
      l,
    )
  )
    return 'fitness';
  if (/park|trail|pool|court|beach|garden|lake/.test(l)) return 'outdoor';
  if (/kitchen|desk|balcony|terrace|bathtub|nook|room|studio/.test(l))
    return 'home';
  return 'other';
}

/**
 * Optional AI layer behind the "More ideas ✨" buttons and free-text amenity
 * tagging. No `ANTHROPIC_API_KEY` → curated presets still work; this simply
 * reports `aiAvailable: false` / falls back to keyword heuristics.
 */
@Injectable()
export class SuggestService {
  private readonly logger = new Logger(SuggestService.name);
  private readonly client: Anthropic | null;
  private readonly model: string;

  constructor(
    config: ConfigService,
    private readonly cache: CacheService,
    private readonly hub: ModelHubService,
  ) {
    const key = config.get<string>('ANTHROPIC_API_KEY');
    this.client = key ? new Anthropic({ apiKey: key }) : null;
    this.model =
      config.get<string>('PENDI_SUGGEST_MODEL')?.trim() || 'claude-haiku-4-5';
  }

  get aiAvailable(): boolean {
    return this.client !== null;
  }

  /** AI-personalized suggestions to supplement the curated presets. */
  async suggest(
    kind: SuggestKind,
    profile: OnboardingProfile,
  ): Promise<SuggestResponse> {
    const empty: SuggestResponse = {
      aiAvailable: this.aiAvailable,
      goals: [],
      amenities: [],
      feeds: [],
    };
    if (!this.client) return empty;

    const have =
      kind === 'goals'
        ? profile.goals.map((g) => g.label)
        : kind === 'amenities'
          ? profile.amenities.map((a) => a.label)
          : [];
    const shape =
      kind === 'goals'
        ? '{"items":[{"label":string,"category":"exercise|practice|create|play|read|social|relax|chores|other","durationMin":number,"cadencePerWeek":1-7,"preferredWindow":"morning|midday|afternoon|evening|anytime","blurb":string}]}'
        : kind === 'amenities'
          ? '{"items":[{"label":string,"category":"home|fitness|outdoor|tech|game|other","tags":string[],"blurb":string}]}'
          : '{"items":[{"title":string,"url":string,"blurb":string}]}';
    const ask =
      kind === 'goals'
        ? 'Suggest up to 6 NEW goals/hobbies/practices this person would plausibly love, given their age, location, amenities, and existing goals. Mix maintenance (fitness) and growth (skills, exams relevant to their age/region). Short warm blurbs.'
        : kind === 'amenities'
          ? 'Suggest up to 6 amenities (spaces, gear, games) this person likely has or would benefit from listing, given their goals and location. Tags are capability markers like "indoor","cardio","vr","art".'
          : 'Suggest up to 6 RSS/Atom feeds (real, well-known, working URLs only) matching their interests. Prefer official feeds.';

    try {
      const msg = await this.client.messages.create({
        model: this.model,
        max_tokens: 1200,
        system:
          'You are Pendi, a warm day-planning companion. Personalize suggestions to the profile. ' +
          'Never suggest something already in their lists. Return ONLY JSON, exactly the shape requested.',
        messages: [
          {
            role: 'user',
            content:
              `${ask}\nReturn JSON: ${shape}\n\nProfile: ` +
              JSON.stringify({
                age: profile.age,
                sex: profile.sex,
                location: profile.location.label,
                amenities: profile.amenities.map((a) => a.label),
                goals: profile.goals.map((g) => `${g.label} (${g.category})`),
                already: have,
              }),
          },
        ],
      });
      const text = msg.content
        .map((c) => (c.type === 'text' ? c.text : ''))
        .join('');
      const json = JSON.parse(
        text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1),
      ) as { items?: unknown[] };
      const items = (json.items ?? []).slice(0, 8);
      const haveSet = new Set(have.map((l) => l.toLowerCase()));
      const fresh = <T extends { label?: string; title?: string }>(x: T) =>
        !haveSet.has((x.label ?? x.title ?? '').toLowerCase());

      if (kind === 'goals') {
        return {
          ...empty,
          goals: items
            .map((i) => GoalSuggestion.safeParse(i))
            .flatMap((p) => (p.success ? [p.data] : []))
            .filter(fresh),
        };
      }
      if (kind === 'amenities') {
        return {
          ...empty,
          amenities: items
            .map((i) => AmenitySuggestion.safeParse(i))
            .flatMap((p) => (p.success ? [p.data] : []))
            .filter(fresh),
        };
      }
      return {
        ...empty,
        feeds: items
          .map((i) => FeedSuggestion.safeParse(i))
          .flatMap((p) => (p.success ? [p.data] : [])),
      };
    } catch (err) {
      this.logger.warn(`Suggest failed: ${(err as Error).message}`);
      return empty;
    }
  }

  /**
   * One warm line for the Motivator widget, generated to a length the CALLER asks
   * for — a small tile passes a smaller `maxWords` so the line actually fits its
   * box; `seed` varies it (a tap shuffles). Cached per (length, seed, day) so a
   * resize back-and-forth or a second device doesn't re-bill the model. Optional
   * accelerator: no key → `text: null`, and the widget shows its built-in warm
   * vocabulary instead. The deterministic lines are never gated behind this.
   */
  async motivate(opts: {
    maxWords?: number;
    seed?: number;
  }): Promise<GenerateMotivationResponse> {
    if (!this.client) return { text: null, aiAvailable: false };
    const maxWords = Math.max(3, Math.min(40, Math.round(opts.maxWords ?? 16)));
    const seed = Math.trunc(opts.seed ?? 0);
    const day = new Date().toISOString().slice(0, 10);
    const cacheKey = `motivate:${maxWords}:${seed}:${day}`;

    const cached = await this.cache.getJson<string>(cacheKey);
    if (cached) return { text: cached, aiAvailable: true };

    try {
      const msg = await this.client.messages.create({
        model: this.model,
        max_tokens: 120,
        system:
          'You are Pendi, a warm, calm day-planning companion. Reply with EXACTLY ONE ' +
          'original, gentle line of encouragement to set the tone for the day. No clichés, ' +
          'no quotation marks, no emojis, no author or attribution, no preamble or sign-off ' +
          '— output only the line itself.',
        messages: [
          {
            role: 'user',
            content:
              `Write the line in at most ${maxWords} words. Keep it a complete thought ` +
              `(never cut it off or end with an ellipsis). Make variation #${seed} distinct ` +
              `from earlier ones.`,
          },
        ],
      });
      const text = msg.content
        .map((c) => (c.type === 'text' ? c.text : ''))
        .join('')
        .trim()
        .replace(/^["']+|["']+$/g, '')
        .trim();
      if (!text) return { text: null, aiAvailable: true };
      await this.cache.setJson(cacheKey, text, 6 * 3600);
      return { text, aiAvailable: true };
    } catch (err) {
      this.logger.warn(`Motivate failed: ${(err as Error).message}`);
      return { text: null, aiAvailable: true };
    }
  }

  /**
   * Prefill the exam-prep form from an exam name (the form's "✨ Autofill"
   * button). Looks up the exam's candidate sitting WINDOWS — many exams run
   * several shifts, and listing them all lets practice rotate across them —
   * plus a sensible practice length and cadence, and a plausible next date for
   * well-known fixed-schedule exams. Everything is a starting point the user
   * reviews and edits; coaching is never guessed (it's the user's own
   * circumstance). No key → the form and presets carry on (`aiAvailable: false`).
   */
  async suggestExam(
    label: string,
    profile: OnboardingProfile,
  ): Promise<ExamSuggestion> {
    const empty: ExamSuggestion = { aiAvailable: this.aiAvailable };
    if (!this.client) return empty;
    try {
      const msg = await this.client.messages.create({
        model: this.model,
        max_tokens: 500,
        system:
          "You prefill an exam-prep form for a warm day-planning app. Given an exam name, look up its typical SITTING WINDOWS — many exams run multiple shifts/sessions (e.g. a forenoon and an afternoon shift, or morning/afternoon/evening slots), so list EACH plausible window separately in `windows` (just one if it sits at a single time). Also return a sensible practice-session length and weekly cadence for the exam's intensity, and the next plausible exam date ONLY when the exam runs on a well-known fixed schedule. These are starting points the user reviews and edits — catalog knowledge goes stale, so NEVER invent a precise date you are unsure of (omit it instead), and keep the note honest about that. Return ONLY JSON: " +
          '{"windows":[{"label":string,"start":"HH:MM","end":"HH:MM"}],"durationMin":number 15-480,"cadencePerWeek":number 1-7,"examDate":"YYYY-MM-DD" (optional),"note":string ≤180 chars}.',
        messages: [
          {
            role: 'user',
            content: `Exam: ${label}\nToday: ${new Date().toISOString().slice(0, 10)}\nUser location: ${profile.location.label}`,
          },
        ],
      });
      const text = msg.content
        .map((c) => (c.type === 'text' ? c.text : ''))
        .join('');
      const parsed = ExamSuggestion.omit({ aiAvailable: true }).safeParse(
        JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)),
      );
      if (!parsed.success) return empty;
      // Cap the windows so a chatty model can't flood the form.
      const windows = parsed.data.windows?.slice(0, 5);
      return { ...parsed.data, windows, aiAvailable: true };
    } catch (err) {
      this.logger.warn(`Exam suggest failed: ${(err as Error).message}`);
      return empty;
    }
  }

  /**
   * Tiny judge behind the post-edit prompt: given the (deterministic) day and
   * the user's manual change, is an AI re-tune worth offering? Costs ~150
   * tokens on the cheap model; never blocks the edit itself.
   */
  async assessPlan(
    plan: GeneratedDayPlan,
    change: string,
  ): Promise<AssessPlanResponse> {
    // Heuristic floor (also the no-key fallback): conflicts always warrant it.
    const heuristic: AssessPlanResponse = {
      recommend: plan.conflictNotes.length > 0,
      reason: plan.conflictNotes[0] ?? '',
      aiAvailable: this.aiAvailable,
    };
    if (!this.client) return heuristic;
    try {
      const msg = await this.client.messages.create({
        model: this.model,
        max_tokens: 120,
        system:
          'You judge whether a manual edit to a day plan warrants offering an AI re-tune ' +
          '(re-flowing recommendations, surfacing knock-on effects). Recommend ONLY for ' +
          'meaningful reshapes: big time moves (≥2h), removed/moved meals or wind-down, new ' +
          'conflicts, or edits that strand other blocks. Small nudges (±30 min, retitles, ' +
          'resizes) do NOT warrant it. Return ONLY JSON: {"recommend":boolean,"reason":string} ' +
          '(reason ≤ 80 chars, warm, addressed to the user).',
        messages: [
          {
            role: 'user',
            content: JSON.stringify({
              change,
              conflictNotes: plan.conflictNotes,
              blocks: plan.blocks.map(
                (b) =>
                  `${b.start.slice(11, 16)}-${b.end.slice(11, 16)} ${b.title} (${b.kind})`,
              ),
            }),
          },
        ],
      });
      const text = msg.content
        .map((c) => (c.type === 'text' ? c.text : ''))
        .join('');
      const json = JSON.parse(
        text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1),
      ) as { recommend?: boolean; reason?: string };
      return {
        recommend: json.recommend === true || heuristic.recommend,
        reason: (json.reason ?? heuristic.reason).slice(0, 120),
        aiAvailable: true,
      };
    } catch (err) {
      this.logger.warn(`Assess failed: ${(err as Error).message}`);
      return heuristic;
    }
  }

  /** Capability tags + category for a free-text amenity (heuristics + AI).
   *  Runs through the model hub — Sarvam by default, Claude as fallback — with
   *  JSON-schema structured output. Results cache by label — "Beat Saber" is
   *  the same answer for everyone. */
  async enrichAmenity(label: string): Promise<EnrichAmenityResponse> {
    const heuristic: EnrichAmenityResponse = {
      category: inferCategory(label),
      tags: inferAmenityTags(label),
    };
    if (!this.hub.isAvailable('amenity-enrich')) return heuristic;
    const cacheKey = `amenity:enrich:v1:${label.trim().toLowerCase()}`;
    const cached = await this.cache.getJson<EnrichAmenityResponse>(cacheKey);
    if (cached) return cached;
    try {
      const res = await this.hub.complete('amenity-enrich', {
        maxTokens: 200,
        system:
          'Classify an amenity (space, gear, or game someone has access to) for a day-planning app. ' +
          'Return ONLY JSON: {"category":"home|fitness|outdoor|tech|game|other","tags":string[]}. ' +
          'Tags are lowercase capability markers from: indoor, outdoor, cardio, strength, flexibility, ' +
          'vr, console, pc, art, music, reading, cooking, social, relax, focus, cozy, rhythm, dance, ' +
          'daylight, cycling, gaming — plus at most one custom tag if essential.',
        messages: [{ role: 'user', content: `Amenity: ${label}` }],
        json: { name: 'amenity_enrichment', schema: AMENITY_ENRICH_SCHEMA },
      });
      const parsed = EnrichAmenityResponse.safeParse(res?.json);
      if (!parsed.success) return heuristic;
      const merged: EnrichAmenityResponse = {
        category:
          parsed.data.category === 'other'
            ? heuristic.category
            : parsed.data.category,
        tags: [...new Set([...heuristic.tags, ...parsed.data.tags])],
      };
      await this.cache.setJson(cacheKey, merged, 7 * 24 * 3600);
      return merged;
    } catch (err) {
      this.logger.warn(`Enrich failed: ${(err as Error).message}`);
      return heuristic;
    }
  }
}
