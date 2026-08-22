/**
 * Rhythms — the "pick it back up" recommender (docs/GOALS.md). Pure and
 * keyless: the button calls this and works with zero keys configured, and AI
 * only ever polishes the phrasing on top.
 *
 * Judged on RECENCY — staleness is `daysSince − cadence` — not on finish lines
 * (pursuits) or a weekly cadence (goals).
 */
import type {
  Amenity,
  AmenityCategory,
  GoalCategory,
  OnboardingProfile,
  Rhythm,
  RhythmCategory,
  RhythmSuggestion,
  WeatherSummary,
} from "@pendi/types";
import { daysBetweenISO } from "./time.js";
import {
  inferAmenityTags,
  isOutdoorUnfriendly,
  normalizeAmenities,
} from "./substitutions.js";

/** Gentle default gap (days) per category when a rhythm sets no `cadenceDays`.
 *  Deliberately loose — these are nudges, never deadlines. */
const CATEGORY_CADENCE_DAYS: Record<RhythmCategory, number> = {
  chore: 7,
  hobby: 10,
  play: 10,
  movement: 3,
  social: 7,
  selfcare: 5,
  outdoor: 7,
  other: 14,
};

/** Per-category call to action — warm, a question, never an order. */
const CATEGORY_CTA: Record<RhythmCategory, string> = {
  chore: "Tackle it today?",
  hobby: "Fancy a session today?",
  play: "Fancy a session today?",
  movement: "Get moving today?",
  social: "Reach out today?",
  selfcare: "Make a little time today?",
  outdoor: "Out for it today?",
  other: "Worth a moment today?",
};

const cadenceOf = (r: Rhythm): number =>
  r.cadenceDays ?? CATEGORY_CADENCE_DAYS[r.category];

/**
 * The gap this rhythm is judged against — the user's own `cadenceDays`, or the
 * gentle per-category default when they never set one. Exported so the
 * rhythm-nudge publisher measures "gone quiet" against the same number this
 * file ranks by, rather than re-declaring the defaults and drifting.
 */
export const cadenceDaysOf = (r: Rhythm): number => cadenceOf(r);

const isOutdoor = (r: Rhythm): boolean =>
  r.category === "outdoor" || r.tags.includes("outdoor");

const isIndoor = (r: Rhythm): boolean => r.tags.includes("indoor");

/** "today" / "yesterday" / "N days ago" / "~N weeks ago" / "~N months ago". */
function lastDoneLabel(daysSince: number): string {
  if (daysSince <= 0) return "today";
  if (daysSince === 1) return "yesterday";
  if (daysSince < 14) return `${daysSince} days ago`;
  if (daysSince < 60) return `${Math.round(daysSince / 7)} weeks ago`;
  return `${Math.round(daysSince / 30)} months ago`;
}

interface Scored {
  rhythm: Rhythm;
  daysSince?: number;
  /** Higher = more worth surfacing; days past its cadence (≈0 when just due). */
  score: number;
}

/** Score one rhythm for "how much does it want picking up, today?". */
function scoreRhythm(
  r: Rhythm,
  date: string,
  weather?: WeatherSummary,
): Scored | null {
  if (r.archived) return null;
  const cadence = cadenceOf(r);
  const daysSince =
    r.lastDoneAt != null
      ? Math.max(0, daysBetweenISO(r.lastDoneAt, date))
      : undefined;
  const score = daysSince != null ? daysSince - cadence : 0;
  // Never suggested when the sky is against it — an indoor rhythm floats up.
  if (isOutdoorUnfriendly(weather) && isOutdoor(r) && !isIndoor(r)) {
    return null;
  }
  // Only surface what's actually due (or never logged — a fresh "give it a go").
  if (score < 0 && daysSince != null) return null;
  return { rhythm: r, daysSince, score };
}

/** Warm reason copy for a scored rhythm. */
function reasonFor(s: Scored): string {
  const { rhythm: r, daysSince } = s;
  const cta = CATEGORY_CTA[r.category];
  if (daysSince == null) return `${r.label} — not logged yet. ${cta}`;
  return `${r.label} — last done ${lastDoneLabel(daysSince)}. ${cta}`;
}

const toSuggestion = (s: Scored): RhythmSuggestion => ({
  rhythmId: s.rhythm.id,
  label: s.rhythm.label,
  category: s.rhythm.category,
  ...(s.rhythm.lastDoneAt != null ? { lastDoneAt: s.rhythm.lastDoneAt } : {}),
  ...(s.daysSince != null ? { daysSince: s.daysSince } : {}),
  ...(s.rhythm.amenityLabel != null
    ? { amenityLabel: s.rhythm.amenityLabel }
    : {}),
  reason: reasonFor(s),
});

