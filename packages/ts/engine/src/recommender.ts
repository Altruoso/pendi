/**
 * Rule-based day builder — turns the energy curve + conditions into warm,
 * holistic recommendation blocks. docs/ENERGY_MODEL.md §4. Pure; no I/O.
 */
import type {
  OnboardingProfile,
  PlanBlock,
  WeatherSummary,
  Interest,
  EnergyLevel,
  TimeKind,
  ActivityType,
} from "@pendi/types";
import { parseClock, energyAt } from "./energy-model.js";
import { requirementFor, defaultDelta } from "./activities.js";

function hasAmenity(profile: OnboardingProfile, ...names: string[]): boolean {
  const lower = profile.amenities.map((a) => a.toLowerCase());
  return names.some((n) => lower.some((a) => a.includes(n)));
}

function bandFor(value: number): EnergyLevel {
  return value >= 0.66 ? "high" : value >= 0.4 ? "medium" : "low";
}

/** Fair weather = clear/cloudy (WMO < 50) and comfortable temperature. */
function isFair(weather?: WeatherSummary): boolean {
  if (!weather) return true;
  return weather.code < 50 && weather.tempC >= 8 && weather.tempC <= 27;
}

function clock(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  return `${String(h).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function iso(date: string, min: number): string {
  return `${date}T${clock(min)}:00Z`;
}

interface BlockSpec {
  offset: number; // minutes from wake (or negative from sleep if fromSleep)
  fromSleep?: boolean;
  duration: number;
  title: string;
  kind: TimeKind;
  activityType: ActivityType;
  recommendation: string;
  value: number;
  interest?: string;
}

/** Build the day's blocks. `curve` is the 48-sample baseline energy array. */
export function buildBlocks(
  profile: OnboardingProfile,
  date: string,
  curve: number[],
  weather: WeatherSummary | undefined,
  interests: Interest[],
): PlanBlock[] {
  const wake = parseClock(profile.wake);
  let sleep = parseClock(profile.sleep);
  if (sleep <= wake) sleep += 1440;
  const fair = isFair(weather);
  const evening = interests[0]?.label;
  const windDown = interests[1]?.label ?? interests[0]?.label;

  const outdoor =
    fair && hasAmenity(profile, "park", "bike", "trail", "garden");
  const moveWhere = outdoor
    ? `a walk or jog outside`
    : hasAmenity(profile, "gym")
      ? `a session at the gym`
      : `some light movement at home`;
  const focusWhere = hasAmenity(profile, "home office", "desk", "office")
    ? `at your desk`
    : `somewhere quiet`;
  const cook = hasAmenity(profile, "kitchen") ? ", cooked if you can" : "";

  const specs: BlockSpec[] = [
    {
      offset: 30,
      duration: 30,
      title: "Gentle start",
      kind: "movement",
      activityType: "movement",
      value: 0.5,
      recommendation: `Ease in with ${moveWhere}. A little movement now wakes the brain and lifts your whole morning.`,
    },
    {
      offset: 150,
      duration: 90,
      title: "Deep focus",
      kind: "work",
      activityType: "focus",
      value: 0.75,
      recommendation: `Your energy climbs toward late morning — give your most demanding work a clear block ${focusWhere} while it's high.`,
    },
    {
      offset: 300,
      duration: 45,
      title: "Lunch",
      kind: "meal",
      activityType: "meal",
      value: 0.4,
      recommendation: `A proper lunch${cook}. Step away from screens — it pays off this afternoon.`,
    },
    {
      offset: 420,
      duration: 45,
      title: "Easy reset",
      kind: "rest",
      activityType: "rest",
      value: 0.4,
      recommendation: `Energy naturally dips after lunch. Keep it light — a short rest, a stretch, or a slow walk. This is a normal part of the day, not lost time.`,
    },
    {
      offset: 540,
      duration: 75,
      title: "Second wind",
      kind: hasAmenity(profile, "gym", "park", "bike") ? "movement" : "work",
      activityType: hasAmenity(profile, "gym", "park", "bike")
        ? "movement"
        : "focus",
      value: 0.6,
      recommendation: `A second wind arrives in the late afternoon — a good window for ${moveWhere}, or to finish something that matters.`,
    },
    {
      offset: 720,
      duration: 90,
      title: evening ? `Time for ${evening}` : "Yours",
      kind: evening ? "personal" : "connection",
      activityType: "leisure",
      value: 0.55,
      interest: evening,
      recommendation: evening
        ? `Make real space for ${evening} this evening — the things you love aren't extras, they're the point.`
        : `Make space for someone or something you enjoy this evening.`,
    },
    {
      offset: -60,
      fromSleep: true,
      duration: 45,
      title: "Wind down",
      kind: "personal",
      activityType: "rest",
      value: 0.4,
      interest: windDown && windDown !== evening ? windDown : undefined,
      recommendation:
        windDown && windDown !== evening
          ? `Wind down with a little ${windDown}, then let the day go. Protecting your sleep protects tomorrow's energy.`
          : `Wind down gently — dim the lights, ease off screens. Protecting your sleep protects tomorrow's energy.`,
    },
  ];

  return specs.map((s, i) => {
    const startMin = s.fromSleep ? sleep + s.offset : wake + s.offset;
    const clampedStart = Math.min(startMin, sleep - 15);
    const energy = bandFor(energyAt(curve, clampedStart % 1440));
    const block: PlanBlock = {
      id: `${date}-${i}`,
      title: s.title,
      start: iso(date, clampedStart),
      end: iso(date, clampedStart + s.duration),
      kind: s.kind,
      energy,
      recommendation: s.recommendation,
      activityType: s.activityType,
      interest: s.interest,
      energyRequirement: requirementFor(s.activityType),
      expectedEnergyDelta: defaultDelta(s.activityType),
      value: s.value,
    };
    return block;
  });
}

/** A warm one-line greeting referencing time, name, and weather. */
export function buildIntro(
  profile: OnboardingProfile,
  weather: WeatherSummary | undefined,
): string {
  const first = profile.name.split(/\s+/)[0] || profile.name;
  const w = weather
    ? ` It's ${Math.round(weather.tempC)}°C and ${weather.label.toLowerCase()} where you are.`
    : "";
  return `Here's a day shaped around your energy, ${first}.${w} Take what helps and leave the rest.`;
}
