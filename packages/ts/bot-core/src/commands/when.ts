// Turning "tomorrow 9am" into an instant, deterministically.
//
// **No model runs here, and that is the point.** A reminder is the one feature
// where being confidently wrong is worse than refusing: a misparse is not a bad
// answer on screen, it is a message that never arrives. AI.md's rule — AI is an
// accelerator, never the door — would allow a model to help fill this field, but
// it must never be the only thing that can read it. So the grammar below is
// small, total, and says no out loud.
//
// Three properties the whole file is built around:
//
// **Everything resolves in the PERSON's zone.** The caller passes their local
// calendar day, their minutes past local midnight, and the instant those two
// name (all three of which `ZoneContext` computes) rather than this file
// reaching for a clock. A bot runs on a server somewhere; "tomorrow 9am"
// computed in the host's zone is the right words and the wrong hour, which for
// a reminder is the wrong day roughly a third of the time.
//
// **A refusal is a real answer.** `parseWhen` never guesses. Four refusals, each
// with its own sentence, because "I didn't understand" and "that's already gone"
// send a person to two different fixes. The caller ECHOES the resolved instant
// back either way, so a parse that succeeded wrongly is visible before it costs
// somebody a missed reminder rather than after.
//
// **Local wall clock and instants are converted in exactly one place.**
// {@link toInstant} is it. Everything else in this file works in local
// (date, minutes) pairs, where "is this in the past" is a string-and-number
// comparison with no timezone in it at all.
//
// ── What it refuses, deliberately ───────────────────────────────────────────
//
// - **`8/20`, `20.8`, `08-20-2026`** — a slash or dot date. There is no way to
//   know which number is the month, and the two readings are five months apart.
//   `ambiguous-date` names the forms that do work rather than picking one.
// - **A bare number with no unit and no marker** (`/remind water 9`). Nine
//   minutes, nine o'clock, or the ninth? Marked by `at`, or standing beside a
//   day, it is an hour; alone it is nothing anybody can be sure of.
// - **`later`, `soon`, `next week`, `sometime`** — these fall out of the grammar
//   as leftover words rather than needing a list, which is the useful direction:
//   anything the tokens below do not account for is refused, so a new vague
//   phrase is refused without this file being taught about it.

import { addDays, nowMinutes, offsetMinutesFor, today } from "../time";

/**
 * Where the person is in their own calendar, when they typed this.
 *
 * All three describe ONE moment and the caller reads them together — the
 * past-check compares an instant against `epochMs` while the echo is spelled
 * from `date`, so a triple assembled from two clocks refuses times that have
 * not happened yet. {@link nowFrom} is the only sanctioned way to build it from
 * a `ZoneContext`, and it reads all three off that one object for exactly that
 * reason. Tests construct it directly, which is what makes every case below
 * deterministic without freezing a clock.
 */
export interface WhenNow {
  /** Their local calendar day, `YYYY-MM-DD`. */
  date: string;
  /** Minutes since their local midnight. */
  minutes: number;
  /** The absolute instant those two describe. */
  epochMs: number;
  /** Their IANA zone. Undefined means we are falling back to UTC, exactly as
   *  `ZoneContext.timezone` does. */
  zone?: string;
}

/**
 * Why a `when` was refused.
 *
 * Four, not one, because they send a person to four different fixes and a
 * single "I didn't get that" would make the two interesting ones invisible.
 */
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

/**
 * How far ahead a `when` may reach — two years.
 *
 * Generous enough for a real plan and tight enough to catch a typo: `in 9999
 * weeks` is a slip, not a reminder, and storing it silently means a row that
 * outlives the product. It also bounds the arithmetic, which matters more than
 * it looks — an unbounded amount reaches `Infinity` and then an Invalid Date,
 * and an Invalid Date's ISO string throws.
 */
const MAX_AHEAD_DAYS = 730;

/** Minutes in a day, named because four separate things divide by it. */
const DAY_MINUTES = 1440;

/**
 * The hour a day-only expression means.
 *
 * "Remind me Friday" has to mean SOME time on Friday, and morning is the
 * reading that makes a reminder useful — a nine o'clock nudge can still shape
 * the day it is about. It is stated in the echo every time, so nobody has to
 * infer it from behaviour.
 */
const DEFAULT_HOUR = 9;

/** What "tonight" means. Late enough to be the evening, early enough to still
 *  be a reminder rather than an alarm. */
const TONIGHT_HOUR = 20;

