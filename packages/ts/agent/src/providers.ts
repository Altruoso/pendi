/**
 * Provider ports — the BYOK seam, generalizing the API's existing
 * `PLAN_GENERATOR` pattern (token + interface + keyed impl + deterministic
 * fallback). Each external capability is a port with a HOSTED impl (Pendi's
 * server keys) and a CLIENT impl (the user's own key, or a keyless public API).
 * The hosted path is the zero-config default; BYOK is the advanced path.
 *
 * Phase 1 ships `LlmProvider` (chat). `WeatherProvider`/`GameClassifierProvider`
 * are the next data providers; `MediaProvider` (TMDB/AniList/etc.) lands in
 * Phase 2.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type {
  GeoLocation,
  WeatherSummary,
  ClassifyGameResponse,
} from "@pendi/types";

/** The LLM behind chat (and the other AI features). */
export interface LlmProvider {
  /** True when a key is configured (server env, or the user's BYOK key). */
  readonly available: boolean;
  /** The ready Anthropic client, or null when no key is set. */
  client(): Anthropic | null;
  /** The model id (e.g. 'claude-opus-4-8'). */
  readonly model: string;
}

export interface WeatherProvider {
  forLocationOnDate(
    location: GeoLocation,
    isoDate: string,
  ): Promise<WeatherSummary | undefined>;
}

export interface GameClassifierProvider {
  classify(title: string): Promise<ClassifyGameResponse>;
}
