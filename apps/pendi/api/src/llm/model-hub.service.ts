import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AnthropicProvider } from './anthropic.provider';
import { SarvamProvider } from './sarvam.provider';
import type { LlmProvider, LlmRequest, LlmResponse } from './llm-provider';

/**
 * The LLM features the hub routes. Each maps (below) to an ordered list of
 * (provider, model) candidates; the hub serves the first whose provider is
 * configured. Add a member here + a default route to bring another call site
 * under per-feature provider control.
 *
 * Only the classification step is on the hub today. The streaming chat agent
 * and the free-form copy generators (plan refine, reflection, suggestions)
 * still call Anthropic directly — they can migrate onto this seam later.
 */
export type LlmFeature = 'amenity-enrich' | 'game-classify';

interface Route {
  provider: string;
  model: string;
}

const PROVIDERS = ['anthropic', 'sarvam'] as const;

/**
 * Routes each feature to providers and picks which one actually runs, so
 * provider/model is a config decision, not a code change. Per the integration,
 * the classification step prefers Sarvam, with Claude as an automatic fallback
 * when Sarvam isn't keyed and the deterministic engine below that — AI is a
 * feature, never a gate.
 */
@Injectable()
export class ModelHubService {
  private readonly providers: Record<string, LlmProvider>;
  private readonly routes: Record<LlmFeature, Route[]>;

  constructor(
    config: ConfigService,
    anthropic: AnthropicProvider,
    sarvam: SarvamProvider,
  ) {
    this.providers = { anthropic, sarvam };

    // Each provider's model for classification-style calls.
    const models: Record<string, string> = {
      anthropic:
        config.get<string>('PENDI_SUGGEST_MODEL') ?? 'claude-haiku-4-5',
      sarvam: config.get<string>('PENDI_SARVAM_MODEL') ?? 'sarvam-30b',
    };

    // PENDI_CLASSIFY_PROVIDER flips the whole classification group; a per-feature
    // PENDI_LLM_<FEATURE>_PROVIDER overrides one feature. The non-preferred
    // provider always stays on as a fallback when the preferred key is unset.
    const groupDefault =
      config.get<string>('PENDI_CLASSIFY_PROVIDER')?.toLowerCase() ?? 'sarvam';

    const routeFor = (feature: LlmFeature): Route[] => {
      const envKey = `PENDI_LLM_${feature.toUpperCase().replace(/-/g, '_')}_PROVIDER`;
      const preferred = (
        config.get<string>(envKey) ?? groupDefault
      ).toLowerCase();
      // Preferred provider first, the rest after, in declared order.
      const ranked = [...PROVIDERS].sort((a, b) =>
        a === preferred ? -1 : b === preferred ? 1 : 0,
      );
      return ranked.map((p) => ({ provider: p, model: models[p] }));
    };

    this.routes = {
      'amenity-enrich': routeFor('amenity-enrich'),
      'game-classify': routeFor('game-classify'),
    };
  }

  /** First configured (provider, model) for a feature, or null. */
  private resolve(
    feature: LlmFeature,
  ): { provider: LlmProvider; model: string } | null {
    for (const route of this.routes[feature]) {
      const provider = this.providers[route.provider];
      if (provider?.isConfigured()) return { provider, model: route.model };
    }
    return null;
  }

  /** Whether any provider can serve this feature (drives the AI-on/off flag). */
  isAvailable(feature: LlmFeature): boolean {
    return this.resolve(feature) !== null;
  }

  /**
   * Run a completion for a feature. Returns null when no provider is configured
   * — callers treat that exactly like "no API key" and use their deterministic
   * floor. Provider/transport errors propagate so the caller's try/catch can
   * fall back the same way.
   */
  async complete(
    feature: LlmFeature,
    req: Omit<LlmRequest, 'model'>,
  ): Promise<LlmResponse | null> {
    const resolved = this.resolve(feature);
    if (!resolved) return null;
    return resolved.provider.complete({ ...req, model: resolved.model });
  }
}
