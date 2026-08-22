import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { EntitlementService } from '@pendi/billing';
import {
  EnrichAmenityResponse,
  ExamSuggestion,
  type AssessPlanResponse,
  type GenerateMotivationResponse,
  type GeneratedDayPlan,
  type OnboardingProfile,
  type SuggestKind,
  type SuggestResponse,
  SuggestProjectPlanRequest,
  SuggestProjectPlanResponse,
} from '@pendi/types';
import { inferAmenityTags, inferCategory } from '@pendi/engine';
import {
  ENRICH_SCHEMA,
  ENRICH_SYSTEM,
  MOTIVATE_SYSTEM,
  SUGGEST_SYSTEM,
  cleanMotivate,
  enrichUserContent,
  mergeEnrich,
  motivateUserContent,
  parseEnrich,
  parseSuggest,
  suggestHave,
  suggestUserContent,
  PROJECT_PLAN_SYSTEM,
  projectPlanUserContent,
  parseProjectPlan,
} from '@pendi/agent';
import { CacheService } from '../cache/cache.service';
import { ModelHubService } from '../llm/model-hub.service';
import { jsonSchemaBody } from '../llm/llm-provider';

/** The `$schema` header is stripped here because the hub's OpenAI-compatible
 *  providers reject it. */
const AMENITY_ENRICH_SCHEMA = jsonSchemaBody(ENRICH_SCHEMA);

