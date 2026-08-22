// Turning "tomorrow 9am" into an instant, deterministically.
//
// **No model runs here, and that is the point.** A misparsed reminder is not a
// bad answer on screen, it is a message that never arrives — so the grammar is
// small, total, and says no out loud. AI.md would allow a model to help FILL
// this field; it may never be the only thing that can read it.
//
// Three properties the whole file is built around:
//
// **Everything resolves in the PERSON's zone**, passed in rather than read off
// a clock here. A bot runs on a server somewhere, and "tomorrow 9am" in the
// host's zone is the right words and the wrong hour — for a reminder, the wrong
// day about a third of the time.
//
// **A refusal is a real answer.** Four of them, each with its own sentence,
// because "I didn't understand" and "that's already gone" send a person to two
// different fixes. The caller ECHOES the resolved instant back either way, so a
// parse that succeeded WRONGLY is visible before it costs a missed reminder.
//
// **Wall clock and instant are converted in exactly one place**,
// {@link toInstant}. Everything else works in local (date, minutes) pairs.
//
// What it refuses, deliberately: a slash-or-dot date (`8/20`, `20.8` — the two
// readings are five months apart); a bare number with no unit and no marker
// (`/remind water 9` — nine minutes, nine o'clock, or the ninth?); and vague
// words like "later" or "soon", which fall out as LEFTOVERS rather than needing
// a list — so a new vague phrase is refused without this file being taught it.

import { addDays, nowMinutes, offsetMinutesFor, today } from "../time";

/** Where the person is in their own calendar. **All three fields describe ONE
 *  moment** and are read together — the past check compares against `epochMs`
 *  while the echo is spelled from `date`, so a triple assembled from two clocks
 *  refuses times that have not happened yet. {@link nowFrom} is the only
 *  sanctioned way to build one from a `ZoneContext`. */
export interface WhenNow {
  /** Their local calendar day, `YYYY-MM-DD`. */
  date: string;
  /** Minutes since their local midnight. */
  minutes: number;
  /** The absolute instant those two describe. */
  epochMs: number;
  /** Their IANA zone. Undefined means falling back to UTC, exactly as
   *  `ZoneContext.timezone` does. */
  zone?: string;
}

/** Why a `when` was refused. Four rather than one, because they send a person
 *  to four different fixes. */
export type WhenRefusal =
  /** Nothing in it named a time. */
  | "unclear"
  /** A numeric date whose month cannot be known — `8/20`. */
  | "ambiguous-date"
  /** A specific moment that has already passed, with no natural next one. */
  | "past"
  /** Further out than this package is willing to hold a plan for. */
  | "too-far";

/** A parsed `when`: the instant to store, and the local reading to echo back. */
export type WhenParse =
  | {
      ok: true;
      /** UTC ISO — what `CreateReminderRequest.dueAt` wants. */
      instant: string;
      /** The local day it lands on, for the echo. */
      date: string;
      /** Minutes past local midnight, for the echo. */
      minutes: number;
    }
  | { ok: false; reason: WhenRefusal };

/** How far ahead a `when` may reach. Generous enough for a real plan and tight
 *  enough to catch a typo — and it bounds the ARITHMETIC, which matters more
 *  than it looks: an unbounded amount reaches `Infinity`, then an Invalid Date,
 *  whose ISO string throws. */
const MAX_AHEAD_DAYS = 730;

/** Minutes in a day, named because four separate things divide by it. */
const DAY_MINUTES = 1440;

/** The hour a day-only expression means. Morning is the reading that makes a
 *  reminder useful — it can still shape the day it is about — and the echo
 *  states it every time, so nobody infers it from behaviour. */
const DEFAULT_HOUR = 9;

/** What "tonight" means. Late enough to be the evening, early enough to still
 *  be a reminder rather than an alarm. */
const TONIGHT_HOUR = 20;

/** Words that carry no meaning of their own here and are stepped over.
 *
 *  **`next` is in this list on purpose.** "Next Friday" is genuinely ambiguous
 *  in English and the two readings are seven days apart; as filler it means the
 *  same as a bare "friday", which errs EARLY — a reminder somebody sees and
 *  reschedules, rather than one that never arrives in time. */
