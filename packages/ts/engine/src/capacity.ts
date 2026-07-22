/**
 * The weekly capacity forecast — how much of each weekday a person actually
 * has, and how much of it sits INSIDE each commitment.
 *
 * This exists to break a cycle. Project capacity wants to know the day's real
 * free time, but `expandSchedule` → `placeProjectBlocks` → `capacityFill`
 * means asking the day plan for it would ask `expandSchedule` for its own
 * output. So the forecast is derived from the recurring SKELETON
 * (`buildBaseSchedule`) instead: sleep, the gentle start, breaks, commitments
 * + commute, wind-down and the placed goals. The skeleton is entirely
 * project-independent and already computed before any project is placed, so
 * reading it costs nothing and closes the loop.
 *
 * A forecast, never a verdict. It says what a TYPICAL Tuesday holds, because
 * a weekly skeleton is the only project-independent statement of a person's
 * time that exists. Per-day overrides, external calendar events and the
 * conflict repair all move real days off it; every consumer must treat these
 * minutes as the honest expectation, not a promise.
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
   * Unclaimed minutes in the placeable daytime band, after the skeleton.
   *
   * The band mirrors the one `placeProjectBlocks` sweeps: the waking day minus
   * its first fifth (deadline work runs at waking-day energy, leaving the
   * evening intact) and minus the wind-down rim.
   *
   * With one honest difference. The placer's upper edge is
   * `min(effectiveSleepMin, sleep + 120) - 15`, and `effectiveSleepMin` is a
   * PER-DAY value — a late class pushes that day's lights-out out by up to two
   * hours. A weekly forecast has no per-day sleep to read, so it uses the
   * profile's own `sleep - 15`. That is the same edge on an ordinary day and a
   * narrower one on a day that got pushed, so `freeMin` can UNDER-report and
   * never over-reports. Deliberate: a forecast that promises hours a person
   * turns out not to have is the failure worth avoiding.
   *
   * Time inside a commitment is NOT free: it is reported separately below,
   * because it is a different pool.
   */
  freeMin: number;
  /**
   * Minutes available INSIDE each commitment on this weekday, keyed by the
   * commitment's own id.
   *
   * `Commitment.headspaceMin` is the answer when the person gave one — and
   * **zero is a real answer**, meaning this container hosts no work at all.
   * Absent, it falls back to the span minus whatever the skeleton already puts
   * inside it: lunch splitting a workday, a standing meeting, or a SECOND
   * commitment nested inside this one. Which blocks count as the container's
   * own is {@link commitmentOfBlock}'s answer, so a label-twin can never make
   * this over-report by its whole span.
   */
  insideCommitment: Record<string, number>;
  /**
   * Minutes each recurring GOAL can host, keyed by the slug of its block title
   * (which is its label, capitalised) and summed across that day's sittings.
   *
   * A SUM, so it answers "how much of this practice is open today" and not
   * "how long is its longest gap" — the placer needs a CONTIGUOUS stretch, so
   * a goal broken up by other blocks can read as roomier here than it plays
   * out. It bounds the pool honestly and is not a promise about placement. A project that named that goal draws
   * from here, not from `freeMin` — those minutes were already subtracted out
   * of `freeMin`.
   *
   * A goal with no reachable minutes today has NO KEY, rather than a key worth
   * zero: the difference is what stops a presence test from bucketing a whole
   * project's demand into an empty pool.
   */
  insideGoal: Record<string, number>;
}

export type WeeklyCapacity = Record<Weekday, DayCapacity>;

/** Merge overlapping intervals, then total the minutes they cover inside
 *  `[lo, hi]`. Deterministic: sort by start, sweep once. */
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

/** A commitment's span in minutes from its own clock, unwrapping an overnight
 *  end (the 22:00 → 06:00 shift is 8 hours, not −16). Mirrors the private
 *  helper in projects.ts; both read the same two fields defensively, because
 *  on-device rows written by older builds can be missing them. */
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