/** Words that carry no meaning of their own here and are simply stepped over.
 *
 *  **`next` is in this list on purpose.** "Next Friday" is genuinely ambiguous
 *  in English — the coming Friday, or the one in the following week — and the
 *  two readings are seven days apart. Treating it as filler makes it mean the
 *  same as a bare "friday" (the next Friday there is), which is the reading
 *  that cannot be off by a week in the direction that matters: too early is a
 *  reminder somebody sees and reschedules, too late is one that never arrives
 *  in time. The echo says which date it chose. */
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

/**
 * Month words → a zero-based month index.
 *
 * The INPUT vocabulary, which is why it lives here rather than in copy.ts: these
 * are words a person types, not words the bot says. The month names the bot
 * prints back are `copy.when.moment`'s, and the two tables are allowed to differ
 * — this one has to accept "sept", and no reply should ever print it.
 */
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

/** How many minutes one unit of a duration is worth. Longer spellings come
 *  first in the pattern below, so `min` never matches as `m` plus leftovers. */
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
 * **The two amount branches take different separators, and that is a bug fix
 * rather than tidiness.** Written as one branch (`(\d+|an?)\s*`), the word
 * **and** parses as an ATOM: `an?` takes the `an`, `\s*` matches nothing, and
 * the unit alternation takes the trailing `d` as `days`. So "in 1 hour and 30
 * minutes" read as 1530 minutes — the next day — and the inter-atom gap check
 * could not see it, because "and" was not a gap, it was an atom. Requiring
 * whitespace after an article (`(an?)\s+`) makes "and" unmatchable, and the
 * connector is then handled where it belongs, as a permitted gap in
 * {@link parseDuration}.
 *
 * **The tail guard is a letter lookahead and NOT `\b`**, which is the
 * difference between reading "1h30m" and refusing it: `\b` after the `h` asks
 * for a word boundary, and `h` followed by `3` is word-to-word, so there is
 * none. What the unit actually needs is to not be the front of a longer word —
 * so that "5 dogs" does not read as five days with "ogs" left over — and that
 * is a letter lookahead. Longer spellings come first in the alternation for the
 * same reason, so `min` is never read as `m` plus a stray `in`.
 */
const DURATION_ATOM =
  /(?:(\d+(?:\.\d+)?)\s*|(an?)\s+)(minutes|minute|mins|min|m|hours|hour|hrs|hr|h|days|day|d|weeks|week|wks|wk|w)(?![a-z])/g;

/**
 * Words that may sit BETWEEN two duration atoms and mean nothing.
 *
 * Only between: a leading one is refused, so "and 5 minutes" is not silently
 * read as five minutes. {@link FILLER} cannot serve here — it is consulted only
 * by the absolute grammar, which is exactly how the connector went unhandled in
 * the duration one while appearing to have been thought about.
 */
const DURATION_JOINERS = new Set(["and", "&", "+"]);

/** A numeric date nobody can read unambiguously — `8/20`, `20.8.2026`. Checked
 *  only against words the grammar could not otherwise account for, so a decimal
 *  duration ("in 1.5 hours") is long since parsed before this is consulted. */
const AMBIGUOUS_DATE = /^\d{1,4}[/.]\d{1,2}(?:[/.]\d{1,4})?$/;

/** `2026-08-20`, the shape every Pendi date field already speaks. */
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `18:30` — a 24-hour clock, which is what a colon without am/pm means. */
const CLOCK_24 = /^(\d{1,2}):(\d{2})$/;

/** `9pm`, `9:30am`, and the same with a space before the meridiem. */
const CLOCK_12 = /^(\d{1,2})(?::(\d{2}))?(am|pm)$/;

/** The person's "now", in the frame this file resolves against.
 *
 *  **Every field comes off the `ZoneContext`, including the instant.** There is
 *  no clock argument on purpose: taking `epochMs` from anywhere else is how the
 *  three fields end up describing two different moments, and the past-check
 *  below then refuses a time the day-and-minute pair says is still ahead.
 *
 *  `nowMin()` is undefined exactly when the zone is a guess, and `today()` is
 *  already UTC in that case — so falling back to UTC minutes, read off that
 *  same instant, keeps the pair describing one moment rather than mixing two
 *  frames. */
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

/**
 * Read a `when` expression.
 *
 * Two grammars, tried in order, and the order matters: a duration is checked
 * first because "in 1.5 hours" contains something the ambiguous-date rule would
 * otherwise object to. Anything a duration cannot consume falls through to the
 * absolute grammar, and anything THAT cannot account for is refused.
 */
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

