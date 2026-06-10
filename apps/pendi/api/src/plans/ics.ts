import { createEvents, type DateArray, type EventAttributes } from 'ics';
import * as nodeIcal from 'node-ical';
import type {
  GeneratedDayPlan,
  PlanHistoryEntry,
  ActivityType,
} from '@pendi/types';

/** A day's plan is a set of timed events; we persist/export it as iCalendar
 *  (RFC 5545) using the `ics` library (generation) and `node-ical` (read-back).
 *  Block metadata that the cadence model needs rides along as `categories`. */

/** `2026-06-10T07:00:00Z` → `[2026, 6, 10, 7, 0]` (ics months are 1-based). */
function toDateArray(iso: string): DateArray {
  const m = /(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  if (!m) throw new Error(`Unparseable block time: ${iso}`);
  return [+m[1], +m[2], +m[3], +m[4], +m[5]];
}

/** Serialize a generated day to an iCalendar (`.ics`) document. */
export function dayPlanToICS(plan: GeneratedDayPlan): string {
  const events: EventAttributes[] = plan.blocks.map((b) => ({
    uid: `${b.id}@pendi.app`,
    // Floating local wall-clock (no timezone conversion) — matches the timeline.
    start: toDateArray(b.start),
    startInputType: 'local',
    startOutputType: 'local',
    end: toDateArray(b.end),
    endInputType: 'local',
    endOutputType: 'local',
    title: b.title,
    description: b.recommendation,
    categories: [
      b.kind,
      ...(b.interest ? [`interest:${b.interest}`] : []),
      `activity:${b.activityType}`,
    ],
    calName: `Pendi — ${plan.date}`,
    productId: 'pendi/engine',
  }));
  const { error, value } = createEvents(events);
  if (error || !value) throw error ?? new Error('ICS generation failed');
  return value;
}

/** Read a stored day's events back into the cadence model's lightweight history
 *  (the day's `date` plus each event's interest / activity type). */
export function icsToHistoryEntries(
  ics: string,
  date: string,
): PlanHistoryEntry[] {
  const parsed = nodeIcal.sync.parseICS(ics);
  const entries: PlanHistoryEntry[] = [];
  for (const comp of Object.values(parsed)) {
    if (!comp || comp.type !== 'VEVENT') continue;
    const cats = comp.categories ?? [];
    const interest = cats
      .find((c) => c.startsWith('interest:'))
      ?.slice('interest:'.length);
    const activity = cats
      .find((c) => c.startsWith('activity:'))
      ?.slice('activity:'.length);
    entries.push({
      date,
      interest,
      activityType: activity as ActivityType | undefined,
    });
  }
  return entries;
}
