import type { ExternalEvent } from "@pendi/types";
import ICAL from "ical.js";

/**
 * iCalendar (RFC 5545) → normalized `ExternalEvent[]`. In the engine rather than
 * the API because on-device file import must work with NO SERVER; pure, with the
 * document text supplied by the caller.
 *
 * **RECURRENCE MUST BE FULLY EXPANDED HERE, and this is the only place RRULE is
 * interpreted.** `ExternalEvent` has no `rrule` field on purpose: the engine's
 * `occursOn` (time.ts) understands only `FREQ=DAILY` and `FREQ=WEEKLY;BYDAY=…`
 * and SILENTLY RETURNS TRUE for everything else, so a real-world rule (MONTHLY,
 * INTERVAL, COUNT, UNTIL, BYMONTHDAY) reaching a consumer becomes a daily event.
 * Every occurrence also needs a distinct `uid`, since `(sourceId, uid)` is the
 * storage upsert key.
 */
export interface ParseIcsOptions {
  /** The `CalendarSource` these events belong to; stamped on every result. */
  sourceId: string;
  /** Expansion window (YYYY-MM-DD, inclusive). **An unbounded rule is infinite,
   *  so expansion is never attempted without a horizon.** */
  from: string;
  to: string;
  /**
   * IANA zone to resolve floating/zoned times into the local ISO strings
   * `ExternalEvent.start`/`end` carry. Defaults to the host zone when omitted.
   */
  timeZone?: string;
  /** Safety cap on emitted occurrences (a pathological rule can be enormous). */
  maxEvents?: number;
}

/** A hostile calendar must not turn one HTTP response into unbounded memory. */
const DEFAULT_MAX_EVENTS = 5_000;

const MAX_COMPONENTS = 20_000;

/** RecurExpansion steps PER SERIES. `FREQ=SECONDLY;INTERVAL=1` is ~31M
 *  occurrences a year, and expansion always iterates from the real DTSTART
 *  (re-anchoring at the window start would change a BYDAY-less WEEKLY's
 *  meaning), so an old high-frequency series burns steps before it arrives. */
const MAX_EXPANSION_STEPS = 100_000;

/**
 * RecurExpansion steps across the WHOLE document. **The per-series cap alone is
 * not a defence:** the emit budget only advances for occurrences inside the
 * window, so N series that all fall BEFORE it burn N × `MAX_EXPANSION_STEPS`
 * emitting nothing — hours of blocking CPU for a few kB of input. Exhausting
 * this returns what was found so far, so a hostile feed degrades to partial
 * results rather than wedging the poller.
 */
const MAX_TOTAL_EXPANSION_STEPS = 500_000;

const MAX_WINDOW_DAYS = 400;

const MAX_ALLDAY_SPAN_DAYS = 366;

/** A timed event with no DTEND and no DURATION is instantaneous (RFC 5545) and
 *  would render as nothing at all. Presentation only — the floor invents no
 *  information beyond "this is short". */
const ZERO_LENGTH_FLOOR_MIN = 30;

const MAX_TITLE_LEN = 500;
const MAX_LOCATION_LEN = 500;
const MAX_DESCRIPTION_LEN = 5_000;
/** The uid is half of the `external_event` record id; keep it bounded. */
const MAX_UID_LEN = 400;

const DAY_MS = 86_400_000;

type IcalTime = InstanceType<typeof ICAL.Time>;
type IcalComponent = InstanceType<typeof ICAL.Component>;
type IcalEvent = InstanceType<typeof ICAL.Event>;

/** Wall-clock pieces of an instant, already resolved into the target zone. */
interface Wall {
  /** YYYY-MM-DD */
  date: string;
  /** YYYY-MM-DDTHH:MM:SS — no zone suffix, matching the plan-block convention. */
  iso: string;
  /** Epoch ms of the underlying instant (for ordering/duration math). */
  ms: number;
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s);

function hostZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** `Intl` formatter rendering an instant as wall time in `zone`. **Build one per
 *  parse, never per occurrence** — it dominates the cost of expansion. */
function wallFormatter(zone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
}

function wallFromInstant(fmt: Intl.DateTimeFormat, ms: number): Wall {
  const parts = fmt.formatToParts(new Date(ms));
  const get = (t: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === t)?.value ?? "00";
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  // hourCycle h23 still emits "24" for midnight in some ICU builds.
  const rawHour = get("hour");
  const hour = rawHour === "24" ? "00" : rawHour;
  return {
    date,
    iso: `${date}T${hour}:${get("minute")}:${get("second")}`,
    ms,
  };
}

