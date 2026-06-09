import { DayPlan, type ConnectivityMode } from "@pendi/types";

export type { ConnectivityMode } from "@pendi/types";

/**
 * Configuration for a {@link PendiClient}.
 *
 * The client is backend-agnostic: point `baseUrl` at the default hosted API or
 * any self-hosted instance. In BYOK / on-device modes the host app may route
 * requests locally instead — see docs/ARCHITECTURE.md.
 */
export interface PendiClientOptions {
  /** Base URL of the Pendi API (hosted or self-hosted). */
  baseUrl: string;
  /** Which connectivity mode this client is operating in. */
  mode?: ConnectivityMode;
  /** Bearer token for authenticated requests, when applicable. */
  token?: string;
  /** Override the fetch implementation (e.g. Tauri's, or a test double). */
  fetch?: typeof fetch;
}

/** Minimal, typed client for the Pendi API. Responses are validated with Zod. */
export class PendiClient {
  private readonly baseUrl: string;
  private readonly mode: ConnectivityMode;
  private readonly token?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: PendiClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.mode = options.mode ?? "hosted";
    this.token = options.token;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
  }

  private async request(path: string, init?: RequestInit): Promise<unknown> {
    const headers = new Headers(init?.headers);
    if (this.token) headers.set("authorization", `Bearer ${this.token}`);
    headers.set("accept", "application/json");
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });
    if (!res.ok) {
      throw new Error(`Pendi API ${res.status} ${res.statusText} for ${path}`);
    }
    return res.json();
  }

  /** Liveness check — resolves true if the API base URL is reachable. */
  async ping(): Promise<boolean> {
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/`, { method: "GET" });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** The API base URL this client targets. */
  get baseURL(): string {
    return this.baseUrl;
  }

  /** Fetch the plan for a given ISO date (YYYY-MM-DD). */
  async getDayPlan(date: string): Promise<DayPlan> {
    const data = await this.request(`/plans/${date}`);
    return DayPlan.parse(data);
  }

  /** The connectivity mode this client was constructed with. */
  get connectivityMode(): ConnectivityMode {
    return this.mode;
  }
}