/** The commitments running on `weekday`, spans unfolded into the waking frame,
 *  in `id` order so every resolution built on them is deterministic. */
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
 * The question every containment decision reduces to, and the reason it needs
 * a real answer: **two commitments can share a label.** Two jobs both called
 * "Work", two "Class" entries, a "Shift" at each of two places — ordinary
 * data. Identifying the container by label + containment alone makes a short
 * commitment nested inside a longer one look like a SEGMENT of the longer one,
 * which silently (a) stops it being an obstacle to work placed in the outer
 * commitment, (b) names the wrong parent on the placed block, and (c) makes
 * the outer commitment's penetrable minutes over-report by the inner one's
 * whole span.
 *
 * Resolved by TIME against the commitments themselves, in three steps:
 *
 *  1. The label must match. It is what schedule.ts stamps on the block, so a
 *     mismatch is a definite no — cheap, and never the whole answer.
 *  2. An EXACT span match is that commitment, full stop. This is the unsplit
 *     case, and it is what rescues the nested twin: the inner commitment's own
 *     block matches itself exactly before the outer one can claim it.
 *  3. Otherwise it must be a SEGMENT, which means contained AND sharing a
 *     boundary — the only split schedule.ts performs is around the midday
 *     break, so one of the original edges always survives. The tightest
 *     containing commitment wins.
 *
 * Deliberately reads the commitments, never the uid: `commit-<slug>-<index>`
 * is a naming scheme schedule.ts never promised, and an index into a list is
 * not an identity.
 *
 * The residual: two commitments with the same label, the same start, and both
 * split at the same midday break produce genuinely identical segments. The
 * tighter one wins, deterministically. There is no information left to tell
 * them apart, and no answer that is more right.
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

/**
 * The forecast, from a skeleton the caller already has.
 *
 * Split out from {@link weeklyCapacity} so a caller holding a RESOLVED
 * schedule version (a user-edited one, not the profile's derived base) can
 * forecast from what the person actually runs.
 */