/** Most-overdue first; never-logged items sit among the just-due. */
const byScore = (a: Scored, b: Scored): number => b.score - a.score;

/**
 * Rank the user's tracked rhythms into "pick it up?" suggestions. `date` is the
 * user's local YYYY-MM-DD; `opts.weather` enables the outdoor/indoor swap.
 */
export function rankRhythms(
  rhythms: Rhythm[],
  date: string,
  opts?: { weather?: WeatherSummary; limit?: number },
): RhythmSuggestion[] {
  const scored = rhythms
    .map((r) => scoreRhythm(r, date, opts?.weather))
    .filter((s): s is Scored => s !== null)
    .sort(byScore);
  return scored.slice(0, opts?.limit ?? 8).map(toSuggestion);
}

const AMENITY_TO_RHYTHM: Record<AmenityCategory, RhythmCategory> = {
  home: "chore",
  fitness: "movement",
  outdoor: "outdoor",
  tech: "hobby",
  game: "play",
  other: "other",
};

const GOAL_TO_RHYTHM: Record<GoalCategory, RhythmCategory> = {
  exercise: "movement",
  practice: "hobby",
  create: "hobby",
  play: "play",
  read: "hobby",
  social: "social",
  relax: "selfcare",
  chores: "chore",
  other: "other",
};

/** Amenity categories worth offering as "things to pick up" (skip passive
 *  fixtures like a kitchen — those get tracked by hand if at all). */
const SEEDABLE_AMENITY: ReadonlySet<AmenityCategory> = new Set([
  "game",
  "fitness",
  "outdoor",
  "tech",
]);

/**
 * Cross-suggestions from things the user already owns or practices but hasn't
 * tracked as a rhythm yet. Mirrors `pursuits.service.suggestions()`'s amenity
 * loop. **The returned suggestions carry no `rhythmId`** — opting in has to
 * create the Rhythm first.
 */
export function seedRhythmSuggestions(
  profile: OnboardingProfile,
  existing: Rhythm[],
): RhythmSuggestion[] {
  const taken = new Set<string>();
  for (const r of existing) {
    taken.add(r.label.toLowerCase().trim());
    if (r.amenityLabel) taken.add(r.amenityLabel.toLowerCase().trim());
  }
  const out: RhythmSuggestion[] = [];

  for (const a of normalizeAmenities(profile.amenities) as Amenity[]) {
    if (!SEEDABLE_AMENITY.has(a.category)) continue;
    const key = a.label.toLowerCase().trim();
    if (taken.has(key)) continue;
    taken.add(key);
    out.push({
      label: a.label,
      category: AMENITY_TO_RHYTHM[a.category],
      amenityLabel: a.label,
      reason: `You have ${a.label} — track it so Pendi can nudge you to pick it back up.`,
    });
  }

  for (const g of profile.goals) {
    const key = g.label.toLowerCase().trim();
    if (taken.has(key)) continue;
    taken.add(key);
    out.push({
      label: g.label,
      category: GOAL_TO_RHYTHM[g.category],
      reason: `${g.label} is one of your practices — keep an eye on it here too?`,
    });
  }

  return out.slice(0, 8);
}

/** What the agent sees in its per-turn context, so chat is aware without a tool
 *  call. Like `pursuitContextFor`: derived numbers only, stable for a day. */
export interface RhythmContextEntry {
  label: string;
  category: RhythmCategory;
  lastDoneAt?: string;
  daysSince?: number;
  /** Days past its cadence (≈0 when just due; higher = quieter for longer). */
  overdue: number;
}

export function rhythmContextFor(
  rhythms: Rhythm[],
  date: string,
): RhythmContextEntry[] | null {
  const entries = rhythms
    .map((r) => scoreRhythm(r, date))
    .filter((s): s is Scored => s !== null)
    .sort(byScore)
    .slice(0, 6)
    .map(
      (s): RhythmContextEntry => ({
        label: s.rhythm.label,
        category: s.rhythm.category,
        ...(s.rhythm.lastDoneAt != null
          ? { lastDoneAt: s.rhythm.lastDoneAt }
          : {}),
        ...(s.daysSince != null ? { daysSince: s.daysSince } : {}),
        overdue: s.score,
      }),
    );
  return entries.length ? entries : null;
}
