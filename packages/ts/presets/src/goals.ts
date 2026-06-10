import type { GoalCategory, TimeWindow } from "@pendi/types";

/** HH:MM sitting window an exam is typically administered in. */
export interface ExamSlot {
  label: string;
  start: string;
  end: string;
}

/**
 * Exam metadata behind an exam-prep goal preset. Drives the exam meta-flow:
 * practice blocks get pinned to the exam's *typical* sitting slots
 * (train-at-test-time — skill consolidation is time-of-day specific, see
 * docs/research/skill-consolidation-time-of-day-2022.pdf), and a reminder is
 * scheduled `confirmLeadWeeks` before the typical window to confirm the real
 * slot/venue once admit cards are out.
 */
export interface ExamMeta {
  /** Months (1–12) the exam is typically held; empty = offered year-round. */
  typicalMonths: number[];
  /** Typical sitting slots — practice is pinned to these times of day. */
  slots: ExamSlot[];
  /** Weeks before the typical window to remind: "confirm your slot & venue". */
  confirmLeadWeeks: number;
  officialUrl?: string;
  /** Short eligibility note shown on the suggestion card. */
  eligibility?: string;
}

/** A suggested goal the user can add with one tap (prefilled, editable). */
export interface GoalPreset {
  id: string;
  label: string;
  category: GoalCategory;
  durationMin: number;
  cadencePerWeek: number;
  preferredWindow?: TimeWindow;
  /** Warm one-liner shown under the suggestion chip. */
  blurb: string;
  /** Audience filters; omitted = universal. */
  minAge?: number;
  maxAge?: number;
  /** ISO 3166-1 alpha-2 country codes this is most relevant to. */
  regions?: string[];
  /** Interest tags for matching ("exam", "fitness", "art", …). */
  tags: string[];
  exam?: ExamMeta;
}

// ── Exams (India-first per launch audience; extensible) ──────────────────────
// Months/slots are *typical* recent patterns, not guarantees — the exam flow
// always asks the user to confirm the real slot when admit cards release.