/**
 * The optional AI layer behind the "More ideas ✨" buttons. Every method returns
 * its deterministic floor when no key is configured — the curated presets and
 * keyword heuristics ARE the feature.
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
    @Optional() private readonly ent?: EntitlementService,
  ) {
    const key = config.get<string>('ANTHROPIC_API_KEY');
    this.client = key ? new Anthropic({ apiKey: key }) : null;
    this.model =
      config.get<string>('PENDI_SUGGEST_MODEL')?.trim() || 'claude-haiku-4-5';
  }

  get aiAvailable(): boolean {
    return this.client !== null;
  }

  /** Entitled AND within the rolling budget; a refusal degrades to the floor
   *  rather than erroring. No entitlement layer at all means an open-access
   *  server, where it is allowed. */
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

  /** The methods below drive their own client rather than the hub's
   *  `complete()`, so without this they burn entitlement uncounted. */
  private meterCall(
    feature: string,
    startedAt: number,
    msg: { usage: { input_tokens: number; output_tokens: number } },
    userId?: string,
  ): void {
    this.hub.recordDirectUsage(feature, {
      model: this.model,
      ok: true,
      latencyMs: Date.now() - startedAt,
      usage: {
        inputTokens: msg.usage.input_tokens,
        outputTokens: msg.usage.output_tokens,
      },
      userId,
    });
  }

  async suggest(
    kind: SuggestKind,
    profile: OnboardingProfile,
    userId?: string,
  ): Promise<SuggestResponse> {
    const empty: SuggestResponse = {
      aiAvailable: this.aiAvailable,
      goals: [],
      amenities: [],
      feeds: [],
    };
    if (!this.client) return empty;

    const have = suggestHave(kind, profile);
    const startedAt = Date.now();
    try {
      const msg = await this.client.messages.create({
        model: this.model,
        max_tokens: 1200,
        system: SUGGEST_SYSTEM,
        messages: [
          { role: 'user', content: suggestUserContent(kind, profile, have) },
        ],
      });
      this.meterCall('suggest', startedAt, msg, userId);
      const text = msg.content
        .map((c) => (c.type === 'text' ? c.text : ''))
        .join('');
      return parseSuggest(kind, text, have, this.aiAvailable);
    } catch (err) {
      this.logger.warn(`Suggest failed: ${(err as Error).message}`);
      return empty;
    }
  }

  /**
   * Sized to the CALLER's `maxWords` so a small tile gets a line that fits, and
   * varied by `seed` so a tap shuffles. Cached per (length, seed, day), so a
   * resize back-and-forth or a second device does not re-bill the model. `null`
   * sends the widget back to its own warm vocabulary.
   */
  async motivate(
    opts: {
      maxWords?: number;
      seed?: number;
    },
    userId?: string,
  ): Promise<GenerateMotivationResponse> {
    if (!this.client) return { text: null, aiAvailable: false };
    const maxWords = Math.max(3, Math.min(40, Math.round(opts.maxWords ?? 16)));
    const seed = Math.trunc(opts.seed ?? 0);
    const day = new Date().toISOString().slice(0, 10);
    const cacheKey = `motivate:${maxWords}:${seed}:${day}`;

    // A hit made no model call, so nothing to meter.
    const cached = await this.cache.getJson<string>(cacheKey);
    if (cached) return { text: cached, aiAvailable: true };

    const startedAt = Date.now();
    try {
      const msg = await this.client.messages.create({
        model: this.model,
        max_tokens: 120,
        system: MOTIVATE_SYSTEM,
        messages: [
          { role: 'user', content: motivateUserContent(maxWords, seed) },
        ],
      });
      this.meterCall('motivation', startedAt, msg, userId);
      const text = cleanMotivate(
        msg.content.map((c) => (c.type === 'text' ? c.text : '')).join(''),
      );
      if (!text) return { text: null, aiAvailable: true };
      await this.cache.setJson(cacheKey, text, 6 * 3600);
      return { text, aiAvailable: true };
    } catch (err) {
      this.logger.warn(`Motivate failed: ${(err as Error).message}`);
      return { text: null, aiAvailable: true };
    }
  }

  /**
   * Prefills the exam-prep form, every field of which stays editable. Several
   * sitting WINDOWS come back because many exams run several shifts, and listing
   * them all lets practice rotate across them. Coaching is never guessed — that
   * is the user's own circumstance.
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
      // Capped so a chatty model can't flood the form.
      const windows = parsed.data.windows?.slice(0, 5);
      return { ...parsed.data, windows, aiAvailable: true };
    } catch (err) {
      this.logger.warn(`Exam suggest failed: ${(err as Error).message}`);
      return empty;
    }
  }

  /** Drafts steps for the project form (docs/PROJECTS.md). It PREFILLS the
   *  editable list; no key means the form simply starts empty. */
  async suggestProjectPlan(
    req: SuggestProjectPlanRequest,
  ): Promise<SuggestProjectPlanResponse> {
    const empty: SuggestProjectPlanResponse = {
      aiAvailable: this.aiAvailable,
    };
    if (!this.client) return empty;
    try {
      const msg = await this.client.messages.create({
        model: this.model,
        max_tokens: 1200,
        system: PROJECT_PLAN_SYSTEM,
        messages: [
          {
            role: 'user',
            content: projectPlanUserContent(
              req,
              new Date().toISOString().slice(0, 10),
            ),
          },
        ],
      });
      const text = msg.content
        .map((c) => (c.type === 'text' ? c.text : ''))
        .join('');
      const parsed = parseProjectPlan(text);
      if (!parsed) return empty;
      return { aiAvailable: true, suggestion: parsed };
    } catch (err) {
      this.logger.warn(
        `Project plan suggest failed: ${(err as Error).message}`,
      );
      return empty;
    }
  }

  /** Judges whether a manual edit is worth offering a re-tune for, and never
   *  blocks the edit itself. */
  async assessPlan(
    plan: GeneratedDayPlan,
    change: string,
  ): Promise<AssessPlanResponse> {
    // The floor, and the no-key answer: a conflict always warrants a re-tune.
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

  /** Cached by LABEL rather than per user: "Beat Saber" is the same answer for
   *  everyone. */
  async enrichAmenity(
    label: string,
    userId?: string,
    opts: {
      /** Pass false for an anonymous caller, so the polish never runs unmetered
       *  for traffic no budget can be charged for. Absent is not the same as
       *  false: a missing `userId` alone means an open-access server. */
      allowAi?: boolean;
    } = {},
  ): Promise<EnrichAmenityResponse> {
    const heuristic: EnrichAmenityResponse = {
      category: inferCategory(label),
      tags: inferAmenityTags(label),
      aiAvailable: false,
    };
    if (opts.allowAi === false) return heuristic;
    if (!this.hub.isAvailable('amenity-enrich')) return heuristic;
    // Not a 402: refusing here would strand the amenity as category 'other' with
    // no tags, quietly degrading engine placement for an unentitled user.
    if (!(await this.aiAllowed(userId))) return heuristic;
    const cacheKey = `amenity:enrich:v1:${label.trim().toLowerCase()}`;
    const cached = await this.cache.getJson<EnrichAmenityResponse>(cacheKey);
    if (cached) return { ...cached, aiAvailable: true };
    try {
      const res = await this.hub.complete(
        'amenity-enrich',
        {
          maxTokens: 200,
          system: ENRICH_SYSTEM,
          messages: [{ role: 'user', content: enrichUserContent(label) }],
          json: { name: 'amenity_enrichment', schema: AMENITY_ENRICH_SCHEMA },
        },
        userId,
      );
      const parsed = parseEnrich(res?.json);
      if (!parsed) return heuristic;
      const merged: EnrichAmenityResponse = {
        ...mergeEnrich(heuristic, parsed),
        aiAvailable: true,
      };
      await this.cache.setJson(cacheKey, merged, 7 * 24 * 3600);
      return merged;
    } catch (err) {
      this.logger.warn(`Enrich failed: ${(err as Error).message}`);
      return heuristic;
    }
  }
}
