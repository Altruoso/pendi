import {
  AuthResponse,
  DayPlan,
  GeneratedDayPlan,
  OnboardingProfile,
  User,
  type ConnectivityMode,
  type Credentials,
  type PlanHistoryEntry,
  type SignupRequest,
} from "@pendi/types";

export type { ConnectivityMode } from "@pendi/types";

/** A bearer token, or a function that returns the current one (for dynamic auth). */
export type TokenSource = string | (() => string | undefined);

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
  /** Bearer token (or a getter) for authenticated requests. */
  token?: TokenSource;
  /** Override the fetch implementation (e.g. Tauri's, or a test double). */
  fetch?: typeof fetch;
}

/** Minimal, typed client for the Pendi API. Responses are validated with Zod. */
export class PendiClient {
  private readonly baseUrl: string;
  private readonly mode: ConnectivityMode;
  private readonly token?: TokenSource;
  private readonly fetchImpl: typeof fetch;

  constructor(options: PendiClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.mode = options.mode ?? "hosted";
    this.token = options.token;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
  }

  private currentToken(): string | undefined {
    return typeof this.token === "function" ? this.token() : this.token;
  }

  private async request(path: string, init?: RequestInit): Promise<Response> {
    const headers = new Headers(init?.headers);
    const token = this.currentToken();
    if (token) headers.set("authorization", `Bearer ${token}`);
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

  private post(path: string, body: unknown): Promise<unknown> {
    return this.json(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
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

  get baseURL(): string {
    return this.baseUrl;
  }

  get connectivityMode(): ConnectivityMode {
    return this.mode;
  }

  // ── Auth ────────────────────────────────────────────────────────────────

  /** Create an account (the account step of onboarding). */
  async signup(req: SignupRequest): Promise<AuthResponse> {
    return AuthResponse.parse(await this.post(`/auth/signup`, req));
  }

  /** Log in with email + password. */
  async login(credentials: Credentials): Promise<AuthResponse> {
    return AuthResponse.parse(await this.post(`/auth/login`, credentials));
  }

  /** The current authenticated user (uses the bearer token). */
  async me(): Promise<User> {
    return User.parse(await this.json(`/auth/me`));
  }

  // ── Profile & plans (require auth) ───────────────────────────────────────

  /** The signed-in user's onboarding profile, or null if not set up yet. */
  async getProfile(): Promise<OnboardingProfile | null> {
    const res = await this.request(`/profile`, { method: "GET" });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`Pendi API ${res.status} ${res.statusText} for /profile`);
    }
    return OnboardingProfile.parse(await res.json());
  }

  /** Upsert the signed-in user's profile. */
  async saveProfile(profile: OnboardingProfile): Promise<OnboardingProfile> {
    return OnboardingProfile.parse(await this.post(`/profile`, profile));
  }

  /** Generate a day's plan (energy curve + recommendation blocks). */
  async generateDayPlan(
    profile: OnboardingProfile,
    date: string,
    history: PlanHistoryEntry[] = [],
  ): Promise<GeneratedDayPlan> {
    return GeneratedDayPlan.parse(
      await this.post(`/plans/generate`, { profile, date, history }),
    );
  }

  /** Fetch the persisted plan for a given ISO date (YYYY-MM-DD). */
  async getDayPlan(date: string): Promise<DayPlan> {
    return DayPlan.parse(await this.json(`/plans/${date}`));
  }
}
