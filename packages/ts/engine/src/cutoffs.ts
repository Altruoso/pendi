/**
 * Soft cutoffs: the hour after which something is worth avoiding, derived from
 * when this person actually goes to bed (docs/ENERGY_MODEL.md §3b, §6.1b).
 *
 * These are MARKERS, not rules. Nothing is blocked, moved or scored down for
 * crossing one, and no day is ever "failed" by it — the whole value is that a
 * line drawn from the user's own bedtime is arguable, where generic advice
 * ("no coffee after 2pm") is just wrong for a night-shift nurse. The reason
 * travels with the marker so it can be disagreed with on the merits.
 *
 * Both are anchored to the day's EFFECTIVE sleep — the same figure the
 * caffeine note uses — so the marker and the note can never contradict each
 * other, and a genuinely late night moves the line rather than pretending.
 */
import type { DayCutoff, OnboardingProfile, PlanBlock } from "@pendi/types";
import { essentialsToBreaks } from "@pendi/types";
import { CAFFEINE_TUNING, HEAVY_MEAL_GUARD_MIN } from "./catalog.js";
import { awakeWindow } from "./energy-model.js";

const clock = (min: number): string => {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

const hoursBefore = (cutoff: number, sleep: number): number =>
  Math.max(1, Math.round((sleep - cutoff) / 60));

/**
 * Tonight's cutoffs. Each one appears only when it is ABOUT something this
 * person does: a caffeine line for someone who drinks none is noise, and noise
 * is how a marker stops being read. Returns them in day order.
 */
export function dayCutoffs(
  profile: OnboardingProfile,
  effectiveSleepMin: number,
  blocks: PlanBlock[],
): DayCutoff[] {
  const { wake } = awakeWindow(profile);
  const breaks = essentialsToBreaks(profile.essentials).filter(
    (b) => b.skip !== true,
  );
  const out: DayCutoff[] = [];

  // The asymmetry here is deliberate, and it reads like a bug until you say it
  // out loud: NOT EVERYONE DRINKS COFFEE, BUT EVERYONE EATS. Meals are seeded
  // for every account, so the meal line is there from day one; caffeine is
  // never assumed, so its line waits until the user has actually told us they
  // drink some. Don't "fix" this by showing the caffeine line to everyone —
  // that hands a permanent coffee warning to people who don't drink it.
  const drinksCaffeine =
    breaks.some((b) => b.kind === "drink" && (b.caffeineMg ?? 0) > 0) ||
    blocks.some((b) => (b.caffeineMg ?? 0) > 0);
  const eatsMeals = breaks.some((b) => b.kind === "meal");

  const add = (
    kind: DayCutoff["kind"],
    at: number,
    label: string,
    note: string,
  ) => {
    // A cutoff before the day even starts says nothing useful — that's a
    // schedule so compressed the guidance doesn't apply, not a warning.
    if (at <= wake || at >= effectiveSleepMin) return;
    out.push({ kind, at: clock(at), label, note });
  };

  if (drinksCaffeine) {
    const at = effectiveSleepMin - CAFFEINE_TUNING.sleepGuardMin;
    add(
      "caffeine",
      at,
      "Last coffee",
      `Caffeine within ${hoursBefore(at, effectiveSleepMin)} hours of bed measurably shortened sleep in trials, even for people who felt they slept fine.`,
    );
  }

  if (eatsMeals) {
    const at = effectiveSleepMin - HEAVY_MEAL_GUARD_MIN;
    add(
      "heavy-meal",
      at,
      "Last big meal",
      // Deliberately "sitting down to", not "finishing": this lands on the
      // same minute the engine anchors the evening meal to, and a marker that
      // disagreed with where Pendi itself puts dinner would be indefensible.
      `Sitting down to something heavy after this leaves under ${hoursBefore(at, effectiveSleepMin)} hours before bed, which measurably worsens overnight metabolism and sleep. A light snack is fine.`,
    );
  }

  return out.sort((a, b) => a.at.localeCompare(b.at));
}