export const EXAM_PRESETS: GoalPreset[] = [
  {
    id: "exam-upsc-cse",
    label: "UPSC CSE prep",
    category: "practice",
    durationMin: 120,
    cadencePerWeek: 6,
    blurb: "Civil Services — long game, steady daily practice wins it.",
    minAge: 20,
    maxAge: 32,
    regions: ["IN"],
    tags: ["exam", "government", "study"],
    exam: {
      typicalMonths: [5, 6],
      slots: [
        { label: "Paper I (GS)", start: "09:30", end: "11:30" },
        { label: "Paper II (CSAT)", start: "14:30", end: "16:30" },
      ],
      confirmLeadWeeks: 3,
      officialUrl: "https://upsc.gov.in",
      eligibility: "Graduate, 21–32 (general category)",
    },
  },
  {
    id: "exam-cat",
    label: "CAT prep",
    category: "practice",
    durationMin: 120,
    cadencePerWeek: 5,
    blurb: "MBA entrance — mocks in the real slot beat mocks at midnight.",
    minAge: 19,
    regions: ["IN"],
    tags: ["exam", "mba", "study"],
    exam: {
      typicalMonths: [11],
      slots: [
        { label: "Morning slot", start: "08:30", end: "10:30" },
        { label: "Afternoon slot", start: "12:30", end: "14:30" },
        { label: "Evening slot", start: "16:30", end: "18:30" },
      ],
      confirmLeadWeeks: 4,
      officialUrl: "https://iimcat.ac.in",
      eligibility: "Bachelor's degree (or final year)",
    },
  },
  {
    id: "exam-gate",
    label: "GATE prep",
    category: "practice",
    durationMin: 120,
    cadencePerWeek: 5,
    blurb: "Engineering depth, built session by session.",
    minAge: 18,
    maxAge: 35,
    regions: ["IN"],
    tags: ["exam", "engineering", "study"],
    exam: {
      typicalMonths: [2],
      slots: [
        { label: "Forenoon", start: "09:30", end: "12:30" },
        { label: "Afternoon", start: "14:30", end: "17:30" },
      ],
      confirmLeadWeeks: 3,
      officialUrl: "https://gate.iitkgp.ac.in",
      eligibility: "Engineering/Science graduate (or 3rd year+)",
    },
  },
  {
    id: "exam-ssc-cgl",
    label: "SSC CGL prep",
    category: "practice",
    durationMin: 90,
    cadencePerWeek: 6,
    blurb: "Speed and accuracy — short, sharp daily drills.",
    minAge: 18,
    maxAge: 32,
    regions: ["IN"],
    tags: ["exam", "government", "study"],
    exam: {
      typicalMonths: [8, 9],
      slots: [
        { label: "Morning shift", start: "09:00", end: "10:00" },
        { label: "Midday shift", start: "12:00", end: "13:00" },
        { label: "Afternoon shift", start: "15:00", end: "16:00" },
      ],
      confirmLeadWeeks: 2,
      officialUrl: "https://ssc.gov.in",
      eligibility: "Graduate, 18–32 (post-dependent)",
    },
  },
  {
    id: "exam-ibps-po",
    label: "Bank PO prep (IBPS)",
    category: "practice",
    durationMin: 90,
    cadencePerWeek: 5,
    blurb: "Quant + reasoning sharpen fastest with daily reps.",
    minAge: 20,
    maxAge: 30,
    regions: ["IN"],
    tags: ["exam", "banking", "study"],
    exam: {
      typicalMonths: [9, 10],
      slots: [
        { label: "Shift 1", start: "09:00", end: "10:00" },
        { label: "Shift 2", start: "11:30", end: "12:30" },
        { label: "Shift 3", start: "14:00", end: "15:00" },
        { label: "Shift 4", start: "16:30", end: "17:30" },
      ],
      confirmLeadWeeks: 2,
      officialUrl: "https://www.ibps.in",
      eligibility: "Graduate, 20–30",
    },
  },
  {
    id: "exam-jee-main",
    label: "JEE Main prep",
    category: "practice",
    durationMin: 120,
    cadencePerWeek: 6,
    blurb: "Physics, chem, maths — consistency over cramming.",
    minAge: 15,
    maxAge: 19,
    regions: ["IN"],
    tags: ["exam", "engineering", "study"],
    exam: {
      typicalMonths: [1, 4],
      slots: [
        { label: "Shift 1", start: "09:00", end: "12:00" },
        { label: "Shift 2", start: "15:00", end: "18:00" },
      ],
      confirmLeadWeeks: 2,
      officialUrl: "https://jeemain.nta.nic.in",
      eligibility: "Class 12 (or appearing)",
    },
  },
  {
    id: "exam-neet-ug",
    label: "NEET UG prep",
    category: "practice",
    durationMin: 120,
    cadencePerWeek: 6,
    blurb: "One afternoon paper — train your brain for 2pm sharpness.",
    minAge: 15,
    maxAge: 25,
    regions: ["IN"],
    tags: ["exam", "medical", "study"],
    exam: {
      typicalMonths: [5],
      slots: [{ label: "Single sitting", start: "14:00", end: "17:20" }],
      confirmLeadWeeks: 2,
      officialUrl: "https://neet.nta.nic.in",
      eligibility: "Class 12 with PCB, 17+",
    },
  },
  {
    id: "exam-clat",
    label: "CLAT prep",
    category: "practice",
    durationMin: 90,
    cadencePerWeek: 5,
    blurb: "Law entrance — reading speed compounds daily.",
    minAge: 16,
    maxAge: 22,
    regions: ["IN"],
    tags: ["exam", "law", "study"],
    exam: {
      typicalMonths: [12],
      slots: [{ label: "Single sitting", start: "14:00", end: "16:00" }],
      confirmLeadWeeks: 3,
      officialUrl: "https://consortiumofnlus.ac.in",
      eligibility: "Class 12 (UG)",
    },
  },
  {
    id: "exam-gre",
    label: "GRE prep",
    category: "practice",
    durationMin: 90,
    cadencePerWeek: 4,
    blurb: "Year-round test — pick your slot, then train for it.",
    minAge: 18,
    maxAge: 35,
    tags: ["exam", "abroad", "study"],
    exam: {
      typicalMonths: [],
      slots: [
        { label: "Morning sitting", start: "09:00", end: "11:00" },
        { label: "Afternoon sitting", start: "14:00", end: "16:00" },
      ],
      confirmLeadWeeks: 4,
      officialUrl: "https://www.ets.org/gre",
      eligibility: "Anyone applying to grad school",
    },
  },
  {
    id: "exam-ielts",
    label: "IELTS prep",
    category: "practice",
    durationMin: 60,
    cadencePerWeek: 5,
    blurb: "A little English every day beats a weekend binge.",
    minAge: 16,
    tags: ["exam", "language", "abroad", "study"],
    exam: {
      typicalMonths: [],
      slots: [
        { label: "Morning sitting", start: "09:00", end: "12:00" },
        { label: "Afternoon sitting", start: "13:00", end: "16:00" },
      ],
      confirmLeadWeeks: 3,
      officialUrl: "https://ielts.org",
    },
  },
];

