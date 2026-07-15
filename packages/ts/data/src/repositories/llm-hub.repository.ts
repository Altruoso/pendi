import { BaseRepository } from "../base.repository";

/** A provider+model a feature is pinned to. */
export interface LlmRouteOverride {
  provider: string;
  model: string;
}

/**
 * Admin-set routing overrides for the model hub. Stored as one singleton
 * record (`llm_config:routes`); the pendi API reads it (cached) so an admin
 * can repoint a feature at a different provider/model without a redeploy.
 * A feature absent from `features` falls back to `defaultRoute` (when set and
 * eligible for that feature), then the env/code default.
 */
export interface LlmRoutesConfig {
  features: Record<string, LlmRouteOverride>;
  /** Global default provider+model — serves every feature it is eligible for
   *  that has no per-feature override. Null/absent = env defaults. */
  defaultRoute?: LlmRouteOverride | null;
  updatedAt: string;
  updatedBy?: string;
}

/** What a provider can do, published by the hub so the admin UI knows the
 *  selectable options without holding the provider API keys itself. */
export interface LlmProviderStatus {
  configured: boolean;
  model: string;
  /** Curated selectable models (first = the default). Optional for snapshots
   *  written before catalogs existed. */
  models?: string[];
}

/**
 * Capabilities snapshot the pendi API publishes on boot (`llm_config:status`):
 * which providers are keyed and each feature's env/code default route. The
 * admin console reads it to render the switch UI.
 */
export interface LlmHubStatus {
  providers: Record<string, LlmProviderStatus>;
  features: string[];
  /**
   * Providers eligible to serve each feature — a feature's route candidates, in
   * preference order (e.g. chat is Anthropic-only because its agent loop is
   * bound to the Anthropic SDK). The admin UI offers only these per feature.
   * Optional for back-compat with snapshots written before this field existed;
   * consumers then fall back to every provider.
   */
  featureProviders?: Record<string, string[]>;
  defaults: Record<string, LlmRouteOverride>;
  updatedAt: string;
}

/** One daily usage bucket per (feature, provider). */
export interface LlmMetricRow {
  feature: string;
  provider: string;
  model: string;
  day: string; // YYYY-MM-DD (UTC)
  calls: number;
  ok: number;
  errors: number;
  latencyMsSum: number;
  inTokens: number;
  outTokens: number;
}

/** Args for recording one hub call. */
export interface LlmMetricSample {
  feature: string;
  provider: string;
  model: string;
  ok: boolean;
  latencyMs: number;
  inTokens: number;
  outTokens: number;
  day: string;
}

/**
 * Model-hub control plane: per-feature routing overrides, the published
 * capabilities snapshot, and per-day usage metrics — all in the shared DB so
 * the admin console (writes routes, reads everything) and the pendi API (reads
 * routes, writes metrics + status) stay in sync without talking to each other.
 */
export class LlmHubRepository extends BaseRepository {
  protected tableName = "llm_metric";

  /**
   * True when an error is SurrealDB's "table does not exist" — the hub's
   * `llm_config`/`llm_metric` tables are defined by the pendi API's
   * `defineCoreSchema` on boot, but the admin console connects to the same DB
   * independently and may read before the pendi API has ever booted. A read in
   * that window means "nothing published yet" (null/empty), not a failure.
   */
  private isMissingTable(err: unknown): boolean {
    return err instanceof Error && /table .* does not exist/i.test(err.message);
  }

  // ── routing overrides (llm_config:routes) ────────────────────────────────

  async getRoutes(): Promise<LlmRoutesConfig | null> {
    try {
      const [rows] = await this.db.query<[Record<string, unknown>[]]>(
        "SELECT * FROM llm_config:routes",
      );
      const p = this.plain(rows?.[0]);
      return p ? (p as unknown as LlmRoutesConfig) : null;
    } catch (err) {
      if (this.isMissingTable(err)) return null;
      throw err;
    }
  }

  async setRoutes(
    features: Record<string, LlmRouteOverride>,
    updatedBy?: string,
    defaultRoute?: LlmRouteOverride | null,
  ): Promise<LlmRoutesConfig | null> {
    await this.db.query("UPSERT llm_config:routes CONTENT $__data", {
      __data: {
        features,
        defaultRoute: defaultRoute ?? null,
        updatedBy,
        updatedAt: new Date().toISOString(),
      },
    });
    return this.getRoutes();
  }

  // ── capabilities snapshot (llm_config:status) ─────────────────────────────

  async getStatus(): Promise<LlmHubStatus | null> {
    try {
      const [rows] = await this.db.query<[Record<string, unknown>[]]>(
        "SELECT * FROM llm_config:status",
      );
      const p = this.plain(rows?.[0]);
      return p ? (p as unknown as LlmHubStatus) : null;
    } catch (err) {
      if (this.isMissingTable(err)) return null;
      throw err;
    }
  }

  async setStatus(status: Omit<LlmHubStatus, "updatedAt">): Promise<void> {
    await this.db.query("UPSERT llm_config:status CONTENT $__data", {
      __data: { ...status, updatedAt: new Date().toISOString() },
    });
  }

  // ── usage metrics (llm_metric, one row per feature:provider:day) ───────────

  /** Increment a day's bucket — one per (feature, provider, MODEL, day), so
   *  switching a feature's model mid-day starts a fresh row instead of folding
   *  both models' calls into one (which also overwrote which model ran).
   *  Counters coalesce from NONE so the first call creates the row cleanly. */
  async record(m: LlmMetricSample): Promise<void> {
    await this.db.query(
      `UPSERT type::record('llm_metric', [$feature, $provider, $model, $day]) SET
         feature = $feature, provider = $provider, model = $model, day = $day,
         calls = (calls ?? 0) + 1,
         ok = (ok ?? 0) + $okN,
         errors = (errors ?? 0) + $errN,
         latencyMsSum = (latencyMsSum ?? 0) + $lat,
         inTokens = (inTokens ?? 0) + $inT,
         outTokens = (outTokens ?? 0) + $outT,
         updatedAt = time::now()`,
      {
        feature: m.feature,
        provider: m.provider,
        model: m.model,
        day: m.day,
        okN: m.ok ? 1 : 0,
        errN: m.ok ? 0 : 1,
        lat: Math.round(m.latencyMs),
        inT: m.inTokens,
        outT: m.outTokens,
      },
    );
  }

  /** Daily buckets on/after `sinceDay` (YYYY-MM-DD), oldest first. */
  async metricsSince(sinceDay: string): Promise<LlmMetricRow[]> {
    let rows: Record<string, unknown>[] | undefined;
    try {
      [rows] = await this.db.query<[Record<string, unknown>[]]>(
        "SELECT * FROM llm_metric WHERE day >= $since ORDER BY day",
        { since: sinceDay },
      );
    } catch (err) {
      if (this.isMissingTable(err)) return [];
      throw err;
    }
    return (rows ?? [])
      .map((r) => this.plain(r))
      .filter((r): r is Record<string, unknown> => r !== null)
      .map((r) => r as unknown as LlmMetricRow);
  }
}
