import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LlmHubRepository, type LlmRouteOverride } from '@pendi/data';
import { EntitlementService } from '@pendi/billing';
import type Anthropic from '@anthropic-ai/sdk';
import { AnthropicProvider } from './anthropic.provider';
import { SarvamProvider } from './sarvam.provider';
import { OpenRouterProvider } from './openrouter.provider';
import type {
  LlmProvider,
  LlmRequest,
  LlmResponse,
  LlmUsage,
} from './llm-provider';

/**
 * The LLM features the hub routes. Each maps (below) to an ordered list of
 * (provider, model) candidates; the hub serves the first whose provider is
 * configured. Add a member here + a default route to bring another call site
 * under per-feature provider control.
 *
 * The single-shot classification calls run THROUGH the hub (`complete()`). The
 * streaming chat agent runs its own Anthropic-SDK loop (`@pendi/agent`) but
 * takes its model/provider DECISION from the hub via `route()` and its client
 * from `agentClient()` — so it shows up in the admin switch UI too. The
 * free-form copy generators still call Anthropic directly.
 */
export type LlmFeature = 'amenity-enrich' | 'game-classify' | 'chat';
const FEATURES: LlmFeature[] = ['amenity-enrich', 'game-classify', 'chat'];

interface Route {
  provider: string;
  model: string;
}

const PROVIDERS = ['anthropic', 'sarvam', 'openrouter'] as const;
/** How long an admin route override is cached before re-reading the DB. */
const OVERRIDES_TTL_MS = 15_000;

/**
 * Routes each feature to providers and picks which one runs. Provider/model is
 * a config decision, not a code change: env sets the defaults, and an admin
 * override in the shared DB (read here, cached briefly) repoints a feature at
 * runtime. The non-preferred provider stays on as a fallback, and a fully
 * unconfigured feature returns null so callers use their deterministic floor —
 * AI is a feature, never a gate. Every call is metered (best-effort).
 */
