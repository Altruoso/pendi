import { Injectable } from '@nestjs/common';
import { parseClock } from '@pendi/engine';
import { AvailabilityWindowRepository } from '@pendi/data';
import { ProfileRepository } from '../profile/profile.repository';
import { PlansService } from './plans.service';

/** JS getDay() (0=Sun) → iCalendar BYDAY code. */
const ICAL_WEEKDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;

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

  /** Raw calendar gaps (minutes, waking frame) for a date — ignores windows. */
  private async freeGaps(
    userId: string,
    date: string,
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
    return { gaps: free.filter(([s, e]) => e - s >= 45), wake };
  }

  /** Raw free gaps for a date as HH:MM pairs — seeds one-time offer slots. */
  async freeGapsFor(
    userId: string,
    date: string,
  ): Promise<{ start: string; end: string }[]> {
    const result = await this.freeGaps(userId, date);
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
      ? intersectIntervals(gaps, globalWeekly, 30)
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
