/**
 * The weekly capacity forecast — how much of each weekday a person actually
 * has, and how much of it sits INSIDE each commitment. Derived from the
 * recurring SKELETON rather than the day plan, which is what keeps
 * `expandSchedule` → `placeProjectBlocks` → `capacityFill` from asking
 * `expandSchedule` for its own output (docs/PROJECTS.md, "Capacity fill").
 *
 * **A forecast, never a promise.** It says what a TYPICAL Tuesday holds; per-day
 * overrides, external calendar events and the conflict repair all move real days
 * off it, and every consumer has to treat these minutes as the honest
 * expectation rather than a reservation.
 */
import type {
  Commitment,
  OnboardingProfile,
  RecurringBlock,
  Weekday,
} from "@pendi/types";
import { awakeWindow, parseClock } from "./energy-model.js";
import { buildBaseSchedule } from "./schedule.js";
import {
  WEEKDAY_ORDER,
  blockSlug,
  daysOfRrule,
  type Interval,
} from "./time.js";

/** What one weekday holds. */
export interface DayCapacity {
  weekday: Weekday;
  /**
   * Unclaimed minutes in the placeable daytime band, after the skeleton. Time
   * inside a commitment is NOT free — it is a separate pool, reported below.
   *
   * The band mirrors `placeProjectBlocks`' sweep with one deliberate asymmetry:
   * the placer's upper edge reads a PER-DAY `effectiveSleepMin` (a late class
   * pushes lights-out out by up to two hours) and a weekly forecast has no such
   * value, so it uses the profile's `sleep - 15`. **`freeMin` therefore
   * under-reports on a pushed day and never over-reports** — promising hours a
   * person turns out not to have is the failure worth avoiding.
   */
  freeMin: number;
  /**
   * Minutes available INSIDE each commitment on this weekday, keyed by the
   * commitment's own id. `Commitment.headspaceMin` is the answer when the person
   * gave one, and **zero is a real answer** meaning this container hosts no work
   * at all. Absent, it is the span minus whatever the skeleton already puts
   * inside it, per {@link commitmentOfBlock}.
   */
  insideCommitment: Record<string, number>;
  /**
   * Minutes each recurring GOAL can host, keyed by the slug of its block title
   * and SUMMED across that day's sittings — so it answers "how much of this
   * practice is open today", not "how long is its longest gap". The placer needs
   * a CONTIGUOUS stretch, so a goal broken up by other blocks reads roomier here
   * than it plays out; this bounds the pool, it does not promise placement.
   *
   * **A goal with no reachable minutes today has NO KEY, not a key worth zero.**
   * The difference is what stops a presence test bucketing a whole project's
   * demand into an empty pool.
   */
  insideGoal: Record<string, number>;
}

export type WeeklyCapacity = Record<Weekday, DayCapacity>;

/** Minutes that `ivs` cover inside `[lo, hi]`, counting overlaps once. */
function coveredWithin(ivs: Interval[], lo: number, hi: number): number {
  if (hi <= lo) return 0;
  const clipped = ivs
    .map(([s, e]): Interval => [Math.max(s, lo), Math.min(e, hi)])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let curEnd = lo;
  for (const [s, e] of clipped) {
    const start = Math.max(s, curEnd);
    if (e > start) {
      total += e - start;
      curEnd = e;
    }
  }
  return total;
}

/** A commitment's span in minutes, unwrapping an overnight end (22:00 → 06:00
 *  is 8 hours, not −16). `start`/`end` are read defensively because on-device
 *  rows written by older builds can be missing them. */
function commitmentSpanMin(c: Commitment): number {
  const s = parseClock(c.start ?? "09:00");
  const e = parseClock(c.end ?? "17:00");
  return (e <= s ? e + 1440 : e) - s;
}

/** A commitment placed on one weekday, in the waking frame. */
export interface CommitmentSpan {
  commitment: Commitment;
  start: number;
  end: number;
}

/** The commitments running on `weekday`, unfolded into the waking frame, in
 *  `id` order so every resolution built on them is deterministic. */
