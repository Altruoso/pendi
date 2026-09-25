// The `<when>` grammar, case by case — longer than the parser it tests, on
// purpose: a misparse is a message that never arrives, so the interesting
// assertions are as much about what it REFUSES as about what it accepts.
//
// Every case is deterministic, `parseWhen` taking the person's own "now" as a
// value rather than reading a clock — which is what lets "friday at 3pm on a
// Friday" be a test rather than something observable only on a Friday.

import { describe, expect, it, vi } from "vitest";
import { nowMinutes, today } from "../time";
import {
  clockOf,
  localOf,
  nowFrom,
  parseWhen,
  toInstant,
  type WhenNow,
} from "./when";

/** Tuesday 11 August 2026, 10:00, in Kolkata — the fixture context's own
 *  moment, so these cases and the command tests share one frame. */
const NOW: WhenNow = {
  date: "2026-08-11",
  minutes: 10 * 60,
  epochMs: Date.parse("2026-08-11T04:30:00.000Z"),
  zone: "Asia/Kolkata",
};

function at(input: string, now: WhenNow = NOW): string {
  const r = parseWhen(input, now);
  return r.ok ? `${r.date} ${clockOf(r.minutes)}` : `refused:${r.reason}`;
}

describe("relative durations", () => {
  it("reads the forms people actually type", () => {
    for (const form of [
      "in 20 minutes",
      "in 20 mins",
      "in 20m",
      "20m",
      "20 min",
    ]) {
      expect(at(form), form).toBe("2026-08-11 10:20");
    }
  });

  it("adds up a compound duration", () => {
    expect(at("in 1h30m")).toBe("2026-08-11 11:30");
    expect(at("in 2 hours 30 minutes")).toBe("2026-08-11 12:30");
  });

  it("reads 'and' as a connector, not as a day", () => {
    // With one amount branch, `an?` takes the "an" of "and" and the unit
    // alternation takes the trailing "d" as `days` — 1530 minutes, a full day
    // late, invisible to the gap check because "and" parsed as an ATOM.
    expect(at("in 1 hour and 30 minutes")).toBe("2026-08-11 11:30");
    expect(at("in 2 days and 3 hours")).toBe("2026-08-13 13:00");
    expect(at("in 1 hour & 30 minutes")).toBe("2026-08-11 11:30");
  });

  it("refuses a connector with nothing in front of it", () => {
    // Allowed only BETWEEN atoms. Otherwise a fragment invents a duration.
    expect(at("and 5 minutes")).toBe("refused:unclear");
  });

  it("still refuses a bare 'and' and words that merely start like units", () => {
    expect(at("and")).toBe("refused:unclear");
    // `d` must not be read out of the front of a longer word.
    expect(at("in 5 dogs")).toBe("refused:unclear");
    expect(at("in 3 mondays")).toBe("refused:unclear");
  });

  it("makes every unit spelling worth exactly what it says", () => {
    // **Hardcoded on purpose.** Enumerating `DURATION_UNITS` would read
    // whatever multiplier the source holds and agree with it; an independent
    // oracle is the only thing that catches a unit quietly becoming worth eight
    // days instead of seven.
    const UNITS: [string, number][] = [
      ["m", 1],
      ["min", 1],
      ["mins", 1],
      ["minute", 1],
      ["minutes", 1],
      ["h", 60],
      ["hr", 60],
      ["hrs", 60],
      ["hour", 60],
      ["hours", 60],
      ["d", 1440],
      ["day", 1440],
      ["days", 1440],
      ["w", 10080],
      ["wk", 10080],
      ["wks", 10080],
      ["week", 10080],
      ["weeks", 10080],
    ];
    for (const [spelling, perUnit] of UNITS) {
      const r = parseWhen(`in 3 ${spelling}`, NOW);
      expect(r.ok, `"in 3 ${spelling}" was refused`).toBe(true);
      if (!r.ok) continue;
      expect(
        Date.parse(r.instant) - NOW.epochMs,
        `"in 3 ${spelling}" is not 3 × ${perUnit} minutes`,
      ).toBe(3 * perUnit * 60_000);
    }
  });

  it("refuses a duration that rounds away to nothing", () => {
    // Checked AFTER rounding: testing the raw value lets this through to store
    // an instant equal to now — due in the past by the time it is written.
    expect(at("in 0.4 minutes")).toBe("refused:unclear");
    expect(at("in 0 minutes")).toBe("refused:unclear");
    expect(at("in 0.6 minutes")).toBe("2026-08-11 10:01");
  });

  it("reads 'a'/'an' as one", () => {
    expect(at("in an hour")).toBe("2026-08-11 11:00");
    expect(at("in a week")).toBe("2026-08-18 10:00");
  });

  it("takes a decimal, which is why the ambiguous-date check runs later", () => {
    // "1.5" looks exactly like the numeric dates the grammar refuses. Durations
    // are tried FIRST precisely so this reads as ninety minutes rather than
    // tripping the slash-or-dot rule.
    expect(at("in 1.5 hours")).toBe("2026-08-11 11:30");
  });

  it("crosses midnight into the next local day", () => {
    expect(at("in 16 hours")).toBe("2026-08-12 02:00");
  });

  it("refuses a number with no unit", () => {
    expect(at("in 20")).toBe("refused:unclear");
    expect(at("9")).toBe("refused:unclear");
  });

  it("refuses a duration with words hanging off it", () => {
    // The gap check: without it this parses as three days and silently drops
    // the half of the sentence that made it mean something else.
    expect(at("in 3 days after the thing")).toBe("refused:unclear");
  });

  it("refuses further out than it will hold", () => {
    expect(at("in 9999 weeks")).toBe("refused:too-far");
  });
});