// ── Workouts ─────────────────────────────────────────────────────────────────

export const WORKOUT_PRESETS: GoalPreset[] = [
  {
    id: "workout-morning-run",
    label: "Morning run",
    category: "exercise",
    durationMin: 30,
    cadencePerWeek: 3,
    preferredWindow: "morning",
    blurb: "Daylight + movement — the strongest circadian anchor there is.",
    tags: ["fitness", "cardio", "outdoor"],
  },
  {
    id: "workout-strength",
    label: "Strength training",
    category: "exercise",
    durationMin: 45,
    cadencePerWeek: 3,
    blurb: "Two-three sessions a week is plenty to keep getting stronger.",
    tags: ["fitness", "strength"],
  },
  {
    id: "workout-yoga",
    label: "Yoga / stretching",
    category: "exercise",
    durationMin: 30,
    cadencePerWeek: 4,
    preferredWindow: "morning",
    blurb: "Gentle on low-energy days, grounding on busy ones.",
    tags: ["fitness", "flexibility", "indoor"],
  },
  {
    id: "workout-evening-walk",
    label: "Evening walk",
    category: "exercise",
    durationMin: 30,
    cadencePerWeek: 7,
    preferredWindow: "evening",
    blurb: "Light movement after dinner helps both digestion and sleep.",
    tags: ["fitness", "outdoor", "relax"],
  },
  {
    id: "workout-hiit",
    label: "HIIT session",
    category: "exercise",
    durationMin: 20,
    cadencePerWeek: 3,
    blurb: "Twenty hard minutes — big return when time is short.",
    tags: ["fitness", "cardio", "indoor"],
  },
  {
    id: "workout-cycling",
    label: "Cycling",
    category: "exercise",
    durationMin: 45,
    cadencePerWeek: 2,
    blurb: "Long, steady, outside — cardio that doubles as headspace.",
    tags: ["fitness", "cardio", "outdoor"],
  },
  {
    id: "workout-vr-fitness",
    label: "VR fitness",
    category: "exercise",
    durationMin: 30,
    cadencePerWeek: 3,
    preferredWindow: "evening",
    blurb: "Beat Saber counts as cardio. Genuinely.",
    tags: ["fitness", "cardio", "vr", "indoor", "gaming"],
  },
];

// ── Hobbies & life ───────────────────────────────────────────────────────────