/** Wall time straight off an ICAL.Time's fields, no zone shift — RFC 5545 makes
 *  DATE values and floating DATE-TIMEs wall clock already. */
function wallFromFields(t: IcalTime): Wall {
  const date = `${pad(t.year, 4)}-${pad(t.month)}-${pad(t.day)}`;
  const iso = t.isDate
    ? `${date}T00:00:00`
    : `${date}T${pad(t.hour)}:${pad(t.minute)}:${pad(t.second)}`;
  return { date, iso, ms: Date.parse(`${iso}Z`) };
}

/** No usable zone, i.e. the time's fields ARE the wall clock. */
function isFloating(t: IcalTime): boolean {
  if (t.isDate) return true;
  const tzid = t.zone?.tzid;
  return !tzid || tzid === "floating";
}

function toWall(t: IcalTime, fmt: Intl.DateTimeFormat): Wall {
  if (isFloating(t)) return wallFromFields(t);
  const ms = t.toJSDate().getTime();
  if (!Number.isFinite(ms)) return wallFromFields(t);
  return wallFromInstant(fmt, ms);
}

/** Instant of an occurrence start, tolerating floating times. */
function instantOf(t: IcalTime): number {
  if (isFloating(t)) return wallFromFields(t).ms;
  const ms = t.toJSDate().getTime();
  return Number.isFinite(ms) ? ms : wallFromFields(t).ms;
}

/** Shift a YYYY-MM-DD by whole days without touching a local `Date`. */
function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