describe("named days", () => {
  it("defaults a day-only expression to the morning", () => {
    expect(at("tomorrow")).toBe("2026-08-12 09:00");
  });

  it("gives tonight its own hour", () => {
    expect(at("tonight")).toBe("2026-08-11 20:00");
  });

  it("takes the coming weekday", () => {
    expect(at("friday")).toBe("2026-08-14 09:00");
    expect(at("fri")).toBe("2026-08-14 09:00");
  });

  it("rolls a weekday forward a week once its hour has gone", () => {
    expect(at("tuesday")).toBe("2026-08-18 09:00");
  });

  it("treats 'next friday' as the next friday there is", () => {
    // Genuinely ambiguous in English, and the two readings are a week apart.
    // The reading that cannot be late is the one taken — see when.ts.
    expect(at("next friday")).toBe(at("friday"));
  });

  it("refuses a specific day that has already gone", () => {
    expect(at("today 08:00")).toBe("refused:past");
  });

  it("refuses two different days at once", () => {
    expect(at("tomorrow friday")).toBe("refused:unclear");
  });
});

describe("clocks", () => {
  it("reads 12-hour and 24-hour alike", () => {
    expect(at("tomorrow 9am")).toBe("2026-08-12 09:00");
    expect(at("tomorrow 9 am")).toBe("2026-08-12 09:00");
    expect(at("tomorrow 9:30am")).toBe("2026-08-12 09:30");
    expect(at("tomorrow 21:00")).toBe("2026-08-12 21:00");
    expect(at("tomorrow 9pm")).toBe("2026-08-12 21:00");
  });

  it("gets midnight and noon the right way round", () => {
    // The one pair of values a naive 12-hour conversion inverts.
    expect(at("tomorrow 12am")).toBe("2026-08-12 00:00");
    expect(at("tomorrow 12pm")).toBe("2026-08-12 12:00");
    expect(at("tomorrow noon")).toBe("2026-08-12 12:00");
    expect(at("tomorrow midnight")).toBe("2026-08-12 00:00");
  });

  it("rolls a bare clock to tomorrow once today's has gone", () => {
    // 09:00 is behind 10:00, so "9am" means tomorrow — which is what somebody
    // typing it in the afternoon means.
    expect(at("9am")).toBe("2026-08-12 09:00");
    expect(at("18:00")).toBe("2026-08-11 18:00");
  });

  it("takes a bare hour only where something marks it as one", () => {
    expect(at("at 15")).toBe("2026-08-11 15:00");
    expect(at("tomorrow 15")).toBe("2026-08-12 15:00");
    expect(at("15")).toBe("refused:unclear");
  });

  it("refuses a clock that is not one", () => {
    expect(at("tomorrow 25:00")).toBe("refused:unclear");
    expect(at("tomorrow 13pm")).toBe("refused:unclear");
  });

  it("combines a day and a clock in either arrangement", () => {
    expect(at("friday at 18:30")).toBe("2026-08-14 18:30");
    expect(at("friday 6:30pm")).toBe("2026-08-14 18:30");
  });
});

