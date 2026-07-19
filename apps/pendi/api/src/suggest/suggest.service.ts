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

/** JSON Schema for the amenity-enrichment structured output (shared shape). The
 *  schema comes from `@pendi/agent`; this strips the `$schema` header for the
 *  hub's OpenAI-compatible providers (Sarvam). */
const AMENITY_ENRICH_SCHEMA = jsonSchemaBody(ENRICH_SCHEMA);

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

  /**
   * Whether the PAID AI refinement may run for this user: entitled AND within the
   * rolling budget. The deterministic heuristic floor is always returned anyway
   * (AI.md: AI is a feature, never a gate), so a 429 here degrades to the
   * heuristic rather than erroring. Open-access / no entitlement layer → allowed.
   */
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

  /** AI-personalized suggestions to supplement the curated presets. */
  /** Count a direct-Anthropic accelerator's tokens against the caller's rolling
   *  paywall budget (and the admin metric). These calls drive their own client
   *  rather than routing through the hub's `complete()`, so without this they'd
   *  burn entitlement uncounted. No-op metering when `userId` is absent. */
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
   * One warm line for the Motivator widget, generated to a length the CALLER asks
   * for — a small tile passes a smaller `maxWords` so the line actually fits its
   * box; `seed` varies it (a tap shuffles). Cached per (length, seed, day) so a
   * resize back-and-forth or a second device doesn't re-bill the model. Optional
   * accelerator: no key → `text: null`, and the widget shows its built-in warm
   * vocabulary instead. The deterministic lines are never gated behind this.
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

    // A cache hit made no model call, so nothing to meter.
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
   * Draft a step decomposition for the project form's "✨ Draft steps" button
   * (docs/PROJECTS.md). Prompt + parser live in @pendi/agent's refine seam so
   * the on-device BYOK path shares them verbatim. The reply only PREFILLS the
   * editable step list; no key means the form simply starts empty.
   */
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
  async enrichAmenity(
    label: string,
    userId?: string,
    opts: {
      /** False for anonymous callers (build-first onboarding guests): the AI
       *  polish never runs unmetered for anonymous traffic — the keyword
       *  heuristic floor answers. A missing userId otherwise means an
       *  open-access server, where the polish IS allowed. */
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
    // The keyword heuristic above is the OPEN floor every user gets; the AI polish
    // on top is the paid layer. An unentitled / over-budget user keeps the
    // heuristic (aiAvailable:false) instead of a 402 that would strand their
    // amenity as category:'other', tags:[] and quietly degrade engine placement.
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
