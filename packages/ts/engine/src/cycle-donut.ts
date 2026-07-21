import type {
  CycleNeedRow,
  DayBalance,
  OnboardingProfile,
  QuotaReport,
} from "@pendi/types";
import { QUOTA_TUNING } from "./catalog.js";
import { sleepNeedMin } from "./health.js";
import { obligatedCeilingFor, socialTargetFor } from "./pursuits.js";

/** One donut slice / ideal-ring arc / lens sweep — minutes + a --kind color.
 *  `label` is the rich, hover-ready description; lenses also carry a short
 *  `name` so a visible legend can name the arc without a tooltip (touch has
 *  no hover). */
export type CycleDonutSlice = {
  label: string;
  minutes: number;
  color: string;
  name?: string;
};

export interface CycleDonutInput {
  /** The cycle's planned 24h split. */
  balance: DayBalance;
  /** How the plan sits against quotas; falls back to balance figures when absent. */
  quota?: QuotaReport | null;
  /** Targets/bands + age/personality come from here. */
  profile: OnboardingProfile;
  /** User-logged reality for the cycle (reality over allotment). */
  actuals?: { socialMin?: number; youTimeMin?: number } | null;
  /** Device-measured sleep minutes, when synced — overrides the planned figure. */
  measuredSleepMin?: number | null;
  /** Device-measured movement minutes, when synced — for the body lens. */
  measuredMovementMin?: number | null;
}

export interface CycleDonutModel {
  /** The strict 24h split — sleep / obligations / you-time / social / upkeep. */
  segments: CycleDonutSlice[];
  /** The shape the targets describe (rendered as the dashed inner ring). */
  ideal: CycleDonutSlice[];
  /** Cross-cutting character lenses (leisure / mind / body), each a 24h share. */
  lenses: CycleDonutSlice[];
  /** One bar per core need, value vs band/ceiling — for the detail/full view. */
  needRows: CycleNeedRow[];
  /** Breaks & easing remainder, surfaced for the "Breaks & easing" line. */
  upkeepMin: number;
}

const hoursish = (min: number): string => {
  const h = Math.round(min / 30) / 2;
  return h === Math.floor(h) ? `${h}h` : `${Math.floor(h)}½h`;
};

/**
 * The single-cycle balance model — donut segments, the dashed ideal ring,
 * character lenses, and the needs bars — computed purely from one cycle's
 * balance/quota plus the profile's targets. Lifted out of the Goals ▸ Reflect
 * donut so the home daily-balance widget (and its detail view) share one source
 * of truth. Two principles, same as the original: reality over allotment
 * (measured sleep/movement and logged actuals win over the plan), and the
 * user's targets are canonical (they widen the bands; the dashed ring is what
 * they describe, wrapped around the day's REAL obligations).
 */