describe("dates", () => {
  it("reads an ISO date, with or without a clock", () => {
    expect(at("2026-08-20")).toBe("2026-08-20 09:00");
    expect(at("2026-08-20 18:30")).toBe("2026-08-20 18:30");
  });

  it("reads a month and a day in either order", () => {
    expect(at("aug 20")).toBe("2026-08-20 09:00");
    expect(at("20 aug")).toBe("2026-08-20 09:00");
    expect(at("20 august 18:30")).toBe("2026-08-20 18:30");
  });

  it("rolls a month/day that has gone into next year", () => {
    expect(at("jan 5")).toBe("2027-01-05 09:00");
  });

  it("walks forward to the next year that really has that day", () => {
    // 2026 and 2027 have no 29th of February; 2028 does. Trying only this year
    // and next would refuse a day that exists.
    expect(at("feb 29")).toBe("2028-02-29 09:00");
  });

  it("refuses a date that does not exist", () => {
    // The trap `Date.UTC` sets: month 1, day 31 is cheerfully the 3rd of March.
    // Refusing is the only honest answer — a reminder filed on a day nobody
    // named is worse than one that was not accepted.
    expect(at("2026-02-31")).toBe("refused:unclear");
    expect(at("feb 31")).toBe("refused:unclear");
  });

  it("refuses an ISO date already behind us", () => {
    expect(at("2020-01-01")).toBe("refused:past");
  });

  it("refuses a slash-or-dot date rather than guessing its month", () => {
    expect(at("8/20")).toBe("refused:ambiguous-date");
    expect(at("20.8.2026")).toBe("refused:ambiguous-date");
    expect(at("08-20-2026")).toBe("refused:unclear");
  });
});

describe("refusals", () => {
  it("refuses vague words without needing a list of them", () => {
    // These fall out as leftover tokens, which is the useful direction: a new
    // vague phrase is refused without this file being taught about it.
    for (const vague of [
      "later",
      "soon",
      "sometime",
      "next week",
      "whenever",
    ]) {
      expect(at(vague), vague).toBe("refused:unclear");
    }
  });

  it("refuses nothing at all", () => {
    expect(at("")).toBe("refused:unclear");
    expect(at("   ")).toBe("refused:unclear");
  });

  it("refuses rather than finding a day inside a sentence", () => {
    // A regex that merely LOOKS for "friday" would accept this. The parser
    // accounts for every token or refuses, which is what makes the difference.
    expect(at("some friday-ish afternoon maybe")).toBe("refused:unclear");
  });
});