const FILLER = new Set([
  "at",
  "on",
  "this",
  "the",
  "of",
  "next",
  "and",
  "around",
  "about",
]);

/** Weekday words → the index `Date.prototype.getUTCDay()` uses (0 = Sunday). */
const WEEKDAYS = new Map<string, number>([
  ["sunday", 0],
  ["sun", 0],
  ["monday", 1],
  ["mon", 1],
  ["tuesday", 2],
  ["tues", 2],
  ["tue", 2],
  ["wednesday", 3],
  ["weds", 3],
  ["wed", 3],
  ["thursday", 4],
  ["thurs", 4],
  ["thur", 4],
  ["thu", 4],
  ["friday", 5],
  ["fri", 5],
  ["saturday", 6],
  ["sat", 6],
]);

/** Month words → a zero-based month index. The INPUT vocabulary, which is why
 *  it is not in copy.ts: this one has to accept "sept", and no reply should
 *  ever print it. */
const MONTHS = new Map<string, number>([
  ["january", 0],
  ["jan", 0],
  ["february", 1],
  ["feb", 1],
  ["march", 2],
  ["mar", 2],
  ["april", 3],
  ["apr", 3],
  ["may", 4],
  ["june", 5],
  ["jun", 5],
  ["july", 6],
  ["jul", 6],
  ["august", 7],
  ["aug", 7],
  ["september", 8],
  ["sept", 8],
  ["sep", 8],
  ["october", 9],
  ["oct", 9],
  ["november", 10],
  ["nov", 10],
  ["december", 11],
  ["dec", 11],
]);

/** How many minutes one unit of a duration is worth. */
const DURATION_UNITS: Record<string, number> = {
  m: 1,
  min: 1,
  mins: 1,
  minute: 1,
  minutes: 1,
  h: 60,
  hr: 60,
  hrs: 60,
  hour: 60,
  hours: 60,
  d: DAY_MINUTES,
  day: DAY_MINUTES,
  days: DAY_MINUTES,
  w: DAY_MINUTES * 7,
  wk: DAY_MINUTES * 7,
  wks: DAY_MINUTES * 7,
  week: DAY_MINUTES * 7,
  weeks: DAY_MINUTES * 7,
};

/**
 * `<amount><unit>` — the atom "in 1h30m" is two of.
 *
 * **The article branch REQUIRES trailing whitespace (`(an?)\s+`), and that is
 * load-bearing.** Share a separator with the digits branch and the word **and**
 * parses as an ATOM — `an?` takes the `an`, the unit alternation takes the `d`
 * as `days` — so "in 1 hour and 30 minutes" reads as 1530 minutes, invisible to
 * {@link parseDuration}'s gap check because "and" was not a gap.
 *
 * **The tail guard is a letter lookahead and NOT `\b`.** `\b` after the `h`
 * asks for a word boundary, and `h` followed by `3` is word-to-word, so "1h30m"
 * would be refused. What the unit needs is not to be the front of a longer word
 * ("5 dogs" must not read as five days). Longer spellings come first in the
 * alternation for the same reason, so `min` is never `m` plus a stray `in`.
 */
const DURATION_ATOM =
  /(?:(\d+(?:\.\d+)?)\s*|(an?)\s+)(minutes|minute|mins|min|m|hours|hour|hrs|hr|h|days|day|d|weeks|week|wks|wk|w)(?![a-z])/g;

/** Words that may sit BETWEEN two duration atoms and mean nothing. Only
 *  between: a leading one is refused, so "and 5 minutes" is not read as five
 *  minutes. {@link FILLER} is the absolute grammar's and does not serve
 *  here. */
const DURATION_JOINERS = new Set(["and", "&", "+"]);

/** A numeric date nobody can read unambiguously. Checked only against words the
 *  grammar could not account for, so a decimal duration ("in 1.5 hours") is
 *  parsed long before this is consulted. */
const AMBIGUOUS_DATE = /^\d{1,4}[/.]\d{1,2}(?:[/.]\d{1,4})?$/;

/** `2026-08-20`, the shape every Pendi date field already speaks. */
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `18:30` — a 24-hour clock, which is what a colon without am/pm means. */
const CLOCK_24 = /^(\d{1,2}):(\d{2})$/;