function isDateString(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/** One normalized occurrence before it is split/emitted. */
interface Occurrence {
  uid: string;
  title: string;
  start: Wall;
  end: Wall;
  allDay: boolean;
  location?: string;
  description?: string;
}

/*
 * NOTE ON TIMEZONES — nothing is registered into `ICAL.TimezoneService`, and
 * nothing should be. ical.js already resolves a TZID-bearing DTSTART against
 * the document's own VTIMEZONE via the parent VCALENDAR, so registration buys
 * nothing and costs two things: the service is an unevictable module-global map
 * over an unbounded VTIMEZONE list (stub zones from one upload stay for the
 * process's life), and it is cross-tenant state — one user's calendar declaring
 * `America/New_York` with a forged TZOFFSETTO would shift every later user's
 * events that reference that zone without shipping their own VTIMEZONE.
 *
 * An unresolvable TZID therefore falls through to floating, which `toWall` reads
 * as wall clock in the target zone: a bounded per-import inaccuracy rather than
 * a wrong answer imported from a stranger's file.
 */

function readText(
  comp: IcalComponent,
  name: string,
  max: number,
): string | undefined {
  try {
    const v = comp.getFirstPropertyValue(name);
    if (typeof v !== "string") return undefined;
    const trimmed = v.trim();
    return trimmed ? clip(trimmed, max) : undefined;
  } catch {
    return undefined;
  }
}

export function parseIcs(
  text: string,
  opts: ParseIcsOptions,
): Omit<ExternalEvent, "id">[] {
  const { sourceId } = opts;
  const maxEvents = Math.max(
    1,
    Math.min(opts.maxEvents ?? DEFAULT_MAX_EVENTS, DEFAULT_MAX_EVENTS * 10),
  );

  // A malformed window is a caller bug, not a calendar bug, so it throws.
  if (!isDateString(opts.from) || !isDateString(opts.to)) {
    throw new Error("parseIcs: from/to must be YYYY-MM-DD");
  }
  const from = opts.from;
  const to =
    Date.parse(`${opts.to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) >
    MAX_WINDOW_DAYS * DAY_MS
      ? addDays(from, MAX_WINDOW_DAYS)
      : opts.to;
  if (to < from) return [];

  let zone = opts.timeZone || hostZone();
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = wallFormatter(zone);
  } catch {
    // An unknown IANA id would throw on every occurrence; fall back rather than
    // fail the whole import over a stale profile zone.
    zone = hostZone();
    fmt = wallFormatter(zone);
  }

  // Coarse instant bounds for pruning. Padded on both sides because the exact
  // test is on the LOCAL date string, and a zone shift can move an occurrence
  // across a day boundary either way.
  const windowStartMs = Date.parse(`${from}T00:00:00Z`) - 2 * DAY_MS;
  const windowEndMs = Date.parse(`${to}T00:00:00Z`) + 3 * DAY_MS;

  // An unparseable DOCUMENT is a failed import the caller surfaces as the
  // source's sync error; only per-event damage is skipped silently.
  let root: IcalComponent;
  try {
    root = new ICAL.Component(ICAL.parse(text) as string[]);
  } catch (err) {
    throw new Error(
      `parseIcs: not a readable iCalendar document (${(err as Error).message})`,
    );
  }

  const vevents = root.getAllSubcomponents("vevent").slice(0, MAX_COMPONENTS);

  // An override with no master of its own UID is a legitimate standalone event
  // — some exporters emit only the moved instance — so it is promoted, not
  // dropped.
  const masters: IcalComponent[] = [];
  const overrides: IcalComponent[] = [];
  const masterUids = new Set<string>();
  for (const comp of vevents) {
    try {
      if (comp.getFirstPropertyValue("recurrence-id")) {
        overrides.push(comp);
      } else {
        masters.push(comp);
        const uid = comp.getFirstPropertyValue("uid");
        if (typeof uid === "string") masterUids.add(uid.trim());
      }
    } catch {
      // Unreadable property table — nothing to salvage from this component.
    }
  }
  const overridesByUid = new Map<string, IcalComponent[]>();
  for (const comp of overrides) {
    let uid: unknown;
    try {
      uid = comp.getFirstPropertyValue("uid");
    } catch {
      continue;
    }
    if (typeof uid !== "string") continue;
    const key = uid.trim();
    if (!masterUids.has(key)) {
      masters.push(comp); // orphan override → standalone event
      continue;
    }
    const list = overridesByUid.get(key);
    if (list) list.push(comp);
    else overridesByUid.set(key, [comp]);
  }

  const out: Omit<ExternalEvent, "id">[] = [];
  const seenUids = new Set<string>();

  /** Emit an occurrence, fanning a multi-day ALL-DAY span into one row per day
   *  so the `(user, date)` lookup — the only way anything reads these — finds it
   *  on every day it covers. A timed event crossing midnight stays one row, as a
   *  plan renders it. False means the emit budget is spent: stop. */
  const emit = (occ: Occurrence): boolean => {
    const days: { date: string; start: string; end: string }[] = [];
    if (occ.allDay) {
      // DTEND is EXCLUSIVE for DATE values (RFC 5545 §3.6.1), so the last
      // covered day is the day before it.
      const lastDay =
        occ.end.date > occ.start.date
          ? addDays(occ.end.date, -1)
          : occ.start.date;
      const span = Math.min(
        Math.round(
          (Date.parse(`${lastDay}T00:00:00Z`) -
            Date.parse(`${occ.start.date}T00:00:00Z`)) /
            DAY_MS,
        ) + 1,
        MAX_ALLDAY_SPAN_DAYS,
      );
      for (let i = 0; i < span; i++) {
        const d = addDays(occ.start.date, i);
        if (d < from || d > to) continue;
        days.push({ date: d, start: `${d}T00:00:00`, end: `${d}T23:59:59` });
      }
    } else {
      if (occ.start.date < from || occ.start.date > to) return true;
      days.push({
        date: occ.start.date,
        start: occ.start.iso,
        end: occ.end.iso,
      });
    }

    for (const day of days) {
      if (out.length >= maxEvents) return false;
      // `(sourceId, uid)` is the upsert key, so a collision would silently drop
      // an occurrence.
      let uid = clip(
        days.length > 1 ? `${occ.uid}#d${day.date}` : occ.uid,
        MAX_UID_LEN,
      );
      if (seenUids.has(uid)) {
        let n = 2;
        while (n < 1000 && seenUids.has(`${uid}~${n}`)) n++;
        uid = clip(`${uid}~${n}`, MAX_UID_LEN);
        if (seenUids.has(uid)) continue;
      }
      seenUids.add(uid);
      out.push({
        sourceId,
        uid,
        title: occ.title,
        start: day.start,
        end: day.end,
        allDay: occ.allDay,
        date: day.date,
        ...(occ.location ? { location: occ.location } : {}),
        ...(occ.description ? { description: occ.description } : {}),
      });
    }
    return true;
  };

  /** Turn one concrete (start, end, component) triple into an `Occurrence`. */
  const build = (
    comp: IcalComponent,
    baseUid: string,
    startT: IcalTime,
    endT: IcalTime | null,
    recurrenceKey: string | null,
  ): Occurrence | null => {
    // CANCELLED instances are still present in the feed; they are not real.
    const status = readText(comp, "status", 32);
    if (status?.toUpperCase() === "CANCELLED") return null;

    const allDay = !!startT.isDate;
    const start = toWall(startT, fmt);
    let end = endT ? toWall(endT, fmt) : start;
    if (!allDay && end.ms <= start.ms) {
      end = wallFromInstant(fmt, start.ms + ZERO_LENGTH_FLOOR_MIN * 60_000);
    }

    return {
      uid: recurrenceKey ? `${baseUid}#${recurrenceKey}` : baseUid,
      title: readText(comp, "summary", MAX_TITLE_LEN) ?? "Untitled event",
      start,
      end,
      allDay,
      location: readText(comp, "location", MAX_LOCATION_LEN),
      description: readText(comp, "description", MAX_DESCRIPTION_LEN),
    };
  };

  // Shared across every series — see MAX_TOTAL_EXPANSION_STEPS.
  let stepBudget = MAX_TOTAL_EXPANSION_STEPS;

  for (let i = 0; i < masters.length; i++) {
    if (out.length >= maxEvents || stepBudget <= 0) break;
    const comp = masters[i];
    try {
      const rawUid = comp.getFirstPropertyValue("uid");
      // `overridesByUid` is keyed by the UNTRUNCATED UID; clipping before the
      // lookup would stop a long UID ever finding its own overrides.
      const uidKey =
        typeof rawUid === "string" && rawUid.trim() ? rawUid.trim() : null;
      const baseUid = uidKey ? clip(uidKey, MAX_UID_LEN) : `_i${i}`;
      const seriesOverrides = uidKey ? (overridesByUid.get(uidKey) ?? []) : [];

      // **`exceptions` must be passed explicitly, even empty.** Left to itself
      // the constructor relates EVERY RECURRENCE-ID component in the document
      // to this master regardless of UID, keyed by recurrence-id timestamp
      // alone, so two unrelated daily series at the same time of day overwrite
      // each other. `strictExceptions` makes a UID mismatch throw instead.
      const event: IcalEvent = new ICAL.Event(comp, {
        strictExceptions: true,
        exceptions: [],
      });
      // One at a time, so a malformed override drops only itself.
      for (const ov of seriesOverrides) {
        try {
          event.relateException(ov);
        } catch {
          // Unrelatable exception — the master still expands fine.
        }
      }

      if (!event.startDate) continue; // no DTSTART: nothing to place

      if (!event.isRecurring()) {
        const occ = build(comp, baseUid, event.startDate, event.endDate, null);
        if (!occ) continue;
        if (occ.end.ms < windowStartMs || occ.start.ms > windowEndMs) continue;
        if (!emit(occ)) break;
        continue;
      }

      // How far past its start one occurrence of THIS series can reach, for
      // skipping pre-window occurrences without materializing them. **Only safe
      // with no RECURRENCE-ID overrides**, since an override can move an
      // instance to a start the master's slot does not predict.
      let cheapSkipSpanMs: number | null = null;
      if (!seriesOverrides.length) {
        let span = 0;
        try {
          span = (event.duration?.toSeconds() ?? 0) * 1000;
        } catch {
          span = 0;
        }
        cheapSkipSpanMs =
          Number.isFinite(span) && span >= 0
            ? Math.min(span, MAX_ALLDAY_SPAN_DAYS * DAY_MS)
            : null;
      }

      // RecurExpansion honours RRULE, RDATE and EXDATE.
      const iter = event.iterator();
      let steps = 0;
      let stop = false;
      while (
        steps++ < MAX_EXPANSION_STEPS &&
        stepBudget-- > 0 &&
        !iter.complete
      ) {
        const next: IcalTime | null = iter.next();
        if (!next) break;
        const nextMs = instantOf(next);
        if (nextMs > windowEndMs) break;
        // Without this prune, a decade of a MINUTELY rule costs a
        // `getOccurrenceDetails` and two `Intl.formatToParts` per discarded row.
        if (
          cheapSkipSpanMs !== null &&
          nextMs + cheapSkipSpanMs < windowStartMs
        )
          continue;

        // Swaps in the RECURRENCE-ID override when one exists, moved start/end
        // included.
        let details: {
          startDate: IcalTime;
          endDate: IcalTime;
          item: IcalEvent;
          recurrenceId: IcalTime;
        };
        try {
          details = event.getOccurrenceDetails(next);
        } catch {
          continue;
        }

        const occ = build(
          details.item.component,
          baseUid,
          details.startDate,
          details.endDate,
          details.recurrenceId.toString(),
        );
        if (!occ) continue;
        if (occ.end.ms < windowStartMs) continue;
        if (!emit(occ)) {
          stop = true;
          break;
        }
        if (out.length >= maxEvents) break;
      }
      if (stop) break;
    } catch {
      // One malformed VEVENT must never cost the user the whole import.
    }
  }

  return out;
}
