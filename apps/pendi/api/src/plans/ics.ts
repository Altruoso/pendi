import ICAL from 'ical.js';
import type {
  ScheduleVersion,
  DayOverride,
  GeneratedDayPlan,
  RecurringBlock,
} from '@pendi/types';

/**
 * iCalendar (RFC 5545) at the edge — rendered from the typed schedule/overrides,
 * never the canonical store. `scheduleToICS` emits the real recurring calendar
 * (master VEVENTs with RRULE + RECURRENCE-ID/EXDATE overrides) for subscription;
 * `dayToICS` emits a single expanded day. Built with `ical.js`.
 */

const PRODID = '-//Pendi//Day Plan//EN';
const uidOf = (blockUid: string) => `${blockUid}@pendi.app`;
const localTime = (iso: string) =>
  ICAL.Time.fromString(iso.replace(/Z$/, '').slice(0, 19), undefined);
const atLocal = (date: string, hhmm: string) =>
  ICAL.Time.fromString(`${date}T${hhmm}:00`, undefined);

function newCalendar(name: string): InstanceType<typeof ICAL.Component> {
  const cal = new ICAL.Component(['vcalendar', [], []]);
  cal.updatePropertyWithValue('prodid', PRODID);
  cal.updatePropertyWithValue('version', '2.0');
  cal.updatePropertyWithValue('calscale', 'GREGORIAN');
  cal.updatePropertyWithValue('x-wr-calname', name);
  return cal;
}

/** A recurring master VEVENT for one block, anchored on `anchorDate`. */
function masterEvent(block: RecurringBlock, anchorDate: string) {
  const ve = new ICAL.Component('vevent');
  ve.updatePropertyWithValue('uid', uidOf(block.uid));
  ve.updatePropertyWithValue('dtstart', atLocal(anchorDate, block.startLocal));
  ve.updatePropertyWithValue('duration', `PT${block.durationMin}M`);
  ve.updatePropertyWithValue('summary', block.title);
  if (block.recommendation)
    ve.updatePropertyWithValue('description', block.recommendation);
  ve.updatePropertyWithValue('rrule', ICAL.Recur.fromString(block.rrule));
  ve.updatePropertyWithValue('categories', block.kind);
  return ve;
}

/**
 * The user's standing schedule as a subscribable recurring calendar: one master
 * VEVENT per block, with each override applied as an EXDATE (skip), a
 * RECURRENCE-ID override (modify), or a standalone event (add).
 */
export function scheduleToICS(
  schedule: ScheduleVersion,
  overrides: DayOverride[] = [],
  calName = 'Pendi',
): string {
  const cal = newCalendar(calName);
  const byUid = new Map(schedule.blocks.map((b) => [b.uid, b]));
  const masters = new Map<string, InstanceType<typeof ICAL.Component>>();

  for (const block of schedule.blocks) {
    const ve = masterEvent(block, schedule.validFrom);
    masters.set(block.uid, ve);
    cal.addSubcomponent(ve);
  }

  for (const o of overrides) {
    const block = byUid.get(o.uid);
    if (o.op === 'exclude' && block) {
      masters
        .get(o.uid)
        ?.addPropertyWithValue('exdate', atLocal(o.date, block.startLocal));
    } else if (o.op === 'modify' && block) {
      const ov = new ICAL.Component('vevent');
      ov.updatePropertyWithValue('uid', uidOf(block.uid));
      ov.updatePropertyWithValue(
        'recurrence-id',
        atLocal(o.date, block.startLocal),
      );
      ov.updatePropertyWithValue(
        'dtstart',
        atLocal(o.date, o.patch?.startLocal ?? block.startLocal),
      );
      ov.updatePropertyWithValue(
        'duration',
        `PT${o.patch?.durationMin ?? block.durationMin}M`,
      );
      ov.updatePropertyWithValue('summary', o.patch?.title ?? block.title);
      const desc = o.patch?.recommendation ?? block.recommendation;
      if (desc) ov.updatePropertyWithValue('description', desc);
      cal.addSubcomponent(ov);
    } else if (o.op === 'add') {
      const ev = new ICAL.Component('vevent');
      ev.updatePropertyWithValue('uid', `${o.uid}-${o.date}@pendi.app`);
      ev.updatePropertyWithValue(
        'dtstart',
        atLocal(o.date, o.patch?.startLocal ?? '12:00'),
      );
      ev.updatePropertyWithValue(
        'duration',
        `PT${o.patch?.durationMin ?? 45}M`,
      );
      ev.updatePropertyWithValue('summary', o.patch?.title ?? 'Personal time');
      if (o.patch?.recommendation)
        ev.updatePropertyWithValue('description', o.patch.recommendation);
      cal.addSubcomponent(ev);
    }
  }

  return cal.toString();
}

/** A single expanded day as plain (non-recurring) events. */
export function dayToICS(plan: GeneratedDayPlan): string {
  const cal = newCalendar(`Pendi — ${plan.date}`);
  for (const b of plan.blocks) {
    const ve = new ICAL.Component('vevent');
    ve.updatePropertyWithValue('uid', `${b.id}@pendi.app`);
    ve.updatePropertyWithValue('dtstart', localTime(b.start));
    ve.updatePropertyWithValue('dtend', localTime(b.end));
    ve.updatePropertyWithValue('summary', b.title);
    if (b.recommendation)
      ve.updatePropertyWithValue('description', b.recommendation);
    ve.updatePropertyWithValue('categories', b.kind);
    cal.addSubcomponent(ve);
  }
  return cal.toString();
}
