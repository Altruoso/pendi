/**
 * "Round out your day" — the keyless fulfillment recommender (docs/GOALS.md).
 *
 * A day is not only what you planned. This fuses the signals the engine already
 * has into a short, ranked list of ways to make TODAY fuller — with NO AI key.
 * Two row kinds:
 *   • keep  — sessions the scheduler ALREADY placed (a pursuit push, a fresh
 *             release, a recovery nap). We surface them in fulfillment language;
 *             we never re-place them (the engine already did).
 *   • reach — the NEXT unmet needs the single-slot placers structurally couldn't
 *             fit: thin you-time / connection (actionable quota deficits) and the
 *             rhythms that have gone quiet. Tapping one lands an editable,
 *             reversible block — Pendi proposes, the person disposes.
 *
 * Asymmetry is load-bearing (QuotaReport, docs/GOALS.md): only `under` you-time
 * and social are deficits to relieve; leisure / movement are a LENS, never an
 * alarm, so they are never surfaced here as something you're failing to do.
 * Restraint over nagging: keep it short, let the UI snooze with a decaying
 * cooldown (passed back as `suppressed`), and go quiet on a full, rounded day.
 *
 * Pure + deterministic + keyless. The API's AI layer may re-order or warm the
 * copy on top — it is never the only door.
 */
import type {
  ActivityType,
  GeneratedDayPlan,
  OnboardingProfile,
  QuotaReport,
  Rhythm,
  RhythmCategory,
  TimeKind,
  WeatherSummary,
} from "@pendi/types";
import { FULFILLMENT_TUNING } from "./catalog.js";
import { quotaReportFor } from "./pursuits.js";
import { rankRhythms } from "./rhythms.js";

/** Priority of an unmet quota: a base for the signal plus the size of the
 *  shortfall, so the budget furthest under its target leads (value-per-need). */
const deficitValue = (base: number, targetMin: number, plannedMin: number) =>
  base + FULFILLMENT_TUNING.reachDeficitWeight * (targetMin - plannedMin);

export type FulfillmentSignal =
  | "pursuit"
  | "release"
  | "nap"
  | "youTime"
  | "social"
  | "rhythm";

export interface FulfillmentRow {
  /** Stable key for per-row snooze / decaying cooldown (UI-owned state). */
  id: string;
  /** `keep` surfaces an already-placed block; `reach` proposes a new one. */
  kind: "keep" | "reach";
  signal: FulfillmentSignal;
  /** Warm, concrete one-liner — an observation/invitation, never a verdict. */
  reason: string;
  /** keep rows: the already-placed block to keep or dismiss. */
  blockUid?: string;
  /** reach rhythm rows: the rhythm this came from (for logging/dedup). */
  rhythmLabel?: string;
  /** reach rows: seeds the manual event editor with a real when/where. */
  prefill?: { title: string; kind: TimeKind; activityType: ActivityType };
  /** Higher = surfaced first; keep rows outrank reach rows. */
  score: number;
}

export interface FulfillmentInput {
  plan: GeneratedDayPlan;
  profile: OnboardingProfile;
  /** ISO date of the viewed day (YYYY-MM-DD). */
  date: string;
  /** Optional — when the UI has loaded them, adds "rhythm" reach rows. */
  rhythms?: Rhythm[];
  /** Row ids the user dismissed/snoozed this cycle (cooldown lives in the UI). */
  suppressed?: ReadonlyArray<string>;
  weather?: WeatherSummary;
  /** Max REACH rows (keep rows are always surfaced). Default 3. */
  maxReach?: number;
}

/** RhythmCategory → a sensible event prefill (mirrors rhythm-nudge.svelte). */
const PREFILL: Record<
  RhythmCategory,
  { kind: TimeKind; activityType: ActivityType }
> = {
  chore: { kind: "personal", activityType: "other" },
  hobby: { kind: "personal", activityType: "leisure" },
  play: { kind: "personal", activityType: "leisure" },
  movement: { kind: "movement", activityType: "movement" },
  outdoor: { kind: "movement", activityType: "movement" },
  social: { kind: "connection", activityType: "leisure" },
  selfcare: { kind: "rest", activityType: "rest" },
  other: { kind: "personal", activityType: "leisure" },
};