/** `9pm`, `9:30am`, and the same with a space before the meridiem. */
const CLOCK_12 = /^(\d{1,2})(?::(\d{2}))?(am|pm)$/;

/** The person's "now". **Every field comes off the one `ZoneContext`, including
 *  the instant** — there is no clock argument on purpose, because taking
 *  `epochMs` from anywhere else is how the three end up describing two moments
 *  and the past check refuses a time that is still ahead. `nowMin()` is
 *  undefined exactly when the zone is a guess, and `today()` is already UTC
 *  then, so the UTC fallback keeps the pair in one frame. */
export function nowFrom(zone: {
  timezone?: string;
  today(): string;
  nowMin(): number | undefined;
  nowMs(): number;
}): WhenNow {
  const epochMs = zone.nowMs();
  return {
    date: zone.today(),
    minutes: zone.nowMin() ?? nowMinutes("UTC", new Date(epochMs)) ?? 0,
    epochMs,
    ...(zone.timezone ? { zone: zone.timezone } : {}),
  };
}

/** Read a `when` expression. Two grammars, and **the order matters**: a
 *  duration is checked first because "in 1.5 hours" contains something the
 *  ambiguous-date rule would otherwise object to. */
export function parseWhen(input: string, now: WhenNow): WhenParse {
  const norm = input
    .toLowerCase()
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (norm === "") return { ok: false, reason: "unclear" };

  const relative = parseDuration(norm);
  if (relative !== null) return fromDuration(relative, now);

  return parseAbsolute(norm, now);
}

/** "in 20 minutes", "1h30m", "in an hour" — minutes, or null. Null rather than
 *  a refusal because failing here is how the absolute grammar gets its turn;
 *  only a duration that PARSES and is nonsensical is a refusal, and that is the
 *  caller's call. */
function parseDuration(norm: string): number | null {
  const rest = norm.replace(/^in\s+/, "");
  let total = 0;
  let atoms = 0;
  let cursor = 0;

  DURATION_ATOM.lastIndex = 0;
  for (const m of rest.matchAll(DURATION_ATOM)) {
    // What sits between two atoms may only be a connector: without this, "3
    // days after the thing" parses as three days and drops the half of the
    // sentence that made it wrong. Nothing may sit BEFORE the first atom, which
    // is why the joiner waits on `atoms > 0`.
    const gap = rest.slice(cursor, m.index).trim();
    if (gap !== "" && !(atoms > 0 && DURATION_JOINERS.has(gap))) return null;
    // Group 1 is the digits, group 2 the article — exactly one is present, and
    // an article is always one of whatever follows it.
    const amount = m[1] !== undefined ? Number(m[1]) : 1;
    if (!Number.isFinite(amount)) return null;
    total += amount * DURATION_UNITS[m[3]];
    atoms++;
    cursor = (m.index ?? 0) + m[0].length;
  }

  if (atoms === 0) return null;
  if (rest.slice(cursor).trim() !== "") return null;
  return total;
}

/** A duration, as an instant plus the local reading to echo. The local pair is
 *  derived FROM the instant, never by adding the same minutes to the local
 *  clock: across a daylight-saving change the two disagree by an hour, and "in
 *  twenty minutes" means twenty real minutes. */
function fromDuration(minutes: number, now: WhenNow): WhenParse {
  if (minutes > MAX_AHEAD_DAYS * DAY_MINUTES) {
    return { ok: false, reason: "too-far" };
  }
  // Rounded FIRST, then checked: testing the raw value lets "in 0.4 minutes"
  // through to round down to zero and store an instant equal to now — a
  // reminder already due by the time it is written.
  const whole = Math.round(minutes);
  if (whole <= 0) return { ok: false, reason: "unclear" };
  const at = new Date(now.epochMs + whole * 60_000);
  if (Number.isNaN(at.getTime())) return { ok: false, reason: "too-far" };
  return {
    ok: true,
    instant: at.toISOString(),
    date: today(now.zone, at),
    minutes: nowMinutes(now.zone, at) ?? nowMinutes("UTC", at) ?? 0,
  };
}