@Injectable()
export class ModelHubService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ModelHubService.name);
  private readonly providers: Record<string, LlmProvider>;
  private readonly models: Record<string, string>;
  /** Selectable models per provider (first = the default above) — published to
   *  the admin console to feed its model pickers. Free text still wins there;
   *  this is the curated menu, not a constraint. */
  private readonly catalogs: Record<string, string[]>;
  private readonly routes: Record<LlmFeature, Route[]>;
  private overrides: Record<string, LlmRouteOverride> = {};
  private defaultRoute: LlmRouteOverride | null = null;
  private overridesAt = 0;

  constructor(
    config: ConfigService,
    anthropic: AnthropicProvider,
    sarvam: SarvamProvider,
    openrouter: OpenRouterProvider,
    private readonly hub: LlmHubRepository,
    // Optional so the pure-unit spec can construct the hub without the billing
    // graph; DI supplies it in the app (BillingModule is @Global).
    @Optional() private readonly entitlement?: EntitlementService,
  ) {
    this.providers = { anthropic, sarvam, openrouter };

    // Each provider's model for classification-style calls.
    // trim + `||` (not `??`): prod forwards these as `${VAR:-}`, i.e. an empty
    // string when unset, which `??` would NOT replace — leaving an empty model
    // name / provider that breaks the LLM call.
    this.models = {
      anthropic:
        config.get<string>('PENDI_SUGGEST_MODEL')?.trim() || 'claude-haiku-4-5',
      sarvam: config.get<string>('PENDI_SARVAM_MODEL')?.trim() || 'sarvam-30b',
      openrouter:
        config.get<string>('PENDI_OPENROUTER_MODEL')?.trim() ||
        'openai/gpt-oss-120b',
    };

    const groupDefault =
      config.get<string>('PENDI_CLASSIFY_PROVIDER')?.trim().toLowerCase() ||
      'openrouter';

    const routeFor = (feature: LlmFeature): Route[] => {
      const envKey = `PENDI_LLM_${feature.toUpperCase().replace(/-/g, '_')}_PROVIDER`;
      const preferred = (
        config.get<string>(envKey) ?? groupDefault
      ).toLowerCase();
      const ranked = [...PROVIDERS].sort((a, b) =>
        a === preferred ? -1 : b === preferred ? 1 : 0,
      );
      return ranked.map((p) => ({ provider: p, model: this.models[p] }));
    };

    // Chat is the agentic, streaming, tool-using loop in @pendi/agent, driven
    // through the Anthropic SDK — so its candidates are the providers that
    // expose an Anthropic-Messages-compatible client (`agentClient`):
    // OpenRouter (its /messages compat endpoint) and Anthropic itself. Each
    // gets a stronger default model than the classification tier.
    const chatModels: Record<string, string> = {
      openrouter:
        config.get<string>('PENDI_OPENROUTER_CHAT_MODEL')?.trim() ||
        'openai/gpt-oss-120b',
      anthropic:
        config.get<string>('PENDI_CHAT_MODEL')?.trim() || 'claude-opus-4-8',
    };
    const chatPreferred = (
      config.get<string>('PENDI_LLM_CHAT_PROVIDER')?.trim() || 'openrouter'
    ).toLowerCase();
    const chatCandidates = PROVIDERS.filter(
      (p) => typeof this.providers[p].agentClient === 'function',
    ).sort((a, b) => (a === chatPreferred ? -1 : b === chatPreferred ? 1 : 0));

    this.routes = {
      'amenity-enrich': routeFor('amenity-enrich'),
      'game-classify': routeFor('game-classify'),
      chat: chatCandidates.map((p) => ({
        provider: p,
        model: chatModels[p] ?? this.models[p],
      })),
    };

    // Curated model menus. OpenRouter's is env-extendable (comma-separated) —
    // any OpenRouter model id works there, this is just the picker's shortlist.
    //
    // Every id here is verified against BOTH paths a picked model can be put
    // on: the Anthropic-compat `/messages` endpoint the chat loop streams
    // through (with tools), and `/chat/completions` for the classify tier. A
    // model can be listed in OpenRouter's catalog and still 404 on one of
    // them, so appearing in `/api/v1/models` is not the check.
    //
    // The leading `~` on the DeepSeek Flash alias is part of the id, not a
    // typo: that entry always redirects to the newest V4 Flash revision, where
    // the dated ids pin one.
    const orCatalog = (
      config.get<string>('PENDI_OPENROUTER_MODELS')?.trim() ||
      'openai/gpt-oss-120b,google/gemini-2.5-flash-lite,moonshotai/kimi-k2.6,z-ai/glm-5.2,~deepseek/deepseek-v4-flash-latest,deepseek/deepseek-v4-pro'
    )
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean);
    this.catalogs = {
      anthropic: [...new Set([this.models.anthropic, chatModels.anthropic])],
      sarvam: [this.models.sarvam],
      openrouter: [
        ...new Set([
          this.models.openrouter,
          chatModels.openrouter,
          ...orCatalog,
        ]),
      ],
    };
  }

  /**
   * Publish a capabilities snapshot (which providers are keyed + each feature's
   * env default) so the admin console can render the switch UI without holding
   * provider API keys. Best-effort — a DB hiccup must never block boot.
   *
   * Runs on `onApplicationBootstrap` (not `onModuleInit`) so the publish fires
   * after DbService has connected — `onModuleInit` ordering across the global
   * DbModule isn't guaranteed, and an early run threw "Pendi DB not connected".
   */
  async onApplicationBootstrap(): Promise<void> {
    const providers: Record<
      string,
      { configured: boolean; model: string; models: string[] }
    > = {};
    for (const id of PROVIDERS) {
      providers[id] = {
        configured: this.providers[id].isConfigured(),
        model: this.models[id],
        models: this.catalogs[id],
      };
    }
    const defaults: Record<string, LlmRouteOverride> = {};
    // Eligible providers per feature = its route candidates (preference order,
    // de-duped). This is the single source of truth the admin UI uses to scope
    // the per-feature provider picker — so chat only ever offers Anthropic.
    const featureProviders: Record<string, string[]> = {};
    for (const f of FEATURES) {
      defaults[f] = this.routes[f][0];
      featureProviders[f] = [...new Set(this.routes[f].map((r) => r.provider))];
    }
    try {
      await this.hub.setStatus({
        providers,
        features: FEATURES,
        featureProviders,
        defaults,
      });
    } catch (err) {
      this.logger.warn(
        `Could not publish model-hub status: ${(err as Error).message}`,
      );
    }
  }

  /** Whether a provider is among a feature's route candidates AND keyed —
   *  e.g. Sarvam can never serve chat, however an override points. */
  private eligible(feature: LlmFeature, providerId: string): boolean {
    return (
      this.routes[feature].some((r) => r.provider === providerId) &&
      !!this.providers[providerId]?.isConfigured()
    );
  }

  /** Default env candidate chain → first configured provider. */
  private resolveDefault(
    feature: LlmFeature,
  ): { provider: LlmProvider; model: string } | null {
    for (const route of this.routes[feature]) {
      const provider = this.providers[route.provider];
      if (provider?.isConfigured()) return { provider, model: route.model };
    }
    return null;
  }

  /**
   * Resolution order: the feature's admin override → the admin-set GLOBAL
   * default route (the dashboard's "default provider/model" switch) → the env
   * candidate chain. Each admin layer applies only while its provider is
   * eligible for THIS feature and keyed, so a stale row can't strand a feature.
   */
  private resolve(
    feature: LlmFeature,
    override?: LlmRouteOverride,
  ): { provider: LlmProvider; model: string } | null {
    for (const candidate of [override, this.defaultRoute]) {
      if (candidate && this.eligible(feature, candidate.provider)) {
        return {
          provider: this.providers[candidate.provider],
          model: candidate.model,
        };
      }
    }
    return this.resolveDefault(feature);
  }

  /** Whether any provider can serve this feature (drives the AI-on/off flag).
   *  Independent of the override — it only narrows which keyed provider runs. */
  isAvailable(feature: LlmFeature): boolean {
    return this.resolveDefault(feature) !== null;
  }

  /**
   * The (provider, model) that would serve `feature` right now — the admin
   * override when its provider is keyed, else the env/default route. Unlike
   * `complete()`, this exposes only the routing DECISION (and runs nothing), for
   * callers that drive their own client instead of the single-shot seam — e.g.
   * the streaming chat agent in @pendi/agent. Returns null when no provider is
   * configured for the feature.
   */
  async route(
    feature: LlmFeature,
  ): Promise<{ provider: string; model: string } | null> {
    const overrides = await this.currentOverrides();
    const resolved = this.resolve(feature, overrides[feature]);
    return resolved
      ? { provider: resolved.provider.id, model: resolved.model }
      : null;
  }

  /** Per-feature override map (+ the global default route), refreshed from the
   *  DB at most every 15s. */
  private async currentOverrides(): Promise<Record<string, LlmRouteOverride>> {
    const now = Date.now();
    if (now - this.overridesAt < OVERRIDES_TTL_MS) return this.overrides;
    this.overridesAt = now;
    try {
      const cfg = await this.hub.getRoutes();
      this.overrides = cfg?.features ?? {};
      this.defaultRoute = cfg?.defaultRoute ?? null;
    } catch {
      // Keep the last-known overrides on a transient read failure.
    }
    return this.overrides;
  }

  /**
   * The Anthropic-Messages-compatible client for a provider the `chat` route
   * resolved to (Anthropic natively; OpenRouter via its compat endpoint). Null
   * for providers that can't drive the agent loop or aren't keyed.
   */
  agentClient(providerId: string): Anthropic | null {
    return this.providers[providerId]?.agentClient?.() ?? null;
  }

  /**
   * Run a completion for a feature. Returns null when no provider is configured
   * — callers treat that exactly like "no API key" and use their deterministic
   * floor. Provider/transport errors propagate so the caller's try/catch can
   * fall back the same way. Every call is metered (best-effort, non-blocking).
   */
  async complete(
    feature: LlmFeature,
    req: Omit<LlmRequest, 'model'>,
    userId?: string,
  ): Promise<LlmResponse | null> {
    const overrides = await this.currentOverrides();
    const resolved = this.resolve(feature, overrides[feature]);
    if (!resolved) return null;
    const day = new Date().toISOString().slice(0, 10);
    const t0 = Date.now();
    try {
      const res = await resolved.provider.complete({
        ...req,
        model: resolved.model,
      });
      this.meter(
        feature,
        resolved.provider.id,
        resolved.model,
        true,
        Date.now() - t0,
        res.usage,
        day,
        userId,
      );
      return res;
    } catch (err) {
      this.meter(
        feature,
        resolved.provider.id,
        resolved.model,
        false,
        Date.now() - t0,
        undefined,
        day,
        userId,
      );
      throw err;
    }
  }

  /**
   * Record one model call that ran OUTSIDE the hub — the streaming chat agent
   * drives its own Anthropic client (`route()` supplies the model), so it can't
   * meter through `complete()`. This lands its usage in the same metrics, so
   * chat shows up in the admin dashboard next to the routed features.
   */
  recordUsage(
    feature: LlmFeature,
    call: {
      provider: string;
      model: string;
      ok: boolean;
      latencyMs: number;
      usage?: LlmUsage;
      /** When set, the tokens also land in the user's `ai_usage` (paywall budget). */
      userId?: string;
    },
  ): void {
    const day = new Date().toISOString().slice(0, 10);
    this.meter(
      feature,
      call.provider,
      call.model,
      call.ok,
      call.latencyMs,
      call.usage,
      day,
      call.userId,
    );
  }

  /**
   * Meter a DIRECT-provider call (suggest / motivation / exam & project prefill /
   * plan assess) that drives its own Anthropic client instead of routing through
   * `complete()`. Lands the tokens in the admin metric AND — when a `userId` is
   * passed — the user's rolling paywall budget, so these features can no longer
   * burn entitlement without being counted. `feature` is a free label because
   * these aren't hub-routed, so they need no `Route`.
   */
  recordDirectUsage(
    feature: string,
    call: {
      model: string;
      ok: boolean;
      latencyMs: number;
      usage?: LlmUsage;
      userId?: string;
    },
  ): void {
    const day = new Date().toISOString().slice(0, 10);
    this.meter(
      feature,
      'anthropic',
      call.model,
      call.ok,
      call.latencyMs,
      call.usage,
      day,
      call.userId,
    );
  }

  /** Fire-and-forget metric write — never delays or fails a call. */
  private meter(
    feature: string,
    provider: string,
    model: string,
    ok: boolean,
    latencyMs: number,
    usage: LlmResponse['usage'],
    day: string,
    userId?: string,
  ): void {
    void this.hub
      .record({
        feature,
        provider,
        model,
        ok,
        latencyMs,
        inTokens: usage?.inputTokens ?? 0,
        outTokens: usage?.outputTokens ?? 0,
        day,
      })
      .catch((err: unknown) =>
        // Never blocks a classification, but log it — a silently-swallowed
        // write once hid the metrics from ever landing at all.
        this.logger.warn(
          `Could not record model-hub metric: ${(err as Error).message}`,
        ),
      );
    // Per-user token metering for the paywall's rolling budget — best-effort +
    // non-blocking, exactly like the global metric above. Only when a userId is
    // threaded through. A failed write must NOT be swallowed silently: an unlogged
    // drop under-counts a user's budget and lets them exceed their tier unseen.
    if (userId) {
      void this.entitlement
        ?.recordTokens(
          userId,
          (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0),
        )
        .catch((err: unknown) =>
          this.logger.warn(
            `Could not record per-user token usage for ${userId}: ${(err as Error).message}`,
          ),
        );
    }
  }
}
