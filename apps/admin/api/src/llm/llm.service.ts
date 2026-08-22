import { Injectable } from '@nestjs/common';
import {
  LlmHubRepository,
  type LlmHubStatus,
  type LlmRouteOverride,
} from '@pendi/data';
import { AuditService } from '../audit/audit.service';
import type { AdminContext } from '../common/admin-request';

const RECORD_ID = 'llm_config:routes';
// Used only until the pendi API has published its capabilities snapshot.
const FALLBACK_FEATURES = ['amenity-enrich', 'game-classify', 'chat'];
const FALLBACK_PROVIDERS = ['anthropic', 'sarvam', 'openrouter'];
// Only a feature that cannot accept EVERY provider needs an entry; the
// published `featureProviders` supersedes this once it lands.
const FALLBACK_FEATURE_PROVIDERS: Record<string, string[]> = {
  chat: ['openrouter', 'anthropic'],
};

export interface LlmMetricSummary {
  feature: string;
  provider: string;
  model: string;
  calls: number;
  ok: number;
  errors: number;
  avgLatencyMs: number;
  inTokens: number;
  outTokens: number;
}

export interface LlmMetrics {
  totals: {
    calls: number;
    ok: number;
    errors: number;
    successRate: number;
    avgLatencyMs: number;
    inTokens: number;
    outTokens: number;
  };
  rows: LlmMetricSummary[];
  series: { day: string; n: number }[];
  days: number;
}

export interface LlmCapabilities {
  features: string[];
  providers: string[];
  /** A feature with no entry accepts every provider in `providers`. */
  featureProviders: Record<string, string[]>;
}

export interface LlmOverview extends LlmCapabilities {
  status: LlmHubStatus | null;
  overrides: Record<string, LlmRouteOverride>;
  /** null = fall through to the env defaults. */
  defaultRoute: LlmRouteOverride | null;
  metrics: LlmMetrics;
}

/**
 * Everything here goes through the shared DB: the pendi API PUBLISHES status and
 * metrics, and this never calls it directly.
 */
@Injectable()
export class LlmService {
  constructor(
    private readonly hub: LlmHubRepository,
    private readonly audit: AuditService,
  ) {}

  /** The static fallback stands in before the pendi API has booted once. */
  private capsFrom(status: LlmHubStatus | null): LlmCapabilities {
    return {
      features: status?.features ?? FALLBACK_FEATURES,
      providers: status ? Object.keys(status.providers) : FALLBACK_PROVIDERS,
      featureProviders: {
        ...FALLBACK_FEATURE_PROVIDERS,
        ...(status?.featureProviders ?? {}),
      },
    };
  }

  async capabilities(): Promise<LlmCapabilities> {
    return this.capsFrom(await this.hub.getStatus());
  }

  async overview(days = 14): Promise<LlmOverview> {
    const [status, routes, metrics] = await Promise.all([
      this.hub.getStatus(),
      this.hub.getRoutes(),
      this.metrics(days),
    ]);
    return {
      status,
      ...this.capsFrom(status),
      overrides: routes?.features ?? {},
      defaultRoute: routes?.defaultRoute ?? null,
      metrics,
    };
  }

  async metrics(days = 14): Promise<LlmMetrics> {
    const cutoff = new Date(Date.now() - days * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const rows = await this.hub.metricsSince(cutoff);

    const byKey = new Map<
      string,
      LlmMetricSummary & { latencyMsSum: number }
    >();
    const byDay = new Map<string, number>();
    const totals = {
      calls: 0,
      ok: 0,
      errors: 0,
      latencyMsSum: 0,
      inTokens: 0,
      outTokens: 0,
    };

    for (const r of rows) {
      totals.calls += r.calls;
      totals.ok += r.ok;
      totals.errors += r.errors;
      totals.latencyMsSum += r.latencyMsSum;
      totals.inTokens += r.inTokens;
      totals.outTokens += r.outTokens;
      byDay.set(r.day, (byDay.get(r.day) ?? 0) + r.calls);

      // Per (feature, provider, model), so a feature that switched models shows
      // a line each rather than one merged average.
      const key = `${r.feature}:${r.provider}:${r.model}`;
      const agg = byKey.get(key) ?? {
        feature: r.feature,
        provider: r.provider,
        model: r.model,
        calls: 0,
        ok: 0,
        errors: 0,
        avgLatencyMs: 0,
        inTokens: 0,
        outTokens: 0,
        latencyMsSum: 0,
      };
      agg.calls += r.calls;
      agg.ok += r.ok;
      agg.errors += r.errors;
      agg.inTokens += r.inTokens;
      agg.outTokens += r.outTokens;
      agg.latencyMsSum += r.latencyMsSum;
      byKey.set(key, agg);
    }

    const rowsOut: LlmMetricSummary[] = [...byKey.values()].map((a) => ({
      feature: a.feature,
      provider: a.provider,
      model: a.model,
      calls: a.calls,
      ok: a.ok,
      errors: a.errors,
      avgLatencyMs: a.calls ? Math.round(a.latencyMsSum / a.calls) : 0,
      inTokens: a.inTokens,
      outTokens: a.outTokens,
    }));

    const series = [...byDay.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, n]) => ({ day, n }));

    return {
      totals: {
        calls: totals.calls,
        ok: totals.ok,
        errors: totals.errors,
        successRate: totals.calls
          ? Math.round((totals.ok / totals.calls) * 100)
          : 0,
        avgLatencyMs: totals.calls
          ? Math.round(totals.latencyMsSum / totals.calls)
          : 0,
        inTokens: totals.inTokens,
        outTokens: totals.outTokens,
      },
      rows: rowsOut,
      series,
      days,
    };
  }

  /** REPLACES both; the controller has already validated them. */
  async setRoutes(
    features: Record<string, LlmRouteOverride>,
    admin: AdminContext,
    defaultRoute: LlmRouteOverride | null = null,
  ): Promise<unknown> {
    const before = await this.hub.getRoutes();
    const after = await this.hub.setRoutes(features, admin.email, defaultRoute);
    await this.audit.record({
      admin,
      action: before ? 'update' : 'create',
      entity: 'config',
      recordId: RECORD_ID,
      before: before
        ? {
            features: before.features,
            defaultRoute: before.defaultRoute ?? null,
          }
        : null,
      after: after
        ? { features: after.features, defaultRoute: after.defaultRoute ?? null }
        : null,
    });
    return after;
  }
}