describe("the person's zone, not the host's", () => {
  it("resolves a local wall clock into the right instant", () => {
    const r = parseWhen("tomorrow 9am", NOW);
    expect(r.ok && r.instant).toBe("2026-08-12T03:30:00.000Z");
  });

  it("means UTC when the zone is a guess", () => {
    const utcNow: WhenNow = { ...NOW, zone: undefined };
    const r = parseWhen("tomorrow 9am", utcNow);
    expect(r.ok && r.instant).toBe("2026-08-12T09:00:00.000Z");
  });

  it("survives a daylight-saving change", () => {
    // 03:00 on the US spring-forward day. A single-pass offset lookup reads the
    // zone at the NAIVE instant, which is still on the old offset, and files
    // this an hour late at 08:00Z. The second pass re-asks at the answer.
    expect(toInstant("2026-03-08", 3 * 60, "America/New_York")).toBe(
      "2026-03-08T07:00:00.000Z",
    );
    // And the round trip holds: reading it back gives the wall clock we asked
    // for, which is the property the two passes exist to preserve.
    expect(localOf("2026-03-08T07:00:00.000Z", "America/New_York")).toEqual({
      date: "2026-03-08",
      minutes: 3 * 60,
    });
  });

  it("round-trips every hour of a day through a half-hour zone", () => {
    // Kolkata is UTC+5:30, which is where an implementation that only handles
    // whole-hour offsets quietly stops being right.
    for (let m = 0; m < 24 * 60; m += 30) {
      const iso = toInstant("2026-08-12", m, "Asia/Kolkata");
      expect(localOf(iso, "Asia/Kolkata"), `minute ${m}`).toEqual({
        date: "2026-08-12",
        minutes: m,
      });
    }
  });

  it("refuses a wall clock that has already gone in a repeated hour", () => {
    // 01:30 EST on the autumn fall-back night, during the SECOND pass of the
    // repeated hour. "at 1:45" names a wall clock that is 45 minutes BEHIND —
    // the first 01:45 has already happened — and a wall-clock comparison calls
    // it ahead. Comparing instants is what closes it.
    const inTheRepeat = {
      date: "2027-11-07",
      minutes: 90,
      epochMs: Date.parse("2027-11-07T06:30:00.000Z"),
      zone: "America/New_York",
    };
    const r = parseWhen("at 1:45", inTheRepeat);
    expect(r.ok && Date.parse(r.instant) > inTheRepeat.epochMs).toBe(true);
  });

  it("echoes the moment it stored, even where the clock asked for never happens", () => {
    // 02:30 on the spring-forward morning is an hour that does not exist. The
    // conversion lands on 01:30, so echoing the REQUEST would promise a time
    // nothing fires at. The echo is read back off the instant instead.
    const beforeTheJump = {
      date: "2027-03-14",
      minutes: 0,
      epochMs: Date.parse("2027-03-14T05:00:00.000Z"),
      zone: "America/New_York",
    };
    const r = parseWhen("at 2:30", beforeTheJump);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(localOf(r.instant, "America/New_York")).toEqual({
      date: r.date,
      minutes: r.minutes,
    });
  });

  it("counts a duration in real time, not in wall-clock arithmetic", () => {
    // Twenty minutes is twenty minutes whatever the local clock does in
    // between, so the instant is derived first and the local reading from it.
    const r = parseWhen("in 20 minutes", NOW);
    expect(r.ok && Date.parse(r.instant) - NOW.epochMs).toBe(20 * 60_000);
  });
});