export function commitmentSpansOn(
  commitments: readonly Commitment[],
  weekday: Weekday,
  unfold: (m: number) => number,
): CommitmentSpan[] {
  return commitments
    .filter((c) => (c.days ?? []).includes(weekday))
    .map((c) => {
      const start = unfold(parseClock(c.start ?? "09:00"));
      return { commitment: c, start, end: start + commitmentSpanMin(c) };
    })
    .sort((a, b) =>
      a.commitment.id < b.commitment.id
        ? -1
        : a.commitment.id > b.commitment.id
          ? 1
          : 0,
    );
}

/**
 * Which commitment does a block render a piece OF?
 *
 * **Two commitments can share a label** — two jobs both called "Work", a "Shift"
 * at each of two places — so label + containment alone makes a short commitment
 * nested inside a longer one look like a SEGMENT of the longer one, and the
 * outer commitment's penetrable minutes then over-report by the inner one's
 * whole span. Resolved by TIME instead: label match, then an EXACT span match
 * (which is what rescues the nested twin — it matches itself before the outer
 * one can claim it), then the tightest commitment that contains it AND shares a
 * boundary, since the only split schedule.ts performs is around the midday break
 * and one original edge always survives.
 *
 * It reads the commitments and never the uid: `commit-<slug>-<index>` is a
 * naming scheme schedule.ts never promised, and an index is not an identity.
 *
 * Residual: same label, same start, both split at the same break produce
 * genuinely identical segments. The tighter one wins, deterministically.
 */
export function commitmentOfBlock(
  spans: readonly CommitmentSpan[],
  blockStart: number,
  blockEnd: number,
  title: string | undefined,
): Commitment | undefined {
  const label = (title ?? "").trim().toLowerCase();
  let best: CommitmentSpan | undefined;
  for (const s of spans) {
    if ((s.commitment.label ?? "").trim().toLowerCase() !== label) continue;
    if (s.start === blockStart && s.end === blockEnd) return s.commitment;
    const contained = blockStart >= s.start && blockEnd <= s.end;
    const sharesEdge = blockStart === s.start || blockEnd === s.end;
    if (!contained || !sharesEdge) continue;
    if (!best || s.end - s.start < best.end - best.start) best = s;
  }
  return best?.commitment;
}

/** The forecast, from a skeleton the caller already has — so a caller holding a
 *  RESOLVED schedule version (user-edited, not the profile's derived base) can
 *  forecast from what the person actually runs. */
