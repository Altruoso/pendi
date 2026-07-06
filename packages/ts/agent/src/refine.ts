/**
 * Framework-neutral prompt builders + parsers for the three AI "accelerators"
 * that ride on top of the deterministic floor: personalized suggestions, the
 * Motivator line, and free-text amenity enrichment. These are pure — a system
 * string, a user string, and a parser — with no transport of their own, so the
 * server (its direct Anthropic client / model hub) and the on-device BYOK client
 * (a browser Anthropic client over the Tauri host fetch) share ONE copy of the
 * prompt text and the parse. Neither owns the transport; they just build the
 * request and shape the reply, so the two paths can never drift apart.
 *
 * The prompt strings below are lifted verbatim from the server's SuggestService
 * so behaviour stays byte-identical. Do not reword them.
 */
import {
  AmenitySuggestion,
  EnrichAmenityResponse,
  FeedSuggestion,
  GoalSuggestion,
  ProjectPlanSuggestion,
  type OnboardingProfile,
  type SuggestKind,
  type SuggestProjectPlanRequest,
  type SuggestResponse,
} from "@pendi/types";
import { z } from "zod";

/**
 * A uniform, transport-agnostic completion for callers that want to route the
 * prompt builders below through a single seam (the server's model hub, an
 * on-device browser Anthropic client, …). The builder functions in this file do
 * NOT require it — they only construct strings and parse text — but a caller can
 * adopt this shape to keep its call sites identical across transports.
 */
export type RefineComplete = (req: {
  system: string;
  user: string;
  maxTokens: number;
  jsonSchema?: object;
}) => Promise<string>;

// ── Suggestions ("More ideas ✨") ────────────────────────────────────────────

export const SUGGEST_SYSTEM =
  "You are Pendi, a warm day-planning companion. Personalize suggestions to the profile — " +
  "build on the person's own words first: their bio/self-description, how they focus, and what " +
  "already fills their days. Never suggest something already in their lists. Return ONLY JSON, " +
  "exactly the shape requested.";

/** The JSON shape the model is asked to return, per suggestion kind. */
export function suggestShape(kind: SuggestKind): string {
  return kind === "goals"
    ? '{"items":[{"label":string,"category":"exercise|practice|create|play|read|social|relax|chores|other","durationMin":number,"cadencePerWeek":1-7,"preferredWindow":"morning|midday|afternoon|evening|anytime","blurb":string}]}'
    : kind === "amenities"
      ? '{"items":[{"label":string,"category":"home|fitness|outdoor|tech|game|other","tags":string[],"blurb":string}]}'
      : '{"items":[{"title":string,"url":string,"blurb":string}]}';
}

/** The task line, per suggestion kind. */
export function suggestAsk(kind: SuggestKind): string {
  return kind === "goals"
    ? "Suggest up to 6 NEW goals/hobbies/practices this person would plausibly love, given their age, location, amenities, and existing goals. Mix maintenance (fitness) and growth (skills, exams relevant to their age/region). Short warm blurbs."
    : kind === "amenities"
      ? 'Suggest up to 6 amenities (spaces, gear, games) this person likely has or would benefit from listing, given their goals and location. Tags are capability markers like "indoor","cardio","vr","art".'
      : "Suggest up to 6 RSS/Atom feeds (real, well-known, working URLs only) matching their interests. Prefer official feeds.";
}

/** The labels the model must not re-suggest (existing goals / amenities). */
export function suggestHave(
  kind: SuggestKind,
  profile: OnboardingProfile,
): string[] {
  return kind === "goals"
    ? profile.goals.map((g) => g.label)
    : kind === "amenities"
      ? profile.amenities.map((a) => a.label)
      : [];
}

