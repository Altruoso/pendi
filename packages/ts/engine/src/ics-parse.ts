import type { ExternalEvent } from "@pendi/types";
import ICAL from "ical.js";

/**
 * iCalendar (RFC 5545) → normalized `ExternalEvent[]`.
 *
 * Lives in `@pendi/engine`, not the API, because local/on-device file import
 * must work with NO SERVER: the same parser runs in the API for a polled
 * subscription URL and in the native app for a user-picked `.ics` file. Pure —
 * no I/O, no fetching; the caller supplies the document text.
 *
 * RECURRENCE MUST BE FULLY EXPANDED HERE. `ExternalEvent` has no `rrule` field
 * on purpose: the engine's own `occursOn` (time.ts) understands only
 * `FREQ=DAILY` and `FREQ=WEEKLY;BYDAY=…` and SILENTLY RETURNS TRUE for anything
 * else, so passing a real-world rule (MONTHLY, INTERVAL, COUNT, UNTIL,
 * BYMONTHDAY) downstream would explode it into a daily event. This function is
 * the ONLY place RRULE is interpreted; every consumer sees concrete
 * occurrences. Use ical.js's `RecurExpansion` rather than hand-rolling it, and
 * honour EXDATE plus `RECURRENCE-ID` overrides.
 *
 * Each expanded occurrence needs a per-occurrence-distinct `uid` (the storage
 * upsert key is `(sourceId, uid)`) — e.g. `⟨VEVENT UID⟩#⟨occurrence start⟩`.
 */
export interface ParseIcsOptions {
  /** The `CalendarSource` these events belong to; stamped on every result. */
  sourceId: string;
  /**
   * Expansion window (YYYY-MM-DD, inclusive). An unbounded rule is infinite, so
   * expansion MUST be bounded — never expand without a horizon.
   */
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

/** Default emitted-occurrence ceiling. A hostile calendar must not be able to
 *  turn one HTTP response into unbounded memory. */
const DEFAULT_MAX_EVENTS = 5_000;

/** Hard ceiling on how many raw VEVENT components we will even look at. */
const MAX_COMPONENTS = 20_000;

/**
 * Ceiling on RecurExpansion steps PER SERIES. A rule like
 * `FREQ=SECONDLY;INTERVAL=1` yields ~31M occurrences a year, and we always
 * iterate from the real DTSTART (re-anchoring the expansion at the window start
 * would change the rule's meaning for e.g. a BYDAY-less WEEKLY), so an old
 * high-frequency series can burn many steps before it reaches the window. This
 * bounds that walk regardless.
 */
const MAX_EXPANSION_STEPS = 100_000;

/**
 * Ceiling on RecurExpansion steps across the WHOLE document.
 *
 * The per-series cap alone is not a defence: `out.length` only advances for
 * occurrences that land inside the window, so a document of N series whose
 * occurrences all fall *before* the window burns N × `MAX_EXPANSION_STEPS`
 * while emitting nothing, and the emit-budget break never fires. 20k components
 * × 100k steps is hours of blocking CPU for a few kB of input. This budget is
 * shared by every series, so total work is bounded by the document, not by the
 * component count. Exhausting it returns what was found so far — a hostile
 * feed degrades to partial results rather than wedging the poller.
 */
const MAX_TOTAL_EXPANSION_STEPS = 500_000;

/** Longest window we will expand, whatever the caller asks for. */
const MAX_WINDOW_DAYS = 400;

/** Longest all-day span we will fan out into per-day rows. */
const MAX_ALLDAY_SPAN_DAYS = 366;

/**
 * A timed event with no DTEND and no DURATION is instantaneous per RFC 5545.
 * Zero-length renders as nothing at all, so we give it a floor purely so the
 * user can see it. Presentation only — it invents no information the calendar
 * did not have beyond "this is short".
 */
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

/** Resolve the host zone; used when the caller names none (or names a bad one). */
function hostZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** `Intl` formatter that renders an instant as wall time in `zone`. Built once
 *  per parse — constructing one per occurrence is the single most expensive
 *  thing this function could do. */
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

/** Wall time straight off an ICAL.Time's own fields, no zone shift. Used for
 *  DATE values and floating (zone-less) DATE-TIMEs, both of which RFC 5545
 *  defines as wall clock already. */
function wallFromFields(t: IcalTime): Wall {
  const date = `${pad(t.year, 4)}-${pad(t.month)}-${pad(t.day)}`;
  const iso = t.isDate
    ? `${date}T00:00:00`
    : `${date}T${pad(t.hour)}:${pad(t.minute)}:${pad(t.second)}`;
  return { date, iso, ms: Date.parse(`${iso}Z`) };
}

/** True when the time carries no usable zone, i.e. its fields ARE the wall clock. */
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
 * NOTE ON TIMEZONES — deliberately nothing is registered globally.
 *
 * A document's own VTIMEZONE blocks already resolve without our help: ical.js
 * resolves a TZID-bearing DTSTART through `prop.parent.getTimeZoneByID(...)`,
 * which walks up to the VCALENDAR and finds the in-document definition, and
 * only falls back to the process-global `ICAL.TimezoneService` when the
 * document defines no such zone.
 *
 * So registering into `TimezoneService` buys nothing and costs two things.
 * (1) It is a module-global map with no eviction, and the VTIMEZONE list is
 * unbounded — a 5 MB upload of ~45-byte stub VTIMEZONEs permanently adds ~100k
 * zone objects to the process, and every later import adds more, until the API
 * OOMs. (2) It is cross-tenant state: nothing pre-seeds the IANA zones, so a
 * "only register what nobody registered yet" guard does not protect real zone
 * ids — it just makes the FIRST definition sticky. One user importing a
 * calendar that declares `America/New_York` with a forged `TZOFFSETTO` would
 * then shift every later user's events that reference that zone without
 * shipping their own VTIMEZONE (exactly the non-compliant case a fallback is
 * supposed to serve).
 *
 * A TZID we cannot resolve from the document falls through to floating, which
 * `toWall` reads as wall clock in the target zone. That is a bounded, per-import
 * inaccuracy — never a wrong answer imported from a stranger's file.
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