export function capacityFromSkeleton(
  skeleton: RecurringBlock[],
  profile: OnboardingProfile,
): WeeklyCapacity {
  const { wake, sleep, unfold } = awakeWindow(profile);
  const L = sleep - wake;
  // The placement band placeProjectBlocks sweeps (`from`/`until` there), with
  // the per-day sleep push-out it cannot know about resolved conservatively —
  // see DayCapacity.freeMin. Kept in step with the placer deliberately: a
  // forecast measured over a different window than the one the placer uses
  // would be a number nobody can act on.
  const bandFrom = wake + Math.round(L * 0.2);
  const bandUntil = sleep - 15;

  /** The skeleton's blocks for one weekday, in the unfolded waking frame. */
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

    // Commute is real unavailable time and the skeleton emits no block for it
    // — buildBaseSchedule only marks it busy internally. Read straight off the
    // commitment rather than re-deriving schedule.ts's padding rules: the
    // dread lead-in is an attention-style pad, not time the person is gone.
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
      // Zero is legal and means "hosts no work". Short-circuit it here so no
      // consumer has to remember to: a 0 that arrived by subtraction and a 0
      // the person declared must read the same downstream.
      if (c.headspaceMin === 0) {
        insideCommitment[c.id] = 0;
        continue;
      }
      const cs = unfold(parseClock(c.start ?? "09:00"));
      const span = commitmentSpanMin(c);
      const ce = cs + span;
      // What else the skeleton already puts inside this span. The commitment's
      // OWN segments are the container being carved up, not an obstacle to it;
      // everything else — lunch splitting the day, a standing meeting, and
      // crucially a SECOND commitment nested inside this one, label-twin or
      // not — is occupied time (see `commitmentOfBlock`).
      const occupied = blocks
        .filter(({ block, span: [bs, be] }) => {
          if (bs < cs || be > ce) return false; // not inside
          return commitmentOfBlock(spans, bs, be, block.title)?.id !== c.id;
        })
        .map((x) => x.span);
      const open = Math.max(0, span - coveredWithin(occupied, cs, ce));
      insideCommitment[c.id] =
        c.headspaceMin != null ? Math.min(c.headspaceMin, span) : open;
    }

    /**
     * Minutes each recurring GOAL can host today, by the slug of its title.
     *
     * Exactly the `insideCommitment` shape and for the same reason: a project
     * that named this goal takes its sessions from THIS block's span, not from
     * free time. Without it, a linked project's demand was charged to the free
     * pool — which `freeMin` computes by subtracting every skeleton block,
     * goal blocks included, so those minutes are not in that pool at all. The
     * contention report then named some OTHER project as squeezed by minutes
     * the linked one never took, and §4.4's whole purpose is letting the
     * person resolve that contention, so a wrong name is worse than a wrong
     * total.
     *
     * Clipped to the placement band because the placer clips to it too: a goal
     * at 07:30 offers the forecast nothing, since no session may land there.
     */
    const insideGoal: Record<string, number> = {};
    for (const { block: b, span } of blocks) {
      if (!b.uid?.startsWith("goal-")) continue;
      // Keyed by the slug of the goal's own TITLE, not by block uid, and
      // SUMMED across the day's sittings. Two reasons, both bugs found by
      // review:
      //
      //  - a uid key made the forecast disagree with the placer about which
      //    goal a link names. The placer accepts `goal-<slug>-<n>` only when
      //    the block's own title still slugs to `<slug>`; `DayCapacity` has no
      //    titles, so a goal LABELLED "Digital art 2" was claimed by a link to
      //    "Digital art" here and refused there.
      //  - a pool is conceptually the GOAL, not one of its sittings. Two
      //    sittings are two chances at the same practice, and splitting them
      //    into rival pools understates what the goal can hold.
      // The block carries its goal's TITLE (`cap(label)`), never the raw
      // label, so the key is `blockSlug(title)`. That agrees with the placer's
      // `blockSlug(label)` for every ASCII, accented and CJK label — but not
      // for one whose first character case-expands (ß→SS, ı→I, ﬁ→FI), where
      // the two slugs differ and a linked project silently forecasts against
      // free time while the placer hosts it. Same family as the empty-slug
      // residual in projects.ts, and the honest fix is in `blockSlug` itself.
      const slug = blockSlug(b.title);
      if (!slug) continue;
      const [gs, ge] = span;
      const from = Math.max(gs, bandFrom);
      const until = Math.min(ge, bandUntil);
      // A sitting entirely outside the placement band contributes NOTHING and
      // must leave no key behind: a zero-valued key still reads as "this goal
      // has a pool" to a presence test, which bucketed a project's whole
      // demand into a pool of zero capacity and reported it 100% squeezed on
      // days the placer schedules it perfectly well out of free time.
      if (until <= from) continue;
      // Everything else the skeleton puts inside this block is occupied; the
      // block itself is the container being carved up, not an obstacle to it.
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

/**
 * The forecast for a profile — the weekly skeleton, measured.
 *
 * Pure and cheap enough to call per plan: `buildBaseSchedule` is a bounded
 * weekly placement pass, and the day plan already runs it once.
 */
export function weeklyCapacity(profile: OnboardingProfile): WeeklyCapacity {
  return capacityFromSkeleton(buildBaseSchedule(profile), profile);
}

/** Free minutes across the whole week — the denominator for "does this week
 *  hold what I have promised it". */
export function weeklyFreeMin(capacity: WeeklyCapacity): number {
  return WEEKDAY_ORDER.reduce((n, d) => n + capacity[d].freeMin, 0);
}

/**
 * The one scalar `ProjectCapacityCtx.dailyBudgetMin` wants: what a typical day
 * can give a project that has not declared its own budget.
 *
 * Three properties, each deliberate:
 *
 *  - **The median, not the mean.** One wide Saturday must not inflate the
 *    weekday answer, and one fully-booked Wednesday must not deflate it.
 *  - **Capped at the tuning default.** A person with a wide-open week does not
 *    get an auto-generated, more aggressive plan than they have today; the
 *    forecast only ever makes the default MORE honest, never larger. Deciding
 *    to spend six free hours on a project is theirs to declare
 *    (docs/WELLBEING_EVIDENCE.md §0.0 — the evidence binds our initiative).
 *  - **Floored at one real session.** A fully-committed week would otherwise
 *    hand back 0, which is the documented hazard: `capacityFill`'s remaining
 *    total stops decreasing (it spins to the horizon guard) and
 *    `remaining / budget` becomes NaN. A project the person deliberately
 *    created deserves the smallest real session rather than silence.
 */
export function typicalProjectBudgetMin(
  capacity: WeeklyCapacity,
  opts: { floorMin: number; ceilingMin: number },
): number {
  const free = WEEKDAY_ORDER.map((d) => capacity[d].freeMin).sort(
    (a, b) => a - b,
  );
  // Seven days: the median is the 4th. Written generically so the helper does
  // not silently depend on the week's length.
  const mid = free[Math.floor(free.length / 2)] ?? 0;
  return Math.max(opts.floorMin, Math.min(opts.ceilingMin, Math.round(mid)));
}