/**
 * "in 20 minutes", "1h30m", "in an hour" — minutes, or null if this is not a
 * duration at all.
 *
 * Null rather than a refusal because failing here is not a failure: it is how
 * the absolute grammar gets its turn. Only a duration that PARSES and is
 * nonsensical (zero, or past the horizon) is a refusal, and that is decided by
 * the caller.
 */
function parseDuration(norm: string): number | null {
  const rest = norm.replace(/^in\s+/, "");
  let total = 0;
  let atoms = 0;
  let cursor = 0;

  DURATION_ATOM.lastIndex = 0;
  for (const m of rest.matchAll(DURATION_ATOM)) {
    // What sits between two atoms may only be a connector. Without this check,
    // "3 days after the thing" would parse as three days and quietly drop the
    // half of the sentence that made it wrong.
    //
    // Nothing may sit BEFORE the first atom, which is why the joiner is allowed
    // only once something has already been counted: otherwise "and 5 minutes"
    // reads as five minutes, inventing a duration out of a fragment.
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

/** A duration, as an instant plus the local reading to echo.
 *
 *  The local pair is derived FROM the instant rather than by adding the same
 *  minutes to the local clock. Across a daylight-saving change the two disagree
 *  by an hour, and the instant is the half that has to be right — "in twenty
 *  minutes" means twenty real minutes, whatever the wall clock does in between. */
function fromDuration(minutes: number, now: WhenNow): WhenParse {
  if (minutes > MAX_AHEAD_DAYS * DAY_MINUTES) {
    return { ok: false, reason: "too-far" };
  }
  // Rounded FIRST, then checked. Testing the raw value would let "in 0.4
  // minutes" through to round down to zero and store an instant equal to now —
  // a reminder due in the past by the time it is written. Anything under half a
  // minute is not a duration somebody meant.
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
  /**
   * How far to jump when the resolved moment has already gone, or 0 where the
   * expression names no repeat.
   *
   * This is what separates "friday" from "today". A weekday recurs, so a Friday
   * afternoon "friday" means the next one; a date does not, so "2020-01-01" is
   * simply gone and says so.
   */
  repeatDays: number;
  /** The hour this word means when no clock was given. */
  defaultMinutes: number;
}

/**
 * The absolute grammar: a day word, a clock, or both.
 *
 * Tokens are consumed one at a time and anything not accounted for is kept.
 * **Leftovers are the refusal mechanism**, and that is why this reads as a loop
 * rather than a set of regexes over the whole string: a pattern that merely
 * FINDS "friday" inside "some friday-ish afternoon maybe" would accept it.
 */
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

    // ── Month-and-number, in either order — "aug 20" / "20 august" ──────────
    // Checked before the clock forms, because a number beside a month name is
    // a date and never an hour.
    const month = MONTHS.get(t);
    if (month !== undefined) {
      const n = dayNumber(tokens[i + 1]);
      // Only consumed once it resolves. "feb 31" names no day in any year, so
      // both tokens stay leftover and the whole thing is refused — rather than
      // the month being swallowed and the parse limping on.
      //
      // Annotated, not inferred: this reads `day` and is then assigned INTO
      // `day`, which is a circular inference `tsc` refuses (TS7022) rather than
      // resolving to something surprising.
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

    // ── Day words ───────────────────────────────────────────────────────────
    const named = namedDay(t, now);
    if (named) {
      // A second day word is not a day, it is a contradiction — "tomorrow
      // friday" names two different days and we refuse rather than pick.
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

    // ── Clock forms ─────────────────────────────────────────────────────────
    const clock = clockMinutes(t, tokens[i + 1]);
    if (clock !== null && minutes === null) {
      minutes = clock.minutes;
      i += clock.consumed;
      continue;
    }

    // A bare integer: held, because whether it is an hour depends on the rest.
    if (/^\d{1,2}$/.test(t)) {
      bare.push(Number(t));
      continue;
    }

    leftover.push(t);
  }

  // A single held number becomes an hour only where something marked it as one
  // — an "at", or a day word standing beside it. Alone it stays a leftover, and
  // "/remind water 9" is refused rather than silently filed at nine o'clock.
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
  // gone, which is what somebody typing "9am" at three in the afternoon means.
  const spec: DaySpec = day ?? {
    date: now.date,
    repeatDays: 1,
    defaultMinutes: DEFAULT_HOUR * 60,
  };
  const atMinutes = minutes ?? spec.defaultMinutes;

  // ── The past check runs in INSTANT space, not on the wall clock ────────────
  //
  // A local (date, minutes) pair is not a moment: on the autumn fall-back night
  // one wall clock names two instants, and on the spring-forward morning some
  // name none. Comparing wall clocks therefore accepts things that have already
  // happened — 01:45 asked for at 01:30 during the SECOND pass of a repeated
  // hour is 45 minutes in the past, and a wall-clock comparison calls it ahead.
  // Converting first and comparing the instants is exact in every zone, and
  // costs one conversion per candidate on a loop that runs at most twice.
  let date = spec.date;
  let instant = toInstant(date, atMinutes, now.zone);
  // Bounded: a weekday needs at most one jump and a clock at most one, but the
  // loop is written as a loop so the two cases share it, and a loop over a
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
  // On a spring-forward morning "02:30" names an hour that does not exist, and
  // the conversion lands on 01:30 — so echoing the request would promise a time
  // nothing will ever fire at. Reading the stored instant back means the words
  // and the row always agree, which is the entire job of the echo.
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
  // The nearest matching day from today forward — today included, because on a
  // Friday morning "friday" means this morning's Friday. The past check below
  // moves it a week where that has already gone.
  const delta = (wd - weekdayOf(now.date) + 7) % 7;
  return {
    date: addDays(now.date, delta),
    repeatDays: 7,
    defaultMinutes: DEFAULT_HOUR * 60,
  };
}

/**
 * "aug 20" — the next time that month and day come round.
 *
 * A year is never asked for, because nobody typing a month and a day means a
 * past one. The search walks forward instead of trying this year and next, so
 * "feb 29" lands on the next leap year rather than being refused for the three
 * years in four that it does not exist.
 *
 * **Null is a real answer**, and the case that needs it is "feb 31": no year
 * has one. Returning a nearby date instead would file a reminder on a day
 * nobody named — and worse, silently, because `Date.UTC(2026, 1, 31)` is
 * cheerfully the 3rd of March.
 */
function monthDay(
  month: number,
  dayOfMonth: number,
  now: WhenNow,
): DaySpec | null {
  const year = Number(now.date.slice(0, 4));
  // Eight years is comfortably past the horizon anything here will accept, and
  // more than the four a leap day ever needs.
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

/** An ISO date that names a day that exists — `2026-02-31` parses as a shape
 *  and is not a date. */
function isRealDate(iso: string): boolean {
  const m = ISO_DATE.exec(iso);
  if (!m) return false;
  return isoOf(Number(m[1]), Number(m[2]) - 1, Number(m[3])) === iso;
}

/** A day-of-month token, or null. */
function dayNumber(token: string | undefined): number | null {
  if (!token || !/^\d{1,2}$/.test(token)) return null;
  const n = Number(token);
  return n >= 1 && n <= 31 ? n : null;
}

/**
 * A clock, and how many EXTRA tokens it ate — `9 pm` is two, `21:00` is one.
 *
 * `noon` and `midnight` are here rather than among the day words because they
 * say an hour and nothing about which day, which is exactly what a clock is.
 */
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
 *  the one pair of values the arithmetic gets backwards if written naively. */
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

/** Whole days from one `YYYY-MM-DD` to another. Pure calendar arithmetic — both
 *  ends are read as UTC midnight, so no local offset can shift the count. */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / (DAY_MINUTES * 60_000));
}

/**
 * A local wall clock, as the instant it names in a zone.
 *
 * **The two-pass offset is the daylight-saving fix, not belt and braces.** The
 * offset a zone is on depends on the instant, and the instant is what we are
 * computing — so the first pass uses the offset at the naive reading to get
 * close, and the second re-asks at that answer. Across a spring-forward
 * boundary the two differ by an hour, and one pass would file an evening
 * reminder an hour out on exactly the day somebody most notices.
 *
 * A zone of `undefined` means UTC, which is what `ZoneContext` already means by
 * it — the bot said so out loud once this session.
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

/**
 * An instant, read back as the person's own local day and clock.
 *
 * The inverse of {@link toInstant}, and the other half of the same rule: a
 * `dueAt` or a `releaseAt` is stored in UTC, so every surface that PRINTS one
 * has to convert it or it shows the right moment as the wrong number for
 * everybody outside UTC. Null for a string that is not a date — a provider's
 * feed is not something to trust into `new Date` unchecked.
 */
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