export function capacityFromSkeleton(
  skeleton: RecurringBlock[],
  profile: OnboardingProfile,
): WeeklyCapacity {
  const { wake, sleep, unfold } = awakeWindow(profile);
  const L = sleep - wake;
  // The band placeProjectBlocks sweeps (its `from`/`until`), kept in step with
  // it deliberately — see DayCapacity.freeMin for the one difference.
  const bandFrom = wake + Math.round(L * 0.2);
  const bandUntil = sleep - 15;

  /** The skeleton's blocks for one weekday, unfolded into the waking frame. */
  const spansOn = (
    day: Weekday,
  ): { block: RecurringBlock; span: Interval }[] => {
    const out: { block: RecurringBlock; span: Interval }[] = [];
    for (const b of skeleton) {
      if (!daysOfRrule(b.rrule).includes(day)) continue;
      const s = unfold(parseClock(b.startLocal));
      out.push({ block: b, span: [s, s + Math.max(5, b.durationMin)] });
    }
    return out;
  };

  const commitments = profile.commitments ?? [];

  const week = {} as WeeklyCapacity;
  for (const day of WEEKDAY_ORDER) {
    const blocks = spansOn(day);
    const spans = commitmentSpansOn(commitments, day, unfold);
    const busy: Interval[] = blocks.map((x) => x.span);

    // Commute is real unavailable time and the skeleton emits no block for it.
    // Read straight off the commitment rather than re-deriving schedule.ts's
    // padding: the dread lead-in is an attention-style pad, not time away.
    for (const c of commitments) {
      if (!(c.days ?? []).includes(day)) continue;
      const commute = c.commuteMin ?? 0;
      if (commute <= 0) continue;
      const cs = unfold(parseClock(c.start ?? "09:00"));
      const ce = cs + commitmentSpanMin(c);
      busy.push([cs - commute, cs], [ce, ce + commute]);
    }

    const insideCommitment: Record<string, number> = {};
    for (const c of commitments) {
      if (!(c.days ?? []).includes(day)) continue;
      // Zero is legal and means "hosts no work"; a declared 0 and a subtracted
      // 0 must read the same downstream.
      if (c.headspaceMin === 0) {
        insideCommitment[c.id] = 0;
        continue;
      }
      const cs = unfold(parseClock(c.start ?? "09:00"));
      const span = commitmentSpanMin(c);
      const ce = cs + span;
      // The commitment's OWN segments are the container being carved up, not an
      // obstacle to it; everything else inside the span — lunch, a standing
      // meeting, a nested SECOND commitment — is occupied.
      const occupied = blocks
        .filter(({ block, span: [bs, be] }) => {
          if (bs < cs || be > ce) return false;
          return commitmentOfBlock(spans, bs, be, block.title)?.id !== c.id;
        })
        .map((x) => x.span);
      const open = Math.max(0, span - coveredWithin(occupied, cs, ce));
      insideCommitment[c.id] =
        c.headspaceMin != null ? Math.min(c.headspaceMin, span) : open;
    }

    /**
     * Minutes each recurring GOAL can host today. Its own pool, because a
     * project that named this goal takes its sessions from THIS block's span —
     * and `freeMin` already subtracted that span, so charging the demand to
     * free time would report some OTHER project as squeezed by minutes the
     * linked one never took. Clipped to the placement band, as the placer is.
     */
    const insideGoal: Record<string, number> = {};
    for (const { block: b, span } of blocks) {
      if (!b.uid?.startsWith("goal-")) continue;
      // Keyed by the slug of the goal's TITLE, never the block uid: the placer
      // accepts `goal-<slug>-<n>` only when the block's title still slugs to
      // `<slug>`, so a uid key would let the forecast and the placer disagree
      // about which goal a link names.
      //
      // The block carries `cap(label)`, so `blockSlug(title)` agrees with the
      // placer's `blockSlug(label)` for every ASCII, accented and CJK label —
      // but NOT for a first character that case-expands (ß→SS, ı→I, ﬁ→FI),
      // where a linked project forecasts against free time while the placer
      // hosts it. Same family as projects.ts's empty-slug residual; the honest
      // fix is in `blockSlug` itself.
      const slug = blockSlug(b.title);
      if (!slug) continue;
      const [gs, ge] = span;
      const from = Math.max(gs, bandFrom);
      const until = Math.min(ge, bandUntil);
      // No key, rather than a zero-valued one — see DayCapacity.insideGoal.
      if (until <= from) continue;
      const occupied = blocks
        .filter((x) => x.block.uid !== b.uid)
        .map((x) => x.span);
      const open = Math.max(
        0,
        until - from - coveredWithin(occupied, from, until),
      );
      if (open <= 0) continue;
      insideGoal[slug] = (insideGoal[slug] ?? 0) + open;
    }

    const bandLen = Math.max(0, bandUntil - bandFrom);
    week[day] = {
      weekday: day,
      freeMin: Math.max(0, bandLen - coveredWithin(busy, bandFrom, bandUntil)),
      insideCommitment,
      insideGoal,
    };
  }
  return week;
}

/** The forecast for a profile — the weekly skeleton, measured. Cheap enough to
 *  call per plan: `buildBaseSchedule` is a bounded weekly placement pass. */
export function weeklyCapacity(profile: OnboardingProfile): WeeklyCapacity {
  return capacityFromSkeleton(buildBaseSchedule(profile), profile);
}

/** Free minutes across the whole week. */
export function weeklyFreeMin(capacity: WeeklyCapacity): number {
  return WEEKDAY_ORDER.reduce((n, d) => n + capacity[d].freeMin, 0);
}

/**
 * The one scalar `ProjectCapacityCtx.dailyBudgetMin` wants: what a typical day
 * can give a project that has not declared its own budget. Median, capped and
 * floored per docs/PROJECTS.md, "Capacity fill" — the cap keeps a wide-open week
 * from becoming a more aggressive plan nobody asked for, and the floor keeps a
 * fully-committed week from handing back the 0 that spins `capacityFill`.
 */
export function typicalProjectBudgetMin(
  capacity: WeeklyCapacity,
  opts: { floorMin: number; ceilingMin: number },
): number {
  const free = WEEKDAY_ORDER.map((d) => capacity[d].freeMin).sort(
    (a, b) => a - b,
  );
  const mid = free[Math.floor(free.length / 2)] ?? 0;
  return Math.max(opts.floorMin, Math.min(opts.ceilingMin, Math.round(mid)));
}