export const HOBBY_PRESETS: GoalPreset[] = [
  {
    id: "hobby-digital-art",
    label: "Digital art",
    category: "create",
    durationMin: 60,
    cadencePerWeek: 3,
    preferredWindow: "evening",
    blurb: "Loose evening sessions — ideas arrive when the pressure's off.",
    tags: ["art", "create"],
  },
  {
    id: "hobby-journaling",
    label: "Journaling",
    category: "create",
    durationMin: 15,
    cadencePerWeek: 7,
    preferredWindow: "evening",
    blurb: "Five honest minutes before wind-down clears the head.",
    tags: ["writing", "reflection"],
  },
  {
    id: "hobby-reading",
    label: "Reading",
    category: "read",
    durationMin: 30,
    cadencePerWeek: 7,
    preferredWindow: "evening",
    blurb: "A chapter before bed lands better than a feed scroll.",
    tags: ["reading", "relax"],
  },
  {
    id: "hobby-instrument",
    label: "Practice an instrument",
    category: "practice",
    durationMin: 30,
    cadencePerWeek: 5,
    blurb: "Short and often — your hands learn while you sleep.",
    tags: ["music", "skill"],
  },
  {
    id: "hobby-language",
    label: "Language learning",
    category: "practice",
    durationMin: 25,
    cadencePerWeek: 6,
    blurb: "Daily exposure is the whole trick.",
    tags: ["language", "skill"],
  },
  {
    id: "hobby-cooking",
    label: "Cook something new",
    category: "create",
    durationMin: 60,
    cadencePerWeek: 2,
    preferredWindow: "evening",
    blurb: "Dinner and a hobby in one block.",
    tags: ["cooking", "home"],
  },
  {
    id: "hobby-photo-walk",
    label: "Photography walk",
    category: "create",
    durationMin: 60,
    cadencePerWeek: 1,
    blurb: "An hour outside with intent — restoration plus a creative rep.",
    tags: ["art", "outdoor"],
  },
  {
    id: "hobby-meditation",
    label: "Meditation",
    category: "relax",
    durationMin: 15,
    cadencePerWeek: 7,
    preferredWindow: "morning",
    blurb: "Ten quiet minutes pays out all day.",
    tags: ["mindfulness", "relax"],
  },
  {
    id: "hobby-gaming",
    label: "Gaming session",
    category: "play",
    durationMin: 60,
    cadencePerWeek: 3,
    preferredWindow: "evening",
    blurb: "Play that actually restores you — guilt-free, time-boxed.",
    tags: ["gaming", "play"],
  },
  {
    id: "hobby-call-family",
    label: "Call family / a friend",
    category: "social",
    durationMin: 30,
    cadencePerWeek: 2,
    preferredWindow: "evening",
    blurb: "Connection is the point, not an extra.",
    tags: ["social", "connection"],
  },
  {
    id: "hobby-tidy-reset",
    label: "Room reset",
    category: "chores",
    durationMin: 20,
    cadencePerWeek: 3,
    blurb: "Twenty minutes of order — a clear deck clears the mind.",
    tags: ["home", "chores"],
  },
];

export const GOAL_PRESETS: GoalPreset[] = [
  ...EXAM_PRESETS,
  ...WORKOUT_PRESETS,
  ...HOBBY_PRESETS,
];

// ── Audience filtering ───────────────────────────────────────────────────────

/** Best-effort country inference from the profile's location (timezone first). */
export function inferRegion(location?: {
  label?: string;
  timezone?: string;
}): string | undefined {
  const tz = location?.timezone ?? "";
  const TZ_MAP: Record<string, string> = {
    "Asia/Kolkata": "IN",
    "Asia/Calcutta": "IN",
    "Europe/London": "GB",
    "America/New_York": "US",
    "America/Chicago": "US",
    "America/Denver": "US",
    "America/Los_Angeles": "US",
    "Australia/Sydney": "AU",
    "Asia/Tokyo": "JP",
    "Asia/Singapore": "SG",
    "Asia/Dubai": "AE",
    "Europe/Berlin": "DE",
    "Europe/Paris": "FR",
  };
  if (TZ_MAP[tz]) return TZ_MAP[tz];
  const label = (location?.label ?? "").toLowerCase();
  const LABEL_MAP: [string, string][] = [
    ["india", "IN"],
    ["united states", "US"],
    ["usa", "US"],
    ["united kingdom", "GB"],
    ["australia", "AU"],
    ["japan", "JP"],
    ["singapore", "SG"],
    ["germany", "DE"],
    ["france", "FR"],
  ];
  for (const [needle, code] of LABEL_MAP) {
    if (label.includes(needle)) return code;
  }
  return undefined;
}

export interface PresetFilter {
  age?: number;
  /** ISO country code (see `inferRegion`). */
  region?: string;
  /** Labels the user already has — matching presets are hidden. */
  exclude?: string[];
}

/** Goal presets relevant to this user: age-fit, region-fit, not already added. */
export function filterGoalPresets(
  filter: PresetFilter,
  presets: GoalPreset[] = GOAL_PRESETS,
): GoalPreset[] {
  const excluded = new Set(
    (filter.exclude ?? []).map((l) => l.trim().toLowerCase()),
  );
  return presets.filter((p) => {
    if (p.minAge != null && filter.age != null && filter.age < p.minAge)
      return false;
    if (p.maxAge != null && filter.age != null && filter.age > p.maxAge)
      return false;
    // Region-specific presets only show for a matching (known) region.
    if (p.regions && (!filter.region || !p.regions.includes(filter.region)))
      return false;
    if (excluded.has(p.label.toLowerCase())) return false;
    return true;
  });
}