/** A day, once a word has named one. */
interface DaySpec {
  /** The local date that word points at, before the past check. */
  date: string;
  /** How far to jump when the resolved moment has already gone, or 0 where the
   *  expression names no repeat — what separates "friday" from "today". A
   *  weekday recurs; a date does not, so "2020-01-01" is simply gone. */
  repeatDays: number;
  /** The hour this word means when no clock was given. */
  defaultMinutes: number;
}

/** The absolute grammar: a day word, a clock, or both. **Leftovers are the
 *  refusal mechanism**, which is why this is a token loop rather than regexes
 *  over the whole string — a pattern that merely FINDS "friday" inside "some
 *  friday-ish afternoon maybe" would accept it. */
function parseAbsolute(norm: string, now: WhenNow): WhenParse {
  const tokens = norm.split(" ");
  const leftover: string[] = [];
  /** Bare numbers, held until the end — whether `9` is an hour depends on
   *  whether anything else in the sentence marked it as one. */
  const bare: number[] = [];
  let day: DaySpec | null = null;
  let minutes: number | null = null;
  let marked = false;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === "") continue;
    if (FILLER.has(t)) {
      // "at" is the marker that makes a bare number an hour. The other filler
      // words carry no such claim.
      if (t === "at") marked = true;
      continue;
    }

    // "aug 20" / "20 august", checked before the clock forms: a number beside a
    // month name is a date and never an hour.
    const month = MONTHS.get(t);
    if (month !== undefined) {
      const n = dayNumber(tokens[i + 1]);
      // Only consumed once it RESOLVES: "feb 31" names no day in any year, so
      // both tokens stay leftover and the whole thing is refused rather than
      // the month being swallowed and the parse limping on.
      //
      // Annotated, not inferred: this reads `day` and is assigned INTO `day`,
      // which is a circular inference `tsc` refuses (TS7022).
      const named: DaySpec | null =
        n !== null && day === null ? monthDay(month, n, now) : null;
      if (named) {
        day = named;
        i++;
        continue;
      }
      leftover.push(t);
      continue;
    }
    const asDayNumber = dayNumber(t);
    if (asDayNumber !== null) {
      const nextMonth = MONTHS.get(tokens[i + 1] ?? "");
      // Annotated for the same reason as above.
      const named: DaySpec | null =
        nextMonth !== undefined && day === null
          ? monthDay(nextMonth, asDayNumber, now)
          : null;
      if (named) {
        day = named;
        i++;
        continue;
      }
    }

    const named = namedDay(t, now);
    if (named) {
      // A second day word is a contradiction — "tomorrow friday" names two
      // different days, and we refuse rather than pick.
      if (day !== null) {
        leftover.push(t);
        continue;
      }
      day = named;
      marked = true;
      continue;
    }

    const iso = ISO_DATE.exec(t);
    if (iso && day === null && isRealDate(t)) {
      day = { date: t, repeatDays: 0, defaultMinutes: DEFAULT_HOUR * 60 };
      marked = true;
      continue;
    }

    const clock = clockMinutes(t, tokens[i + 1]);
    if (clock !== null && minutes === null) {
      minutes = clock.minutes;
      i += clock.consumed;
      continue;
    }

    // Held, because whether it is an hour depends on the rest.
    if (/^\d{1,2}$/.test(t)) {
      bare.push(Number(t));
      continue;
    }

    leftover.push(t);
  }

  // A held number becomes an hour only where something MARKED it as one — an
  // "at", or a day word beside it. Alone it stays a leftover, so "/remind water
  // 9" is refused rather than silently filed at nine o'clock.
  if (minutes === null && bare.length === 1 && (marked || day !== null)) {
    const h = bare[0];
    if (h >= 0 && h <= 23) minutes = h * 60;
    else leftover.push(String(h));
  } else {
    for (const n of bare) leftover.push(String(n));
  }

  if (leftover.some((t) => AMBIGUOUS_DATE.test(t))) {
    return { ok: false, reason: "ambiguous-date" };
  }
  if (leftover.length > 0) return { ok: false, reason: "unclear" };
  if (day === null && minutes === null) return { ok: false, reason: "unclear" };

  // A clock with no day is today's — and tomorrow's the moment today's has
  // gone, which is what "9am" typed at three in the afternoon means.
  const spec: DaySpec = day ?? {
    date: now.date,
    repeatDays: 1,
    defaultMinutes: DEFAULT_HOUR * 60,
  };
  const atMinutes = minutes ?? spec.defaultMinutes;

  // **The past check runs in INSTANT space, never on the wall clock.** A local
  // (date, minutes) pair is not a moment: on the autumn fall-back night one
  // wall clock names two instants, and comparing them accepts things already
  // past — 01:45 asked for at 01:30 during the SECOND pass of a repeated hour
  // is 45 minutes ago, and a wall-clock comparison calls it ahead.
  let date = spec.date;
  let instant = toInstant(date, atMinutes, now.zone);
  // Bounded: each case needs at most one jump, but a loop over a
  // caller-supplied date deserves a ceiling regardless.
  for (let guard = 0; guard < 8; guard++) {
    if (Date.parse(instant) > now.epochMs || spec.repeatDays === 0) break;
    date = addDays(date, spec.repeatDays);
    instant = toInstant(date, atMinutes, now.zone);
  }
  if (Date.parse(instant) <= now.epochMs) return { ok: false, reason: "past" };
  if (daysBetween(now.date, date) > MAX_AHEAD_DAYS) {
    return { ok: false, reason: "too-far" };
  }

  // **The echo is read back OFF the instant, never from what was asked for.**
  // On a spring-forward morning "02:30" names an hour that does not exist and
  // the conversion lands on 01:30, so echoing the request would promise a time
  // nothing will ever fire at.
  const local = localOf(instant, now.zone);
  return {
    ok: true,
    instant,
    date: local?.date ?? date,
    minutes: local?.minutes ?? atMinutes,
  };
}

