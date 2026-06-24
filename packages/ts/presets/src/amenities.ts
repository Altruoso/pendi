import type { Amenity, AmenityCategory } from "@pendi/types";

/**
 * A suggested amenity (space, gear, or game) with capability tags. Tags are the
 * vocabulary the engine + AI reason with — `indoor` + `cardio` is what lets a
 * rainy day swap an outdoor run for Beat Saber on a Quest 3.
 *
 * Common tags: indoor, outdoor, cardio, strength, flexibility, vr, console,
 * pc, art, music, reading, social, relax, focus, cozy, rhythm, dance.
 */
export interface AmenityPreset extends Amenity {
  id: string;
  category: AmenityCategory;
  blurb?: string;
}

export const AMENITY_PRESETS: AmenityPreset[] = [
  // ── Home spaces ────────────────────────────────────────────────────────────
  {
    id: "home-kitchen",
    label: "Kitchen",
    category: "home",
    tags: ["indoor", "cooking"],
    blurb: "Cooking blocks become real meals, not theory.",
  },
  {
    id: "home-balcony",
    label: "Balcony / terrace",
    category: "home",
    tags: ["outdoor", "relax", "daylight"],
    blurb: "Morning light without leaving home.",
  },
  {
    id: "home-desk",
    label: "Dedicated desk",
    category: "home",
    tags: ["indoor", "focus"],
    blurb: "A consistent focus spot trains your brain to drop in faster.",
  },
  {
    id: "home-reading-nook",
    label: "Reading corner",
    category: "home",
    tags: ["indoor", "reading", "cozy", "relax"],
  },
  // ── Fitness gear & access ──────────────────────────────────────────────────
  {
    id: "fit-gym",
    label: "Gym membership",
    category: "fitness",
    tags: ["indoor", "strength", "cardio"],
    blurb: "Strength and cardio, weather-proof.",
  },
  {
    id: "fit-yoga-mat",
    label: "Yoga mat",
    category: "fitness",
    tags: ["indoor", "flexibility", "relax"],
  },
  {
    id: "fit-dumbbells",
    label: "Dumbbells / kettlebell",
    category: "fitness",
    tags: ["indoor", "strength"],
  },
  {
    id: "fit-treadmill",
    label: "Treadmill",
    category: "fitness",
    tags: ["indoor", "cardio"],
    blurb: "Rainy-day runs, solved.",
  },
  {
    id: "fit-skipping-rope",
    label: "Skipping rope",
    category: "fitness",
    tags: ["indoor", "cardio"],
    blurb: "The cheapest cardio machine ever made.",
  },
  {
    id: "fit-bicycle",
    label: "Bicycle",
    category: "fitness",
    tags: ["outdoor", "cardio"],
  },
  {
    id: "fit-running-shoes",
    label: "Running shoes",
    category: "fitness",
    tags: ["outdoor", "cardio"],
  },
  {
    id: "sport-racket",
    label: "Racket + balls",
    category: "fitness",
    tags: ["cardio"],
    blurb: "Tennis, badminton, squash — a session whenever a court's free.",
  },
  // ── Outdoor access ─────────────────────────────────────────────────────────
  {
    id: "out-park",
    label: "Park nearby",
    category: "outdoor",
    tags: ["outdoor", "cardio", "relax", "daylight"],
    blurb: "Green time restores attention — science says so.",
  },
  {
    id: "out-pool",
    label: "Pool access",
    category: "outdoor",
    tags: ["cardio", "outdoor"],
  },
  {
    id: "out-court",
    label: "Sports court access",
    category: "outdoor",
    tags: ["outdoor", "cardio", "social"],
  },
  // ── Tech ───────────────────────────────────────────────────────────────────
  {
    id: "tech-quest-3",
    label: "Meta Quest 3",
    category: "tech",
    tags: ["vr", "indoor"],
    blurb: "VR unlocks indoor cardio, rhythm games, and play that moves you.",
  },
  {
    id: "tech-quest-2",
    label: "Meta Quest 2",
    category: "tech",
    tags: ["vr", "indoor"],
  },
  {
    id: "tech-psvr2",
    label: "PlayStation VR2",
    category: "tech",
    tags: ["vr", "indoor", "console"],
  },
  {
    id: "tech-switch",
    label: "Nintendo Switch",
    category: "tech",
    tags: ["console", "indoor"],
  },
  {
    id: "tech-ps5",
    label: "PlayStation 5",
    category: "tech",
    tags: ["console", "indoor"],
  },
  {
    id: "tech-xbox",
    label: "Xbox Series X|S",
    category: "tech",
    tags: ["console", "indoor"],
  },
  {
    id: "tech-gaming-pc",
    label: "Gaming PC",
    category: "tech",
    tags: ["pc", "indoor"],
  },
  {
    id: "tech-ereader",
    label: "E-reader",
    category: "tech",
    tags: ["reading", "indoor", "relax"],
    blurb: "Friction-free reading, no notifications.",
  },
  {
    id: "tech-tablet-stylus",
    label: "Tablet + stylus",
    category: "tech",
    tags: ["art", "indoor", "create"],
    blurb: "Digital art anywhere — sofa studio.",
  },
  {
    id: "tech-headphones",
    label: "Good headphones",
    category: "tech",
    tags: ["focus", "music", "indoor"],
  },
  // ── Instruments & making (capability-tagged; "tech" keeps them SEEDABLE so
  //    they surface as rhythms the same way gear does) ────────────────────────
  {
    id: "music-guitar",
    label: "Guitar",
    category: "tech",
    tags: ["music", "indoor"],
    blurb: "Ten minutes of practice still counts as showing up.",
  },
  {
    id: "music-keyboard",
    label: "Piano / keyboard",
    category: "tech",
    tags: ["music", "indoor"],
  },
  {
    id: "art-easel",
    label: "Easel + canvas",
    category: "tech",
    tags: ["art", "indoor"],
    blurb: "A set-up easel is half the battle to actually painting.",
  },
  // ── Games (capability-tagged; add any game via search for cover art) ──────
  {
    id: "game-beat-saber",
    label: "Beat Saber",
    category: "game",
    tags: ["vr", "cardio", "rhythm", "indoor"],
    blurb: "A genuine cardio session disguised as a rhythm game.",
  },
  {
    id: "game-supernatural",
    label: "Supernatural",
    category: "game",
    tags: ["vr", "cardio", "indoor"],
    blurb: "Coached VR workouts in absurdly pretty places.",
  },
  {
    id: "game-fitxr",
    label: "FitXR",
    category: "game",
    tags: ["vr", "cardio", "strength", "indoor"],
  },
  {
    id: "game-ring-fit",
    label: "Ring Fit Adventure",
    category: "game",
    tags: ["console", "cardio", "strength", "indoor"],
    blurb: "An RPG you grind with your actual legs.",
  },
  {
    id: "game-just-dance",
    label: "Just Dance",
    category: "game",
    tags: ["console", "cardio", "dance", "indoor"],
  },
  {
    id: "game-zwift",
    label: "Zwift",
    category: "game",
    tags: ["pc", "cardio", "cycling", "indoor"],
    blurb: "Turns an indoor trainer into a group ride.",
  },
  {
    id: "game-walkabout-golf",
    label: "Walkabout Mini Golf",
    category: "game",
    tags: ["vr", "relax", "social", "indoor"],
  },
  {
    id: "game-stardew",
    label: "Stardew Valley",
    category: "game",
    tags: ["pc", "console", "cozy", "relax", "indoor"],
    blurb: "The canonical wind-down game.",
  },
  {
    id: "game-chess",
    label: "Online chess",
    category: "game",
    tags: ["pc", "focus", "indoor"],
  },
];

/** Amenity presets not already in the user's list (by label, case-insensitive). */
export function filterAmenityPresets(
  exclude: { label: string }[] | string[] = [],
  presets: AmenityPreset[] = AMENITY_PRESETS,
): AmenityPreset[] {
  const have = new Set(
    exclude.map((a) =>
      (typeof a === "string" ? a : a.label).trim().toLowerCase(),
    ),
  );
  return presets.filter((p) => !have.has(p.label.toLowerCase()));
}
