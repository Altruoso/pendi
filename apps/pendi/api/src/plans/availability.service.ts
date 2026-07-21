import { Injectable } from '@nestjs/common';
import { parseClock } from '@pendi/engine';
import { AvailabilityWindowRepository } from '@pendi/data';
import { ProfileRepository } from '../profile/profile.repository';
import { PlansService } from './plans.service';

/** JS getDay() (0=Sun) → iCalendar BYDAY code. */
const ICAL_WEEKDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;

/** One cell of the availability matrix — its resolution, and so the finest
 *  gap "when is this person free?" is allowed to answer with. */
const MATRIX_GAP_MIN = 15;
/** A slot you could actually offer someone (the "offer free time" seeds). */
const OFFER_GAP_MIN = 45;

/** Minutes-from-midnight (overnight-unfolded) → HH:MM. */
export const clockOf = (min: number): string =>
  `${String(Math.floor((((min % 1440) + 1440) % 1440) / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** Intersect two sorted interval lists; keep overlaps ≥ `minMin`. */
export function intersectIntervals(
  a: [number, number][],
  b: [number, number][],
  minMin = 1,
): [number, number][] {
  const out: [number, number][] = [];
  for (const [as, ae] of a) {
    for (const [bs, be] of b) {
      const s = Math.max(as, bs);
      const e = Math.min(ae, be);
      if (e - s >= minMin) out.push([s, e]);
    }
  }
  return out.sort((x, y) => x[0] - y[0]);
}

/** Merge overlapping/adjacent intervals into a sorted, disjoint set. */
export function unionIntervals(
  intervals: [number, number][],
): [number, number][] {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

const popcount = (m: number): number => {
  let n = 0;
  for (let x = m; x; x &= x - 1) n++;
  return n;
};

/**
 * Every MAXIMAL mutually-free member group (size ≥ 2) and the span they're all
 * free, across the members' free-interval lists. For a group `S`, its span is
 * the intersection of its members' free time (≥ `minMin`); a smaller group's
 * window is dropped when a strictly larger group is free for a superset span, so
 * only the largest group free in each region survives (no `{A,B}` row hidden
 * when `{A,B,C}` only overlaps briefly, and no redundant `{A,B}` when `{A,B,C}`
 * is free the whole time). Each result carries the member ids — the group view's
 * avatars + the "at least N free" slider read it directly. Enumeration is
 * bounded: full subsets for ≤ 8 members, else only near-complete groups
 * (everyone / all-but-one / all-but-two).
 */
export function freeGroupWindows(
  lists: { uid: string; ivs: [number, number][] }[],
  minMin: number,
): { start: number; end: number; uids: string[] }[] {
  const n = lists.length;
  if (n < 2) return [];

  const masks: number[] = [];
  if (n <= 8) {
    for (let m = 1; m < 1 << n; m++) if (popcount(m) >= 2) masks.push(m);
  } else {
    const full = (1 << n) - 1;
    masks.push(full);
    for (let i = 0; i < n; i++) masks.push(full & ~(1 << i));
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) masks.push(full & ~(1 << i) & ~(1 << j));
    }
  }

  const found: { start: number; end: number; uids: string[]; mask: number }[] =
    [];
  for (const mask of masks) {
    let acc: [number, number][] | null = null;
    for (let i = 0; i < n; i++) {
      if (!(mask & (1 << i))) continue;
      acc =
        acc === null ? lists[i].ivs : intersectIntervals(acc, lists[i].ivs, 1);
      if (!acc.length) break;
    }
    if (!acc || !acc.length) continue;
    const uids: string[] = [];
    for (let i = 0; i < n; i++) if (mask & (1 << i)) uids.push(lists[i].uid);
    for (const [s, e] of acc) {
      if (e - s >= minMin) found.push({ start: s, end: e, uids, mask });
    }
  }

  // Keep only windows not fully covered by a strictly larger group's window.
  return found
    .filter(
      (w) =>
        !found.some(
          (o) =>
            o !== w &&
            (o.mask & w.mask) === w.mask && // o's group ⊇ w's group
            o.mask !== w.mask && // strictly larger
            o.start <= w.start &&
            o.end >= w.end,
        ),
    )
    .map(({ start, end, uids }) => ({ start, end, uids }));
}

/** `base` minus every interval in `cut` (the pieces that remain). */
export function subtractIntervals(
  base: [number, number][],
  cut: [number, number][],
): [number, number][] {
  let pieces = [...base];
  for (const [cs, ce] of unionIntervals(cut)) {
    const next: [number, number][] = [];
    for (const [s, e] of pieces) {
      if (ce <= s || cs >= e) {
        next.push([s, e]); // no overlap
        continue;
      }
      if (cs > s) next.push([s, cs]);
      if (ce < e) next.push([ce, e]);
    }
    pieces = next;
  }
  return pieces.filter(([s, e]) => e - s >= 1);
}

/**
 * The one place "when is this person free?" is answered — shared by the 1:1
 * friend flow and the circle flow so they never diverge. Free = calendar gaps
 * inside the waking window, INTERSECTED with the user's open-hours windows for
 * that weekday. No windows defined → fully open (every waking gap), so existing
 * users who never set hours behave exactly as before.
 */
@Injectable()
export class AvailabilityService {
  constructor(
    private readonly profiles: ProfileRepository,
    private readonly windows: AvailabilityWindowRepository,
    private readonly plans: PlansService,
  ) {}

  /**
   * Raw calendar gaps (minutes, waking frame) for a date — ignores windows.
   * `minGapMin` is the smallest gap that counts as free. It matters more than
   * it looks: a planned day is DENSE (blocks with 20–40 minute seams between
   * them), so a coarse floor silently answers "free: nowhere" for a perfectly
   * ordinary day. The availability matrix draws 15-minute cells, so it asks for
   * the same resolution; the "offer a slot" flow asks for something you could
   * actually meet in.
   */
  private async freeGaps(
    userId: string,
    date: string,
    minGapMin = MATRIX_GAP_MIN,
  ): Promise<{ gaps: [number, number][]; wake: number } | null> {
    const profile = await this.profiles.get(userId);
    if (!profile) return null;
    const plan = await this.plans.generateForDate(userId, date, { profile });
    const wake = parseClock(profile.wake);
    let sleep = parseClock(profile.sleep);
    if (sleep <= wake) sleep += 1440;
    const unfold = (m: number) => (m < wake ? m + 1440 : m);
    const busy = plan.blocks
      .map((b) => {
        const s = unfold(parseClock(b.start.slice(11, 16)));
        const e = Math.max(s + 5, unfold(parseClock(b.end.slice(11, 16))));
        return [s, e] as [number, number];
      })
      .sort((a, b) => a[0] - b[0]);
    const free: [number, number][] = [];
    let cursor = wake;
    for (const [s, e] of busy) {
      if (s > cursor) free.push([cursor, Math.min(s, sleep)]);
      cursor = Math.max(cursor, e);
      if (cursor >= sleep) break;
    }
    if (cursor < sleep) free.push([cursor, sleep]);
    return { gaps: free.filter(([s, e]) => e - s >= minGapMin), wake };
  }

  /** Raw free gaps for a date as HH:MM pairs — seeds one-time offer slots. */
  async freeGapsFor(
    userId: string,
    date: string,
  ): Promise<{ start: string; end: string }[]> {
    const result = await this.freeGaps(userId, date, OFFER_GAP_MIN);
    if (!result) return [];
    return result.gaps.map(([s, e]) => ({
      start: clockOf(s),
      end: clockOf(e),
    }));
  }

  /**
   * When is this user free for `date`, from a given circle's vantage point?
   *  - weekly global windows are standing open hours (restrict, when any exist);
   *  - once global windows ADD availability on their date;
   *  - a window committed to `forCircleId` ADDS for that circle;
   *  - windows committed to OTHER circles are subtracted (reserved away).
   * `forCircleId` undefined = the 1:1/friend vantage (no circle adds; every
   * committed window is reserved away). `null` profile → null. No windows at
   * all → fully open (every waking gap), unchanged for users who never set any.
   */
  async windowedFreeIntervals(
    userId: string,
    date: string,
    forCircleId?: string,
  ): Promise<[number, number][] | null> {
    const result = await this.freeGaps(userId, date);
    if (!result) return null;
    const { gaps, wake } = result;
    const wins = await this.windows.getFor(userId);
    if (!wins.length) return gaps; // fully open — backward compatible

    const unfold = (m: number) => (m < wake ? m + 1440 : m);
    const weekday = ICAL_WEEKDAY[new Date(`${date}T00:00:00`).getDay()];
    const kindOf = (w: { kind?: string }) => w.kind ?? 'weekly';
    const applies = (w: { kind?: string; days: string[]; date?: string }) =>
      kindOf(w) === 'once' ? w.date === date : w.days.includes(weekday);
    const toIv = (w: { start: string; end: string }) => {
      const ws = unfold(parseClock(w.start));
      const we = unfold(parseClock(w.end));
      return we > ws ? ([ws, we] as [number, number]) : null;
    };
    const ivs = (ws: typeof wins) =>
      ws.map(toIv).filter((x): x is [number, number] => x != null);

    const active = wins.filter(applies);
    const globalWeekly = ivs(
      active.filter((w) => !w.circleId && kindOf(w) === 'weekly'),
    );
    const globalOnce = ivs(
      active.filter((w) => !w.circleId && kindOf(w) === 'once'),
    );
    const committedHere = forCircleId
      ? ivs(active.filter((w) => w.circleId === forCircleId))
      : [];
    const committedElse = ivs(
      active.filter((w) => w.circleId && w.circleId !== forCircleId),
    );

    // Weekly globals restrict the baseline (only when some weekly global exists).
    const hasWeeklyGlobal = wins.some(
      (w) => !w.circleId && kindOf(w) === 'weekly',
    );
    const base = hasWeeklyGlobal
      ? intersectIntervals(gaps, globalWeekly, MATRIX_GAP_MIN)
      : gaps;
    // One-time globals + this circle's commitments add to the baseline.
    const open = unionIntervals([
      ...base,
      ...intersectIntervals(gaps, globalOnce, 1),
      ...intersectIntervals(gaps, committedHere, 1),
    ]);
    // Commitments to other circles are reserved away.
    return committedElse.length ? subtractIntervals(open, committedElse) : open;
  }
}