/** `today` / `tonight` / `tomorrow` / a weekday, or null for anything else. */
function namedDay(token: string, now: WhenNow): DaySpec | null {
  if (token === "today") {
    return { date: now.date, repeatDays: 0, defaultMinutes: DEFAULT_HOUR * 60 };
  }
  if (token === "tonight") {
    return { date: now.date, repeatDays: 0, defaultMinutes: TONIGHT_HOUR * 60 };
  }
  if (token === "tomorrow" || token === "tmr" || token === "tmrw") {
    return {
      date: addDays(now.date, 1),
      repeatDays: 0,
      defaultMinutes: DEFAULT_HOUR * 60,
    };
  }
  const wd = WEEKDAYS.get(token);
  if (wd === undefined) return null;
  // The nearest match from today FORWARD, today included: on a Friday morning
  // "friday" means this morning's. The past check moves it a week where that
  // has already gone.
  const delta = (wd - weekdayOf(now.date) + 7) % 7;
  return {
    date: addDays(now.date, delta),
    repeatDays: 7,
    defaultMinutes: DEFAULT_HOUR * 60,
  };
}

/**
 * "aug 20" — the next time that month and day come round. The search walks
 * FORWARD rather than trying this year and next, so "feb 29" lands on the next
 * leap year rather than being refused three years in four.
 *
 * **Null is a real answer**, for "feb 31": no year has one, and returning a
 * nearby date files a reminder on a day nobody named — silently, because
 * `Date.UTC(2026, 1, 31)` is cheerfully the 3rd of March.
 */
function monthDay(
  month: number,
  dayOfMonth: number,
  now: WhenNow,
): DaySpec | null {
  const year = Number(now.date.slice(0, 4));
  // Comfortably past the horizon anything here accepts, and more than the four
  // a leap day ever needs.
  for (let i = 0; i <= 8; i++) {
    const iso = isoOf(year + i, month, dayOfMonth);
    if (iso !== null && iso >= now.date) {
      return { date: iso, repeatDays: 0, defaultMinutes: DEFAULT_HOUR * 60 };
    }
  }
  return null;
}

/** `YYYY-MM-DD` for a Y/M/D that really exists — null for 31 February, which is
 *  what stops it silently becoming the 3rd of March. */
function isoOf(year: number, month: number, dayOfMonth: number): string | null {
  const d = new Date(Date.UTC(year, month, dayOfMonth));
  if (d.getUTCMonth() !== month || d.getUTCDate() !== dayOfMonth) return null;
  return d.toISOString().slice(0, 10);
}