/** The single user turn: the ask + the requested shape + the profile JSON. */
export function suggestUserContent(
  kind: SuggestKind,
  profile: OnboardingProfile,
  have: string[],
): string {
  const ask = suggestAsk(kind);
  const shape = suggestShape(kind);
  return (
    `${ask}\nReturn JSON: ${shape}\n\nProfile: ` +
    JSON.stringify({
      age: profile.age,
      sex: profile.sex,
      location: profile.location.label,
      // The person's own words come first — suggestions build on these.
      bio: profile.bio || undefined,
      personality: profile.personality,
      focusStyle: profile.focusStyle,
      understanding: profile.understanding?.summary || undefined,
      commitments: profile.commitments.map((c) => c.label),
      amenities: profile.amenities.map((a) => a.label),
      goals: profile.goals.map((g) => `${g.label} (${g.category})`),
      already: have,
    })
  );
}

/**
 * Extract the JSON object from the model reply, cap at 8 items, Zod-parse per
 * kind, and drop anything already in the user's lists. Throws on unparseable
 * JSON — the caller wraps this in its transport's try/catch and returns the
 * empty response, exactly as the server does.
 */
export function parseSuggest(
  kind: SuggestKind,
  rawText: string,
  have: string[],
  aiAvailable: boolean,
): SuggestResponse {
  const empty: SuggestResponse = {
    aiAvailable,
    goals: [],
    amenities: [],
    feeds: [],
  };
  const json = JSON.parse(
    rawText.slice(rawText.indexOf("{"), rawText.lastIndexOf("}") + 1),
  ) as { items?: unknown[] };
  const items = (json.items ?? []).slice(0, 8);
  const haveSet = new Set(have.map((l) => l.toLowerCase()));
  const fresh = <T extends { label?: string; title?: string }>(x: T) =>
    !haveSet.has((x.label ?? x.title ?? "").toLowerCase());

  if (kind === "goals") {
    return {
      ...empty,
      goals: items
        .map((i) => GoalSuggestion.safeParse(i))
        .flatMap((p) => (p.success ? [p.data] : []))
        .filter(fresh),
    };
  }
  if (kind === "amenities") {
    return {
      ...empty,
      amenities: items
        .map((i) => AmenitySuggestion.safeParse(i))
        .flatMap((p) => (p.success ? [p.data] : []))
        .filter(fresh),
    };
  }
  return {
    ...empty,
    feeds: items
      .map((i) => FeedSuggestion.safeParse(i))
      .flatMap((p) => (p.success ? [p.data] : [])),
  };
}

// ── Motivator line ───────────────────────────────────────────────────────────

export const MOTIVATE_SYSTEM =
  "You are Pendi, a warm, calm day-planning companion. Reply with EXACTLY ONE " +
  "original, gentle line of encouragement to set the tone for the day. No clichés, " +
  "no quotation marks, no emojis, no author or attribution, no preamble or sign-off " +
  "— output only the line itself.";

/** The single user turn: length cap + seed for variation. */
export function motivateUserContent(maxWords: number, seed: number): string {
  return (
    `Write the line in at most ${maxWords} words. Keep it a complete thought ` +
    `(never cut it off or end with an ellipsis). Make variation #${seed} distinct ` +
    `from earlier ones.`
  );
}

/** Trim the reply and strip any surrounding quotes the model added. */
export function cleanMotivate(rawText: string): string {
  return rawText
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .trim();
}

// ── Amenity enrichment ───────────────────────────────────────────────────────

export const ENRICH_SYSTEM =
  "Classify an amenity (space, gear, or game someone has access to) for a day-planning app. " +
  'Return ONLY JSON: {"category":"home|fitness|outdoor|tech|game|other","tags":string[]}. ' +
  "Tags are lowercase capability markers from: indoor, outdoor, cardio, strength, flexibility, " +
  "vr, console, pc, art, music, reading, cooking, social, relax, focus, cozy, rhythm, dance, " +
  "daylight, cycling, gaming — plus at most one custom tag if essential.";

/** The single user turn. */
export function enrichUserContent(label: string): string {
  return `Amenity: ${label}`;
}

/**
 * The JSON Schema for the amenity-enrichment structured output — the same shape
 * the server hands the model hub. The server wraps it in `jsonSchemaBody(...)`
 * to strip the `$schema` header for its OpenAI-compatible providers; that
 * transport-specific step stays on the server.
 */
