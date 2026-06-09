import {
  DayPlan,
  GeneratedDayPlan,
  OnboardingProfile,
  type ConnectivityMode,
  type PlanHistoryEntry,
} from "@pendi/types";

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
  /** Stable user id for server-stored profiles (minimal identity, pre-auth). */
  userId?: string;
  /** Override the fetch implementation (e.g. Tauri's, or a test double). */
  fetch?: typeof fetch;
}

/** Minimal, typed client for the Pendi API. Responses are validated with Zod. */
export class PendiClient {
  private readonly baseUrl: string;
  private readonly mode: ConnectivityMode;
  private readonly token?: string;
  private readonly userId?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: PendiClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.mode = options.mode ?? "hosted";
    this.token = options.token;
    this.userId = options.userId;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
  }

  private async request(path: string, init?: RequestInit): Promise<Response> {
    const headers = new Headers(init?.headers);
    if (this.token) headers.set("authorization", `Bearer ${this.token}`);
    if (this.userId) headers.set("x-user-id", this.userId);
    headers.set("accept", "application/json");
    return this.fetchImpl(`${this.baseUrl}${path}`, { ...init, headers });
  }

  private async json(path: string, init?: RequestInit): Promise<unknown> {
    const res = await this.request(path, init);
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

  /** The connectivity mode this client was constructed with. */
  get connectivityMode(): ConnectivityMode {
    return this.mode;
  }

  /** Generate a day's plan from the profile (energy curve + recommendation blocks). */
  async generateDayPlan(
    profile: OnboardingProfile,
    date: string,
    history: PlanHistoryEntry[] = [],
  ): Promise<GeneratedDayPlan> {
    const data = await this.json(`/plans/generate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile, date, history }),
    });
    return GeneratedDayPlan.parse(data);
  }

  /** Fetch the persisted plan for a given ISO date (YYYY-MM-DD). */
  async getDayPlan(date: string): Promise<DayPlan> {
    return DayPlan.parse(await this.json(`/plans/${date}`));
  }

  /** The server-stored onboarding profile for this user, or null if none yet. */
  async getProfile(): Promise<OnboardingProfile | null> {
    const res = await this.request(`/profile`, { method: "GET" });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`Pendi API ${res.status} ${res.statusText} for /profile`);
    }
    return OnboardingProfile.parse(await res.json());
  }

  /** Upsert the onboarding profile for this user. */
  async saveProfile(profile: OnboardingProfile): Promise<OnboardingProfile> {
    const data = await this.json(`/profile`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(profile),
    });
    return OnboardingProfile.parse(data);
  }
}