/** An ISO date naming a day that EXISTS — `2026-02-31` parses as a shape and is
 *  not a date. */
function isRealDate(iso: string): boolean {
  const m = ISO_DATE.exec(iso);
  if (!m) return false;
  return isoOf(Number(m[1]), Number(m[2]) - 1, Number(m[3])) === iso;
}

function dayNumber(token: string | undefined): number | null {
  if (!token || !/^\d{1,2}$/.test(token)) return null;
  const n = Number(token);
  return n >= 1 && n <= 31 ? n : null;
}

/** A clock, and how many EXTRA tokens it ate. `noon` and `midnight` are here
 *  rather than among the day words because they say an hour and nothing about
 *  which day. */
function clockMinutes(
  token: string,
  next: string | undefined,
): { minutes: number; consumed: number } | null {
  if (token === "noon") return { minutes: 12 * 60, consumed: 0 };
  if (token === "midnight") return { minutes: 0, consumed: 0 };

  const c24 = CLOCK_24.exec(token);
  if (c24) {
    const h = Number(c24[1]);
    const m = Number(c24[2]);
    if (h <= 23 && m <= 59) return { minutes: h * 60 + m, consumed: 0 };
    return null;
  }

  const c12 = CLOCK_12.exec(token);
  if (c12) {
    const m = twelveHour(Number(c12[1]), Number(c12[2] ?? 0), c12[3]);
    return m === null ? null : { minutes: m, consumed: 0 };
  }

  // "9 pm" and "9:30 pm" — the meridiem arrived as its own token.
  if (next === "am" || next === "pm") {
    const split = /^(\d{1,2})(?::(\d{2}))?$/.exec(token);
    if (split) {
      const m = twelveHour(Number(split[1]), Number(split[2] ?? 0), next);
      if (m !== null) return { minutes: m, consumed: 1 };
    }
  }
  return null;
}

/** A 12-hour clock in minutes past midnight. 12am is 00:00 and 12pm is 12:00 —
 *  the one pair the arithmetic gets backwards if written naively. */
function twelveHour(
  hour: number,
  minute: number,
  meridiem: string,
): number | null {
  if (hour < 1 || hour > 12 || minute > 59) return null;
  const base = hour === 12 ? 0 : hour;
  return (meridiem === "pm" ? base + 12 : base) * 60 + minute;
}

/** 0 = Sunday, matching {@link WEEKDAYS}. */
function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** Whole days from one `YYYY-MM-DD` to another. Both ends are read as UTC
 *  midnight, so no local offset can shift the count. */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / (DAY_MINUTES * 60_000));
}

/**
 * A local wall clock, as the instant it names in a zone.
 *
 * **The two-pass offset is the daylight-saving fix, not belt and braces.** The
 * offset a zone is on depends on the instant, which is what we are computing —
 * so the first pass gets close and the second re-asks at that answer. Across a
 * spring-forward boundary the two differ by an hour.
 *
 * A zone of `undefined` means UTC, as `ZoneContext` already means by it.
 */
export function toInstant(
  date: string,
  minutes: number,
  zone: string | undefined,
): string {
  const [y, m, d] = date.split("-").map(Number);
  const naive = Date.UTC(y, m - 1, d) + minutes * 60_000;
  if (!zone) return new Date(naive).toISOString();
  const first = offsetMinutesFor(zone, new Date(naive));
  let guess = naive + first * 60_000;
  const second = offsetMinutesFor(zone, new Date(guess));
  if (second !== first) guess = naive + second * 60_000;
  return new Date(guess).toISOString();
}

/** An instant, read back as the person's own local day and clock — the inverse
 *  of {@link toInstant}. A `dueAt` or `releaseAt` is stored in UTC, so every
 *  surface that PRINTS one converts or shows the right moment as the wrong
 *  number. Null for a string that is not a date. */
export function localOf(
  iso: string,
  zone: string | undefined,
): { date: string; minutes: number } | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return {
    date: today(zone, at),
    minutes: nowMinutes(zone, at) ?? nowMinutes("UTC", at) ?? 0,
  };
}

/** `HH:MM` for minutes past midnight — the clock half of an echo, and the shape
 *  `ClockTime` wants when a hangout is being proposed. */
export function clockOf(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