export const ENRICH_SCHEMA = z.toJSONSchema(EnrichAmenityResponse) as Record<
  string,
  unknown
>;

/**
 * Coerce a model reply into an `EnrichAmenityResponse` — accepts either an
 * already-parsed value (the model hub's structured `json`) or raw reply text (a
 * plain messages call), extracting the first JSON object from a string before
 * Zod-parsing. Returns null when nothing valid is found; the caller then keeps
 * its deterministic floor.
 */
export function parseEnrich(raw: unknown): EnrichAmenityResponse | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start === -1 || end === -1 || end < start) return null;
    try {
      value = JSON.parse(raw.slice(start, end + 1));
    } catch {
      return null;
    }
  }
  const parsed = EnrichAmenityResponse.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * Merge the AI enrichment over the deterministic floor: a vague `other` category
 * yields to the floor's keyword guess, and tags are the unique union of both.
 */
export function mergeEnrich(
  floor: EnrichAmenityResponse,
  parsed: EnrichAmenityResponse,
): EnrichAmenityResponse {
  return {
    category: parsed.category === "other" ? floor.category : parsed.category,
    tags: [...new Set([...floor.tags, ...parsed.tags])],
  };
}

/* ── Project decomposition (the project form's "✨ Draft steps") ─────────────
 * Drafts a WBS-style step list that PREFILLS the editable step editor
 * (docs/PROJECTS.md): concrete deliverables, honest three-point effort with
 * the pessimistic leg wider, dependencies only for real blockers. The reply
 * is a starting point the user rewrites; with no key the form starts empty. */

export const PROJECT_PLAN_SYSTEM =
  "You draft a step list for a project form in a warm day-planning app. " +
  "Rules, all load-bearing: steps are CONCRETE deliverables in doing order, " +
  "each sized between 15 minutes and 4 hours of focused effort (split anything bigger); " +
  "estimateMin is the LIKELY effort in minutes; when unsure include optimisticMin and " +
  "pessimisticMin with the pessimistic leg WIDER than the optimistic one (overruns skew up); " +
  "dependsOnIndex lists indices of EARLIER steps only, and ONLY when doing this step before the other would be physically impossible or produce rework - PARALLEL IS THE DEFAULT: most steps in a real project run side by side, so most steps should have NO dependencies (setting up a repo never waits on defining scope; design never waits on tooling); a fully sequential chain is almost always wrong; " +
  "6 to 12 steps suits most personal projects (fewer is fine, never pad); NEVER invent dates. " +
  "Everything you return prefills an editable form; the person's edit wins. " +
  'Return ONLY JSON: {"steps":[{"title":string ≤160,"note":string (optional),' +
  '"estimateMin":number,"optimisticMin":number (optional),"pessimisticMin":number (optional),' +
  '"dependsOnIndex":number[] (optional)}],"note":string ≤240 (optional, one honest caveat)}.';

/** The single user turn for the project decomposition. */
export function projectPlanUserContent(
  req: SuggestProjectPlanRequest,
  todayIso: string,
): string {
  return [
    `Project: ${req.title}`,
    req.description ? `About it: ${req.description}` : null,
    req.targetDate ? `Deadline: ${req.targetDate}` : null,
    `Today: ${todayIso}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Coerce a model reply into a `ProjectPlanSuggestion` (first JSON object in
 * the text, Zod-parsed, steps capped by the schema). Null when nothing valid
 * is found — the caller keeps its deterministic floor: an empty, fully
 * manual step list.
 */
export function parseProjectPlan(raw: unknown): ProjectPlanSuggestion | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start === -1 || end === -1 || end < start) return null;
    try {
      value = JSON.parse(raw.slice(start, end + 1));
    } catch {
      return null;
    }
  }
  const parsed = ProjectPlanSuggestion.safeParse(value);
  return parsed.success ? parsed.data : null;
}