describe("the two invariants every accepted parse must hold", () => {
  // **What these invariants DO and DO NOT catch, measured rather than assumed.**
  // They are a structural backstop over a grid no hand-written case covers; the
  // hand-written cases above are the guards, and neither replaces the other.
  //
  // - **On the DURATION path both are tautologies.** `fromDuration` sets
  //   `date`/`minutes` to `today(zone, at)` / `nowMinutes(zone, at)`, which is
  //   what `localOf(instant, zone)` recomputes — so invariant 2 compares a
  //   value against itself, and the instant being `epochMs` plus a positive
  //   whole number means invariant 1 cannot fail. **No duration MAGNITUDE bug
  //   is catchable here**, which is why "every unit spelling is worth what it
  //   says" hardcodes its own table.
  // - **On the ABSOLUTE path they are real, but only against inputs that can
  //   provoke them**: invariant 1 needs a clock inside a DST discontinuity, and
  //   invariant 2 needs the request and the resolved instant to disagree. That
  //   is why `at 1:45` and `at 2:30` are in the corpus.
  const INPUTS = [
    "in 20 minutes",
    "in 1 hour and 30 minutes",
    "in 1h30m",
    "in an hour",
    "in 3 days",
    "in 2 weeks",
    "tomorrow",
    "tonight",
    "tomorrow 9am",
    "friday",
    "friday at 18:30",
    "monday noon",
    "9am",
    "18:00",
    "at 15",
    "midnight",
    "2027-03-14",
    "aug 20",
    "20 august 18:30",
    // The two that give the invariants something to bite on. Both name a clock
    // that lands inside a US DST discontinuity on the moments below — 01:45 is
    // in the repeated hour, 02:30 in the hour that does not exist — so on those
    // rows the assertions stop being restatements of the implementation.
    "at 1:45",
    "at 2:30",
  ];
  const ZONES = [
    undefined,
    "UTC",
    "Asia/Kolkata",
    "America/New_York",
    "Europe/London",
    "Australia/Sydney",
    "Pacific/Chatham",
  ];
  const MOMENTS = [
    "2026-08-11T04:30:00.000Z",
    "2027-03-14T05:00:00.000Z",
    "2027-03-14T07:30:00.000Z",
    "2027-11-07T05:30:00.000Z",
    "2027-11-07T06:30:00.000Z",
  ];

  /** Every (zone, moment, input) triple, with the local frame that really
   *  describes that instant — a fixture whose frame disagrees with its own
   *  clock would be testing something that cannot happen. */
  function* frames() {
    for (const zone of ZONES) {
      for (const iso of MOMENTS) {
        const frame = localOf(iso, zone);
        if (!frame) continue;
        const now: WhenNow = {
          date: frame.date,
          minutes: frame.minutes,
          epochMs: Date.parse(iso),
          ...(zone ? { zone } : {}),
        };
        for (const input of INPUTS) yield { zone, iso, input, now };
      }
    }
  }

  /** How many of those triples must parse for the assertions to mean anything.
   *  Both loops below are `continue`-on-refusal, so a grammar that refused
   *  everything would pass them silently — which is exactly the vacuous green
   *  the DOOR_CASES guard was rewritten to stop. */
  const MIN_ACCEPTED = ZONES.length * MOMENTS.length * INPUTS.length * 0.8;
  /** Both sweeps below run every triple; beside other suites on a shared CI
   *  runner that has passed 5s. */
  const SWEEP = { timeout: 30_000 };

  it("never resolves to an instant that has already passed", SWEEP, () => {
    let accepted = 0;
    for (const { zone, iso, input, now } of frames()) {
      const r = parseWhen(input, now);
      if (!r.ok) continue;
      accepted++;
      expect(
        Date.parse(r.instant),
        `${input} @ ${iso} ${zone ?? "UTC"} resolved into the past`,
      ).toBeGreaterThan(now.epochMs);
    }
    expect(accepted).toBeGreaterThan(MIN_ACCEPTED);
  });

  it(
    "always echoes exactly what the stored instant reads back as",
    SWEEP,
    () => {
      let accepted = 0;
      for (const { zone, iso, input, now } of frames()) {
        const r = parseWhen(input, now);
        if (!r.ok) continue;
        accepted++;
        expect(
          localOf(r.instant, zone),
          `${input} @ ${iso} ${zone ?? "UTC"} echoes a moment it did not store`,
        ).toEqual({ date: r.date, minutes: r.minutes });
      }
      expect(accepted).toBeGreaterThan(MIN_ACCEPTED);
    },
  );
});