export function cycleDonutModel(input: CycleDonutInput): CycleDonutModel {
  const { balance, quota, profile, actuals } = input;

  const sleepTarget = profile.quotas?.sleepMin ?? sleepNeedMin(profile.age);
  const youTimeTarget =
    profile.quotas?.youTimeMin ?? QUOTA_TUNING.youTimeDefaultMin;
  const socialTarget = socialTargetFor(profile);
  const obligatedCeiling = obligatedCeilingFor(profile);

  // ── Segments (the strict 24h split) ──────────────────────────────────────
  const plannedSleep = balance.sleepMin;
  const sleep = input.measuredSleepMin ?? plannedSleep;
  const obligated = balance.obligatedMin;
  const socialPlanned = quota?.social.plannedMin ?? balance.connectionMin ?? 0;
  const social = actuals?.socialMin ?? socialPlanned;
  const youTimePlanned =
    quota?.youTime.plannedMin ??
    Math.max(0, balance.freeMin + balance.personalMin - socialPlanned);
  // Sleeping less than planned hands the difference back to the waking day as
  // unplanned time (oversleeping borrows from it); a logged social delta flows
  // the same way — unless you-time was logged outright, which pins it.
  const youTime =
    actuals?.youTimeMin ??
    Math.max(
      0,
      youTimePlanned + (plannedSleep - sleep) + (socialPlanned - social),
    );
  const upkeep = Math.max(0, 1440 - sleep - obligated - youTime - social);
  // Project sessions are obligated time with their own face: the slice is
  // carved OUT of Obligations (same ceiling, separate block on the ring),
  // so a day without project time renders exactly as before.
  const projects = Math.min(balance.projectMin ?? 0, obligated);
  const PROJECT_COLOR =
    "color-mix(in oklch, var(--kind-work) 45%, var(--color-primary))";
  const segments: CycleDonutSlice[] = [
    { label: "Sleep", minutes: sleep, color: "var(--kind-rest)" },
    {
      label: "Obligations",
      minutes: obligated - projects,
      color: "var(--kind-work)",
    },
    { label: "Projects", minutes: projects, color: PROJECT_COLOR },
    { label: "You time", minutes: youTime, color: "var(--kind-personal)" },
    { label: "Social", minutes: social, color: "var(--kind-connection)" },
    { label: "Breaks & easing", minutes: upkeep, color: "var(--kind-break)" },
  ];

  // ── Ideal (the dashed ring) — targets wrapped around real obligations ─────
  const idealObligated = Math.min(balance.obligatedMin, obligatedCeiling);
  const idealUpkeep = QUOTA_TUNING.maintenanceMin;
  const idealYouTime = Math.max(
    0,
    Math.max(
      youTimeTarget,
      1440 - sleepTarget - idealObligated - socialTarget - idealUpkeep,
    ),
  );
  const idealProjects = Math.min(projects, idealObligated);
  const ideal: CycleDonutSlice[] = [
    { label: "Sleep", minutes: sleepTarget, color: "var(--kind-rest)" },
    {
      label: "Obligations",
      minutes: idealObligated - idealProjects,
      color: "var(--kind-work)",
    },
    { label: "Projects", minutes: idealProjects, color: PROJECT_COLOR },
    { label: "You time", minutes: idealYouTime, color: "var(--kind-personal)" },
    { label: "Social", minutes: socialTarget, color: "var(--kind-connection)" },
    {
      label: "Breaks & easing",
      minutes: idealUpkeep,
      color: "var(--kind-break)",
    },
  ];

  // ── Lenses (character shares of the same 24h) ─────────────────────────────
  const leis = quota?.leisure?.plannedMin ?? balance.leisureMin ?? 0;
  const mind = balance.focusMin ?? 0;
  const move = input.measuredMovementMin ?? balance.movementMin ?? 0;
  const lenses: CycleDonutSlice[] = [
    {
      name: "Leisure",
      label: `Leisure — ${hoursish(leis)} across all budgets`,
      minutes: leis,
      color: "var(--leisure)",
    },
    {
      name: "Mind engaged",
      label: `Mind engaged — ${hoursish(mind)}, the workday included`,
      minutes: mind,
      color: "var(--mind)",
    },
    {
      name: "Body moved",
      label: `Body moved — ${hoursish(move)}`,
      minutes: move,
      color: "var(--kind-movement)",
    },
  ];

  // ── Needs bars (value vs a user-widened band, or a ceiling) ───────────────
  const youBand = {
    min: Math.min(QUOTA_TUNING.youTimeFloorMin, youTimeTarget),
    max: Math.max(QUOTA_TUNING.youTimeCeilMin, youTimeTarget),
    target: youTimeTarget,
  };
  const socialBand = {
    min: Math.min(QUOTA_TUNING.socialFloorMin, socialTarget),
    max: Math.max(QUOTA_TUNING.socialCeilMin, socialTarget),
    target: socialTarget,
  };
  const needRows: CycleNeedRow[] = [];
  needRows.push({
    label: "Sleep",
    color: "var(--kind-rest)",
    value: sleep,
    floor: sleepTarget - 60,
    ceil: sleepTarget + 60,
    target: sleepTarget,
    amount:
      input.measuredSleepMin != null
        ? `slept ${hoursish(sleep)} of ${hoursish(sleepTarget)}`
        : `${hoursish(plannedSleep)} planned of ${hoursish(sleepTarget)}`,
    note: quota?.sleep.state === "under" ? "runs short of the target" : null,
    src: input.measuredSleepMin != null ? "measured" : null,
  });
  needRows.push({
    label: "You time",
    color: "var(--kind-personal)",
    value: actuals?.youTimeMin ?? youTimePlanned,
    floor: youBand.min,
    ceil: youBand.max,
    target: youBand.target,
    amount:
      actuals?.youTimeMin != null
        ? `${hoursish(actuals.youTimeMin)} actually · target ${hoursish(youTimeTarget)}`
        : `${hoursish(youTimePlanned)} · target ${hoursish(youTimeTarget)}`,
    note:
      quota?.youTime.state === "under"
        ? "squeezed — guard a gap if you can"
        : quota?.youTime.state === "high"
          ? "plenty — spend some on something alive"
          : null,
    src: actuals?.youTimeMin != null ? "logged" : null,
  });
  if (profile.quotas?.socialMin !== 0) {
    needRows.push({
      label: "Social",
      color: "var(--kind-connection)",
      value: actuals?.socialMin ?? socialPlanned,
      floor: socialBand.min,
      ceil: socialBand.max,
      target: socialBand.target,
      amount:
        actuals?.socialMin != null
          ? `${hoursish(actuals.socialMin)} actually · target ${hoursish(socialTarget)}`
          : `${hoursish(socialPlanned)} · target ${hoursish(socialTarget)}`,
      note:
        quota?.social.state === "under"
          ? "connection runs thin — even a short call counts"
          : quota?.social.state === "high"
            ? "a full social day — keep a little quiet for yourself"
            : null,
      src: actuals?.socialMin != null ? "logged" : null,
    });
  }
  if (quota?.obligated?.loaded) {
    needRows.push({
      label: "Obligations",
      color: "var(--kind-work)",
      value: quota.obligated.plannedMin,
      ceil: quota.obligated.maxMin,
      ceilingMode: true,
      amount: `${hoursish(quota.obligated.plannedMin)} · ceiling ${hoursish(quota.obligated.maxMin)}`,
      note:
        quota.obligated.state === "over"
          ? "past the ceiling — an honest day, not a failing one"
          : null,
    });
  }

  return { segments, ideal, lenses, needRows, upkeepMin: upkeep };
}