/** A scheduler-placed suggestion block → a "keep" row, else null. */
function keepRow(uid: string, title: string): FulfillmentRow | null {
  if (uid.startsWith("pursuit-push-")) {
    return {
      id: uid,
      kind: "keep",
      signal: "pursuit",
      reason: `Pendi found a slot for ${title} — keep it on today?`,
      blockUid: uid,
      score: FULFILLMENT_TUNING.keepPursuitPush,
    };
  }
  if (uid.startsWith("release-")) {
    return {
      id: uid,
      kind: "keep",
      signal: "release",
      reason: `${title} just dropped — there's a slot for it today.`,
      blockUid: uid,
      score: FULFILLMENT_TUNING.keepRelease,
    };
  }
  if (uid === "nap") {
    return {
      id: uid,
      kind: "keep",
      signal: "nap",
      reason: "A short recovery nap fits your dip today.",
      blockUid: uid,
      score: FULFILLMENT_TUNING.keepNap,
    };
  }
  return null;
}

/**
 * Compose the day's "round it out" rows. Keyless and deterministic: with no
 * rhythms and no quotas set it still surfaces what the scheduler placed and any
 * default you-time/social deficit. Returns keep rows first, then the top reach
 * rows by largest actionable need.
 */
export function composeFulfillment(input: FulfillmentInput): FulfillmentRow[] {
  const { plan, profile, date, rhythms, weather } = input;
  const maxReach = input.maxReach ?? 3;
  const suppressed = new Set(input.suppressed ?? []);
  const blocks = plan.blocks ?? [];

  // ── keep: surface what the scheduler already placed (never re-place) ───────
  const keep: FulfillmentRow[] = [];
  for (const b of blocks) {
    const row = keepRow(b.uid, b.title);
    if (row && !suppressed.has(row.id)) keep.push(row);
  }

  // ── reach: the next unmet needs the single-slot placers couldn't fit ───────
  const reach: FulfillmentRow[] = [];

  // Quota deficits — ONLY `under` you-time / social are actionable. Leisure and
  // movement are a lens (none|thin|ok|high), never surfaced here as a deficit.
  const quota: QuotaReport | undefined =
    plan.quota ??
    (plan.balance ? quotaReportFor(profile, plan.balance, blocks) : undefined);
  if (quota) {
    if (quota.youTime.state === "under") {
      reach.push({
        id: "reach-youtime",
        kind: "reach",
        signal: "youTime",
        reason: "Your own time is thin today — carve a little back?",
        prefill: {
          title: "Time for yourself",
          kind: "personal",
          activityType: "leisure",
        },
        score: deficitValue(
          FULFILLMENT_TUNING.reachYouTimeBase,
          quota.youTime.targetMin,
          quota.youTime.plannedMin,
        ),
      });
    }
    // Social `under` — but never when the user set social to 0 by choice.
    const socialZeroByChoice = profile.quotas?.socialMin === 0;
    if (quota.social.state === "under" && !socialZeroByChoice) {
      reach.push({
        id: "reach-social",
        kind: "reach",
        signal: "social",
        reason: "No connection time yet — reach out to someone today?",
        prefill: {
          title: "Reach out to someone",
          kind: "connection",
          activityType: "leisure",
        },
        score: deficitValue(
          FULFILLMENT_TUNING.reachSocialBase,
          quota.social.targetMin,
          quota.social.plannedMin,
        ),
      });
    }
  }

  // Rhythms that have gone quiet — no auto-placer exists for these, so they are
  // exactly the gaps the single-slot placers can't reach.
  if (rhythms?.length) {
    const ranked = rankRhythms(rhythms, date, { weather, limit: maxReach + 2 });
    let i = 0;
    for (const s of ranked) {
      const pf = PREFILL[s.category];
      reach.push({
        id: `reach-rhythm-${s.rhythmId ?? s.label.toLowerCase()}`,
        kind: "reach",
        signal: "rhythm",
        reason: s.reason || `${s.label} has gone quiet — a session today?`,
        rhythmLabel: s.label,
        prefill: {
          title: s.label,
          kind: pf.kind,
          activityType: pf.activityType,
        },
        score: FULFILLMENT_TUNING.reachRhythmBase - i++,
      });
    }
  }

  const rankedReach = reach
    .filter((r) => !suppressed.has(r.id))
    .sort((a, b) => b.score - a.score)
    .slice(0, maxReach);

  return [...keep.sort((a, b) => b.score - a.score), ...rankedReach];
}
