/**
 * Weather + amenity-aware substitutions — when the sky ruins the plan, swap
 * the *how*, not the *what*. An outdoor-unfriendly day doesn't cancel cardio;
 * it routes it through whatever indoor-capable amenity the user owns
 * (Beat Saber on a Quest 3, a treadmill, a skipping rope…).
 *
 * Amenities may be legacy strings or tagged objects; strings get a best-effort
 * tag inference so substitution works before the user upgrades their list.
 * Grounded in attention-restoration + acute-exercise research: the point is to
 * keep movement (and ideally daylight) in the day, indoors when needed.
 */
import type {
  Amenity,
  AmenityCategory,
  PlanBlock,
  WeatherSummary,
} from "@pendi/types";

/** WMO weather codes that make outdoor activity a hard sell. */
const BAD_WEATHER = new Set([
  45,
  48, // fog
  51,
  53,
  55,
  56,
  57, // drizzle
  61,
  63,
  65,
  66,
  67, // rain
  71,
  73,
  75,
  77, // snow
  80,
  81,
  82,
  85,
  86, // showers
  95,
  96,
  99, // thunderstorms
]);

/** Is this weather hostile to outdoor blocks (rain/snow/storm or extreme temps)? */
export function isOutdoorUnfriendly(weather?: WeatherSummary): boolean {
  if (!weather) return false;
  if (BAD_WEATHER.has(weather.code)) return true;
  return weather.tempC <= 2 || weather.tempC >= 38;
}

/** Keyword → tags fallback for legacy string amenities. */
const TAG_HINTS: [RegExp, string[]][] = [
  [/beat ?saber|supernatural|fitxr/i, ["vr", "cardio", "indoor"]],
  [/quest|psvr|vive|index|vr/i, ["vr", "indoor"]],
  [
    /treadmill|elliptical|exercise bike|spin bike|rowing/i,
    ["cardio", "indoor"],
  ],
  [/ring fit|just dance|zwift/i, ["cardio", "indoor"]],
  [/skipping|jump rope/i, ["cardio", "indoor"]],
  [/gym/i, ["cardio", "strength", "indoor"]],
  [/yoga|mat/i, ["flexibility", "indoor"]],
  [/dumbbell|kettlebell|weights|barbell/i, ["strength", "indoor"]],
  [/pool/i, ["cardio"]],
  [/park|trail/i, ["outdoor"]],
  [/kitchen/i, ["cooking", "indoor"]],
  // Game hosts — organizational tags, no `cardio`, so they never become an
  // indoor-cardio substitute; they just let "what runs games" read uniformly
  // for a free-typed device (a Gaming PC is as much a host as a preset PS5).
  [/gaming pc|\bpc\b|computer|desktop/i, ["pc", "indoor"]],
  [/playstation|ps[45]|xbox|switch|console/i, ["console", "indoor"]],
  // Instruments & making — capability tags for grouping/seeding, not cardio.
  [/guitar|piano|keyboard|midi|violin|drums?/i, ["music", "indoor"]],
  [/easel|canvas|stylus|tablet|sketchbook/i, ["art", "indoor"]],
  [/e-?reader|kindle|kobo/i, ["reading", "indoor", "relax"]],
  // The racket IS the cardio item (badminton/tennis drills travel anywhere)…
  [/racket|racquet/i, ["cardio"]],
  // …but a court is a PLACE: tag it `outdoor` ONLY, never `cardio`, or the
  // tier-3 selector (`cardio` && !`outdoor`) would wrongly pull a "tennis
  // court" indoors on a rainy day.
  [/court/i, ["outdoor"]],
];

/**
 * Best-effort category for a free-text amenity label, from keyword hints. The
 * keyless floor behind amenity enrichment — the AI layer only refines this when
 * a key is present, and it degrades to it identically on server and on-device
 * (so the "✨" tagging is never gated behind the LLM). Kept next to
 * {@link inferAmenityTags} so both halves of enrichment share one home.
 */
export function inferCategory(label: string): AmenityCategory {
  const l = label.toLowerCase();
  if (
    /saber|supernatural|fitxr|ring fit|just dance|zwift|stardew|chess|valorant|minecraft|fortnite|golf/.test(
      l,
    )
  )
    return "game";
  if (
    /quest|psvr|vive|index|switch|playstation|ps5|xbox|gaming pc|e-?reader|kindle|tablet|headphone|tv|monitor/.test(
      l,
    )
  )
    return "tech";
  if (
    /gym|dumbbell|kettlebell|treadmill|elliptical|yoga|mat|rope|weights|barbell|bike trainer|running shoes/.test(
      l,
    )
  )
    return "fitness";
  if (/park|trail|pool|court|beach|garden|lake/.test(l)) return "outdoor";
  if (/kitchen|desk|balcony|terrace|bathtub|nook|room|studio/.test(l))
    return "home";
  return "other";
}

/** Best-effort tags for a label, from the keyword hints. */
export function inferAmenityTags(label: string): string[] {
  const tags = new Set<string>();
  for (const [re, ts] of TAG_HINTS) {
    if (re.test(label)) ts.forEach((t) => tags.add(t));
  }
  return [...tags];
}

/**
 * Normalize `(string | Amenity)[]` → `Amenity[]`. Strings — and objects the
 * user never tagged — get keyword-inferred tags so substitution still works.
 */
export function normalizeAmenities(
  amenities: ReadonlyArray<string | Amenity>,
): Amenity[] {
  return amenities.map((a) => {
    if (typeof a !== "string") {
      return a.tags.length ? a : { ...a, tags: inferAmenityTags(a.label) };
    }
    return { label: a, category: "other", tags: inferAmenityTags(a) };
  });
}

const hasTags = (a: Amenity, ...want: string[]): boolean =>
  want.every((t) => a.tags.includes(t));

/**
 * Rewrite recommendations for weather-hit blocks using what the user owns.
 * Movement blocks get an indoor-cardio route; leisure blocks that lean outdoor
 * get a gentle indoor nudge. Structure (times/energy) is never changed here.
 */
export function applyAmenitySubstitutions(
  blocks: PlanBlock[],
  weather: WeatherSummary | undefined,
  amenities: ReadonlyArray<string | Amenity>,
): PlanBlock[] {
  if (!isOutdoorUnfriendly(weather)) return blocks;
  const norm = normalizeAmenities(amenities);
  const indoorCardio =
    norm.find((a) => hasTags(a, "vr", "cardio")) ??
    norm.find((a) => hasTags(a, "indoor", "cardio")) ??
    norm.find((a) => hasTags(a, "cardio") && !a.tags.includes("outdoor"));
  const label = weather?.label?.toLowerCase() ?? "rough weather";

  return blocks.map((b) => {
    if (b.activityType !== "movement") return b;
    if (!indoorCardio) {
      return {
        ...b,
        recommendation: `${cap(label)} out there — keep it indoors today: stairs, a mobility flow, anything that raises the pulse.`,
      };
    }
    const via = indoorCardio.tags.includes("vr")
      ? `${indoorCardio.label} covers your cardio without leaving home — and it's genuinely fun`
      : `${indoorCardio.label} keeps the session indoors without losing the effect`;
    return { ...b, recommendation: `${cap(label)} out there — ${via}.` };
  });
}

const cap = (s: string): string =>
  s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