  // ── Window ────────────────────────────────────────────────────────────────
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

  // Coarse instant bounds for pruning the expansion. Padded two days on each
  // side because the exact test is on the *local* date string, and a zone shift
  // can move an occurrence across a day boundary either way.
  const windowStartMs = Date.parse(`${from}T00:00:00Z`) - 2 * DAY_MS;
  const windowEndMs = Date.parse(`${to}T00:00:00Z`) + 3 * DAY_MS;

  // ── Parse ─────────────────────────────────────────────────────────────────
  // A document we cannot parse at all IS a failed import — the caller surfaces
  // it as the source's sync error. Only per-event damage is skipped silently.
  let root: IcalComponent;
  try {
    root = new ICAL.Component(ICAL.parse(text) as string[]);
  } catch (err) {
    throw new Error(
      `parseIcs: not a readable iCalendar document (${(err as Error).message})`,
    );
  }

  const vevents = root.getAllSubcomponents("vevent").slice(0, MAX_COMPONENTS);

  // Split masters from RECURRENCE-ID overrides. An override with no master of
  // its own UID is a legitimate standalone event (some exporters emit only the
  // moved instance), so it is promoted rather than dropped.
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

  // ── Expand ────────────────────────────────────────────────────────────────
  const out: Omit<ExternalEvent, "id">[] = [];
  const seenUids = new Set<string>();

  /** Emit an occurrence, fanning a multi-day all-day span into one row per day
   *  so the `(user, date)` lookup — the ONLY way anything reads these — finds it
   *  on every day it covers. A timed event that crosses midnight stays one row,
   *  matching how a plan renders a single block.
   *
   *  Returns false when the emit budget is spent and the caller should stop. */
  const emit = (occ: Occurrence): boolean => {
    const days: { date: string; start: string; end: string }[] = [];
    if (occ.allDay) {
      // DTEND is EXCLUSIVE for DATE values, so the last covered day is the day
      // before it; a same-day/absent end collapses to a single day.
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
      // `(sourceId, uid)` is the upsert key; a collision would silently drop an
      // occurrence, so disambiguate rather than overwrite.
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
      // `overridesByUid` is keyed by the untruncated UID, so look up with that
      // and only clip for the uid we emit — otherwise a UID longer than
      // MAX_UID_LEN would never find its own overrides.
      const uidKey =
        typeof rawUid === "string" && rawUid.trim() ? rawUid.trim() : null;
      const baseUid = uidKey ? clip(uidKey, MAX_UID_LEN) : `_i${i}`;
      const seriesOverrides = uidKey ? (overridesByUid.get(uidKey) ?? []) : [];

      // `exceptions` MUST be passed explicitly (even when empty). Left to its
      // own devices the constructor relates EVERY RECURRENCE-ID component in
      // the document to this master regardless of UID, and `exceptions` is
      // keyed by recurrence-id timestamp alone — so two unrelated daily series
      // at the same time of day would overwrite each other's occurrences.
      // `strictExceptions` additionally makes a UID mismatch throw rather than
      // silently corrupt.
      const event: IcalEvent = new ICAL.Event(comp, {
        strictExceptions: true,
        exceptions: [],
      });
      // Related one at a time so a single malformed override (bad
      // RECURRENCE-ID, mismatched UID) drops only itself, not the series.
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

      // How far past its start one occurrence of THIS series can reach, used to
      // skip pre-window occurrences without paying for full materialization.
      // Only safe when the series has no RECURRENCE-ID overrides, since an
      // override may move an instance to a start the master's slot doesn't
      // predict; with overrides present we fall back to materializing each one.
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

      // Recurring: RecurExpansion honours RRULE, RDATE and EXDATE for us.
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
        // Cheap pre-window prune. Without it, walking a decade of a MINUTELY
        // rule up to the window costs a `getOccurrenceDetails` + two
        // `Intl.formatToParts` per step for a row that is then discarded.
        if (
          cheapSkipSpanMs !== null &&
          nextMs + cheapSkipSpanMs < windowStartMs
        )
          continue;

        // `getOccurrenceDetails` swaps in the RECURRENCE-ID override when one
        // exists, including a moved start/end.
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
