import type {
	EnrichAmenityResponse,
	OnboardingProfile,
	SuggestKind,
	SuggestResponse,
	SuggestProjectPlanRequest,
	SuggestProjectPlanResponse
} from '@pendi/types';
import {
	createBrowserAnthropic,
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
	parseProjectPlan
} from '@pendi/agent';

type Engine = typeof import('@pendi/engine');

/** The slice of the BYOK store this factory reads (live, at call-time). */
interface ByokLike {
	readonly hasChat: boolean;
	readonly anthropic?: string;
	readonly model: string;
}

/**
 * On-device (BYOK) AI refinement for the three accelerators — personalized
 * suggestions, the Motivator line, and free-text amenity enrichment — so that a
 * user with their own Anthropic key gets the same polish the hosted API gives,
 * instead of only the deterministic floor. Each method shares the server's exact
 * prompt strings + parse via `@pendi/agent/refine` (one source of truth); the
 * only difference is the transport — a browser Anthropic client over the Tauri
 * host `fetchImpl` (CORS-free), reading the key/model from `byok` at call-time so
 * a key added in Settings takes effect without an app restart.
 *
 * AI is never a gate here: with no key every method returns the deterministic
 * floor (empty suggestions / null line / keyword-tagged amenity), exactly as the
 * keyless server floor does.
 */
export function makeLocalSuggest(
	fetchImpl: typeof globalThis.fetch,
	byok: ByokLike,
	engine: Engine,
	getProfile: () => Promise<OnboardingProfile | null>
) {
	/** One non-streaming completion against the BYOK key; returns the joined text
	 *  parts (mirrors the server's `msg.content.map(...).join('')`). */
	async function complete(system: string, user: string, maxTokens: number): Promise<string> {
		const client = createBrowserAnthropic({ apiKey: byok.anthropic ?? '', fetch: fetchImpl });
		const msg = await client.messages.create({
			model: byok.model,
			max_tokens: maxTokens,
			system,
			messages: [{ role: 'user', content: user }]
		});
		return msg.content.map((c) => (c.type === 'text' ? c.text : '')).join('');
	}

	const emptySuggest = (aiAvailable: boolean): SuggestResponse => ({
		aiAvailable,
		goals: [],
		amenities: [],
		feeds: []
	});

	return {
		/** "✨ Draft steps" for the project form — same prompt + parse as the
		 *  hosted SuggestService via the refine seam; no key = empty form. */
		suggestProjectPlan: async (
			req: SuggestProjectPlanRequest
		): Promise<SuggestProjectPlanResponse> => {
			if (!byok.hasChat) return { aiAvailable: false };
			try {
				const parsed = parseProjectPlan(
					await complete(
						PROJECT_PLAN_SYSTEM,
						projectPlanUserContent(req, new Date().toISOString().slice(0, 10)),
						1200
					)
				);
				return parsed ? { aiAvailable: true, suggestion: parsed } : { aiAvailable: true };
			} catch {
				return { aiAvailable: true };
			}
		},
		/** AI "more ideas" for goals / amenities / feeds. No key → the empty,
		 *  aiAvailable:false response (the curated presets still carry the UI). */
		suggest: async (kind: SuggestKind): Promise<SuggestResponse> => {
			if (!byok.hasChat) return emptySuggest(false);
			const profile = await getProfile();
			if (!profile) return emptySuggest(true);
			const have = suggestHave(kind, profile);
			try {
				const text = await complete(SUGGEST_SYSTEM, suggestUserContent(kind, profile, have), 1200);
				return parseSuggest(kind, text, have, true);
			} catch {
				return emptySuggest(true);
			}
		},

		/** One warm Motivator line sized to the caller. No key (or a miss) → null,
		 *  and the widget falls back to its built-in warm vocabulary. */
		generateMotivation: async (opts: {
			maxWords?: number;
			seed?: number;
		}): Promise<string | null> => {
			if (!byok.hasChat) return null;
			const maxWords = Math.max(3, Math.min(40, Math.round(opts.maxWords ?? 16)));
			const seed = Math.trunc(opts.seed ?? 0);
			try {
				const text = cleanMotivate(
					await complete(MOTIVATE_SYSTEM, motivateUserContent(maxWords, seed), 120)
				);
				return text || null;
			} catch {
				return null;
			}
		},

		/** Capability tags + category for a free-text amenity. The engine floor is
		 *  always returned; a BYOK key merges the AI refinement over it (best-effort,
		 *  any error → floor). */
		enrichAmenity: async (label: string): Promise<EnrichAmenityResponse> => {
			const floor: EnrichAmenityResponse = {
				category: engine.inferCategory(label),
				tags: engine.inferAmenityTags(label)
			};
			if (!byok.hasChat) return floor;
			try {
				const parsed = parseEnrich(await complete(ENRICH_SYSTEM, enrichUserContent(label), 200));
				return parsed ? mergeEnrich(floor, parsed) : floor;
			} catch {
				return floor;
			}
		}
	};
}