describe("nowFrom", () => {
  it("reads the person's frame off their ZoneContext", () => {
    const now = nowFrom({
      timezone: "Asia/Kolkata",
      today: () => "2026-08-11",
      nowMin: () => 600,
      nowMs: () => Date.parse("2026-08-11T04:30:00.000Z"),
    });
    expect(now).toEqual({
      date: "2026-08-11",
      minutes: 600,
      epochMs: Date.parse("2026-08-11T04:30:00.000Z"),
      zone: "Asia/Kolkata",
    });
  });

  it("stays in one frame when the zone is a guess", () => {
    // `nowMin()` is undefined exactly when `today()` has already fallen back to
    // UTC, so the minutes have to fall back with it or the pair describes two
    // different moments.
    const now = nowFrom({
      timezone: undefined,
      today: () => "2026-08-11",
      nowMin: () => undefined,
      nowMs: () => Date.parse("2026-08-11T04:30:00.000Z"),
    });
    expect(now.zone).toBeUndefined();
    expect(now.minutes).toBe(4 * 60 + 30);
  });

  // The system clock here is deliberately nowhere near the zone's: if `nowFrom`
  // ever reads a host clock, `epochMs` lands on 2031 and this fails.
  it("takes the instant from the zone, not the host", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2031-03-04T22:15:00.000Z"));
      const now = nowFrom({
        timezone: "Asia/Kolkata",
        today: () => "2026-08-11",
        nowMin: () => 600,
        nowMs: () => Date.parse("2026-08-11T04:30:00.000Z"),
      });
      expect(now.epochMs).toBe(Date.parse("2026-08-11T04:30:00.000Z"));
    } finally {
      vi.useRealTimers();
    }
  });

  // Stronger than pinning a number: whatever instant the zone names, the day
  // and the minutes it reports must be THAT instant read in THAT zone. A
  // `nowFrom` sourcing any field from somewhere else breaks one of these three
  // equalities, in whichever zone and at whatever hour it happens to break.
  it("returns three readings of one instant, in any zone", () => {
    const cases: Array<{ zone?: string; iso: string }> = [
      { zone: "Asia/Kolkata", iso: "2026-08-11T04:30:00.000Z" },
      { zone: "America/New_York", iso: "2026-11-01T05:30:00.000Z" },
      { zone: "Australia/Sydney", iso: "2026-01-01T13:05:00.000Z" },
      { zone: "Pacific/Chatham", iso: "2026-06-30T11:44:33.123Z" },
      { zone: undefined, iso: "2026-12-31T23:59:59.999Z" },
    ];
    for (const { zone, iso } of cases) {
      const ms = Date.parse(iso);
      const at = new Date(ms);
      const now = nowFrom({
        ...(zone ? { timezone: zone } : {}),
        today: () => today(zone, at),
        nowMin: () => nowMinutes(zone, at),
        nowMs: () => ms,
      });
      expect(now.epochMs, `${iso} in ${zone ?? "UTC"}`).toBe(ms);
      expect(now.date, `${iso} in ${zone ?? "UTC"}`).toBe(today(zone, at));
      expect(now.minutes, `${iso} in ${zone ?? "UTC"}`).toBe(
        nowMinutes(zone ?? "UTC", at),
      );
      // And the three agree with each other, not merely with their source:
      // re-deriving the pair from the instant this triple reports has to give
      // the pair this triple reports.
      expect(localOf(new Date(now.epochMs).toISOString(), now.zone)).toEqual({
        date: now.date,
        minutes: now.minutes,
      });
    }
  });
});

describe("clockOf", () => {
  it("pads to the HH:MM a ClockTime wants", () => {
    expect(clockOf(0)).toBe("00:00");
    expect(clockOf(9 * 60 + 5)).toBe("09:05");
    expect(clockOf(23 * 60 + 59)).toBe("23:59");
  });
});
