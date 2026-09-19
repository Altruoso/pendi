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

/** Each maps to an ordered candidate list below; the first keyed provider
 *  serves. */
export type LlmFeature = 'amenity-enrich' | 'game-classify' | 'chat';
const FEATURES: LlmFeature[] = ['amenity-enrich', 'game-classify', 'chat'];

interface Route {
  provider: string;
  model: string;
}

const PROVIDERS = ['anthropic', 'sarvam', 'openrouter'] as const;
const OVERRIDES_TTL_MS = 15_000;

/**
 * Picks which provider runs each feature: env sets the defaults, an admin
 * override repoints one at runtime. A fully unconfigured feature resolves to
 * null so callers fall to their deterministic floor.
 */
@Injectable()
export class ModelHubService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ModelHubService.name);
  private readonly providers: Record<string, LlmProvider>;
  private readonly models: Record<string, string>;
  /** A curated menu, not a constraint: free text still wins in the picker. */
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
    // graph; DI always supplies it in the app (BillingModule is @Global).
    @Optional() private readonly entitlement?: EntitlementService,
  ) {
    this.providers = { anthropic, sarvam, openrouter };

    // trim + `||`, never `??`, on every env read in this constructor: prod
    // forwards these as `${VAR:-}`, i.e. an empty string when unset, which `??`
    // would not replace — leaving an empty model name that breaks the call.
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

    // Chat streams through one SDK, so only providers exposing a compatible
    // client can be candidates for it.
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

    // Verify a new id on BOTH paths a picked model can serve — the streaming
    // endpoint and the completions one — because a model can be in the catalog
    // and still 404 on one of them. The leading `~` is part of an id, not a
    // typo: it tracks the newest revision where the dated ids pin one.
    const orCatalog = (
      config.get<string>('PENDI_OPENROUTER_MODELS')?.trim() ||
      'openai/gpt-oss-120b,google/gemini-2.5-flash-lite,moonshotai/kimi-k2.6,z-ai/glm-5.2,~deepseek/deepseek-v4-flash-latest,deepseek/deepseek-v4.1-flash,deepseek/deepseek-v4-pro'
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
   * `onApplicationBootstrap` and not `onModuleInit`: ordering against the global
   * DbModule isn't guaranteed there, and an early run throws "Pendi DB not
   * connected". Best-effort besides — a DB hiccup must never block boot.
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
    // Scopes the admin UI's picker, so it can never offer a provider a feature
    // cannot route to.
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

  /** The candidate check is what stops an override pointing a feature at a
   *  provider that cannot serve it — Sarvam can never serve chat. */
  private eligible(feature: LlmFeature, providerId: string): boolean {
    return (
      this.routes[feature].some((r) => r.provider === providerId) &&
      !!this.providers[providerId]?.isConfigured()
    );
  }

  private resolveDefault(
    feature: LlmFeature,
  ): { provider: LlmProvider; model: string } | null {
    for (const route of this.routes[feature]) {
      const provider = this.providers[route.provider];
      if (provider?.isConfigured()) return { provider, model: route.model };
    }
    return null;
  }

  /** Feature override → global default route → env chain. Each admin layer
   *  applies only while eligible, so a stale row can't strand a feature. */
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

  /** Drives the AI-on/off flag, so it deliberately ignores the override: an
   *  override narrows which keyed provider runs, never whether one exists. */
  isAvailable(feature: LlmFeature): boolean {
    return this.resolveDefault(feature) !== null;
  }

  /** The routing DECISION alone, running nothing, for callers that drive their
   *  own client instead of the `complete()` seam. */
  async route(
    feature: LlmFeature,
  ): Promise<{ provider: string; model: string } | null> {
    const overrides = await this.currentOverrides();
    const resolved = this.resolve(feature, overrides[feature]);
    return resolved
      ? { provider: resolved.provider.id, model: resolved.model }
      : null;
  }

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

  /** Null for a provider that can't drive the agent loop, or isn't keyed. */
  agentClient(providerId: string): Anthropic | null {
    return this.providers[providerId]?.agentClient?.() ?? null;
  }

  /** Null means no provider is configured, which callers treat exactly like "no
   *  API key". A provider or transport error PROPAGATES instead, so the caller's
   *  catch can fall back the same way. */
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

  /** For a hub-ROUTED feature whose call ran outside `complete()`, so it still
   *  lands in the same metrics. */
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

  /** For a call that never goes near the hub; without this it burns entitlement
   *  uncounted. `feature` is a free label because these have no `Route`. */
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
        this.logger.warn(
          `Could not record model-hub metric: ${(err as Error).message}`,
        ),
      );
    // Best-effort, but never SILENT: a dropped token count under-counts a
    // user's budget and lets them exceed their tier unseen.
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
