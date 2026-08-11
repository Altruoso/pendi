// The `<when>` grammar, case by case.
//
// This file is longer than the parser it tests, on purpose. `/remind` is the
// one command in the package where being confidently wrong costs more than
// refusing — a misparse is a message that never arrives — so the interesting
// assertions are as much about what it REFUSES as about what it accepts.
//
// Every case is deterministic: `parseWhen` takes the person's own "now" as a
// value rather than reading a clock, which is what lets "friday at 3pm on a
// Friday" be a test rather than something you can only observe on a Friday.

import { describe, expect, it } from "vitest";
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

/** The local (date, minutes) a `when` resolved to, or the refusal. */
function at(input: string, now: WhenNow = NOW): string {
  const r = parseWhen(input, now);
  return r.ok ? `${r.date} ${clockOf(r.minutes)}` : `refused:${r.reason}`;
}

describe("relative durations", () => {
  it("reads the forms people actually type", () => {
    // Every one of these is 20 minutes past 10:00 local.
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
    // Nine minutes, nine o'clock, or the ninth? Nothing here says.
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
    // Tuesday the 11th → Friday is the 14th.
    expect(at("friday")).toBe("2026-08-14 09:00");
    expect(at("fri")).toBe("2026-08-14 09:00");
  });

  it("rolls a weekday forward a week once its hour has gone", () => {
    // Asked on Tuesday at 10:00 for "tuesday", whose 09:00 is behind us.
    expect(at("tuesday")).toBe("2026-08-18 09:00");
  });

  it("treats 'next friday' as the next friday there is", () => {
    // Genuinely ambiguous in English, and the two readings are a week apart.
    // The reading that cannot be late is the one taken — see when.ts.
    expect(at("next friday")).toBe(at("friday"));
  });

  it("refuses a specific day that has already gone", () => {
    // "today" names no repeat, so there is nowhere to roll it to.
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
    // 18:00 has not.
    expect(at("18:00")).toBe("2026-08-11 18:00");
  });

  it("takes a bare hour only where something marks it as one", () => {
    // Marked by "at", or standing beside a day.
    expect(at("at 15")).toBe("2026-08-11 15:00");
    expect(at("tomorrow 15")).toBe("2026-08-12 15:00");
    // Alone it is a number, and a number is not a time.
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
    // Nobody typing a month and a day means a past one.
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
    // The two readings are months apart, so there is no safe guess.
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

  it("counts a duration in real time, not in wall-clock arithmetic", () => {
    // Twenty minutes is twenty minutes whatever the local clock does in
    // between, so the instant is derived first and the local reading from it.
    const r = parseWhen("in 20 minutes", NOW);
    expect(r.ok && Date.parse(r.instant) - NOW.epochMs).toBe(20 * 60_000);
  });
});

describe("nowFrom", () => {
  it("reads the person's frame off their ZoneContext", () => {
    const now = nowFrom(
      {
        timezone: "Asia/Kolkata",
        today: () => "2026-08-11",
        nowMin: () => 600,
      },
      new Date("2026-08-11T04:30:00.000Z"),
    );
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
    const now = nowFrom(
      {
        timezone: undefined,
        today: () => "2026-08-11",
        nowMin: () => undefined,
      },
      new Date("2026-08-11T04:30:00.000Z"),
    );
    expect(now.zone).toBeUndefined();
    expect(now.minutes).toBe(4 * 60 + 30);
  });
});

describe("clockOf", () => {
  it("pads to the HH:MM a ClockTime wants", () => {
    expect(clockOf(0)).toBe("00:00");
    expect(clockOf(9 * 60 + 5)).toBe("09:05");
    expect(clockOf(23 * 60 + 59)).toBe("23:59");
  });
});
