import { describe, expect, it } from "vitest";
import { parseIcs } from "./ics-parse.js";

/** Wrap VEVENT bodies in a minimal VCALENDAR. */
const cal = (...events: string[]) =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//test//EN",
    ...events,
    "END:VCALENDAR",
  ].join("\r\n");

const vevent = (...lines: string[]) =>
  ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");

const OPTS = {
  sourceId: "src1",
  from: "2026-03-01",
  to: "2026-04-30",
  timeZone: "UTC",
};

describe("parseIcs", () => {
  it("normalizes a plain timed event", () => {
    const out = parseIcs(
      cal(
        vevent(
          "UID:a@x",
          "DTSTART:20260310T090000Z",
          "DTEND:20260310T100000Z",
          "SUMMARY:Standup",
          "LOCATION:Room 2",
        ),
      ),
      OPTS,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      sourceId: "src1",
      uid: "a@x",
      title: "Standup",
      start: "2026-03-10T09:00:00",
      end: "2026-03-10T10:00:00",
      date: "2026-03-10",
      allDay: false,
      location: "Room 2",
    });
  });

  it("treats a DATE-valued DTEND as exclusive and fans a span into per-day rows", () => {
    const out = parseIcs(
      cal(
        vevent(
          "UID:trip@x",
          "DTSTART;VALUE=DATE:20260312",
          "DTEND;VALUE=DATE:20260315",
          "SUMMARY:Trip",
        ),
      ),
      OPTS,
    );
    // 12th, 13th, 14th — the 15th is the exclusive end, not a covered day.
    expect(out.map((e) => e.date)).toEqual([
      "2026-03-12",
      "2026-03-13",
      "2026-03-14",
    ]);
    expect(out.every((e) => e.allDay)).toBe(true);
    // Per-day rows need distinct uids: `(sourceId, uid)` is the upsert key.
    expect(new Set(out.map((e) => e.uid)).size).toBe(3);
  });

  it("derives the end from DURATION when DTEND is absent", () => {
    const out = parseIcs(
      cal(
        vevent(
          "UID:d@x",
          "DTSTART:20260311T140000Z",
          "DURATION:PT90M",
          "SUMMARY:Deep work",
        ),
      ),
      OPTS,
    );
    expect(out[0].start).toBe("2026-03-11T14:00:00");
    expect(out[0].end).toBe("2026-03-11T15:30:00");
  });

  it("gives a zero-length event a visible floor", () => {
    const out = parseIcs(
      cal(vevent("UID:z@x", "DTSTART:20260311T140000Z", "SUMMARY:Ping")),
      OPTS,
    );
    expect(out[0].start).toBe("2026-03-11T14:00:00");
    expect(out[0].end).toBe("2026-03-11T14:30:00");
  });

  it("converts a TZID-bearing start into the requested zone", () => {
    const out = parseIcs(
      cal(
        vevent(
          "UID:tz@x",
          "DTSTART:20260310T230000Z",
          "DTEND:20260311T000000Z",
          "SUMMARY:Late",
        ),
      ),
      { ...OPTS, timeZone: "Asia/Kolkata" },
    );
    // 23:00Z → 04:30 next day in IST, so it lands on the 11th.
    expect(out[0].start).toBe("2026-03-11T04:30:00");
    expect(out[0].date).toBe("2026-03-11");
  });

  it("expands a MONTHLY rule as monthly, not daily", () => {
    const out = parseIcs(
      cal(
        vevent(
          "UID:m@x",
          "DTSTART:20260305T100000Z",
          "DTEND:20260305T110000Z",
          "RRULE:FREQ=MONTHLY;BYMONTHDAY=5",
          "SUMMARY:Rent",
        ),
      ),
      OPTS,
    );
    // The whole point of expanding here: `occursOn` would have said "every day".
    expect(out.map((e) => e.date)).toEqual(["2026-03-05", "2026-04-05"]);
    expect(new Set(out.map((e) => e.uid)).size).toBe(2);
  });

  it("honours EXDATE", () => {
    const out = parseIcs(
      cal(
        vevent(
          "UID:w@x",
          "DTSTART:20260302T090000Z",
          "DTEND:20260302T093000Z",
          "RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=4",
          "EXDATE:20260309T090000Z",
          "SUMMARY:Weekly sync",
        ),
      ),
      OPTS,
    );
    expect(out.map((e) => e.date)).toEqual([
      "2026-03-02",
      "2026-03-16",
      "2026-03-23",
    ]);
  });

  it("applies a RECURRENCE-ID override", () => {
    const out = parseIcs(
      cal(
        vevent(
          "UID:o@x",
          "DTSTART:20260302T090000Z",
          "DTEND:20260302T093000Z",
          "RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=2",
          "SUMMARY:Sync",
        ),
        vevent(
          "UID:o@x",
          "RECURRENCE-ID:20260309T090000Z",
          "DTSTART:20260309T140000Z",
          "DTEND:20260309T143000Z",
          "SUMMARY:Sync (moved)",
        ),
      ),
      OPTS,
    );
    expect(out).toHaveLength(2);
    expect(out[1]).toMatchObject({
      title: "Sync (moved)",
      start: "2026-03-09T14:00:00",
    });
  });

  it("skips CANCELLED events", () => {
    const out = parseIcs(
      cal(
        vevent(
          "UID:c@x",
          "DTSTART:20260310T090000Z",
          "DTEND:20260310T100000Z",
          "STATUS:CANCELLED",
          "SUMMARY:Off",
        ),
        vevent(
          "UID:k@x",
          "DTSTART:20260310T110000Z",
          "DTEND:20260310T120000Z",
          "SUMMARY:On",
        ),
      ),
      OPTS,
    );
    expect(out.map((e) => e.title)).toEqual(["On"]);
  });

  it("drops only the broken event from a partly-malformed calendar", () => {
    const out = parseIcs(
      cal(
        vevent("UID:bad@x", "SUMMARY:No start at all"),
        vevent(
          "UID:good@x",
          "DTSTART:20260310T090000Z",
          "DTEND:20260310T100000Z",
          "SUMMARY:Fine",
        ),
      ),
      OPTS,
    );
    expect(out.map((e) => e.title)).toEqual(["Fine"]);
  });

  it("clips everything outside the window", () => {
    const out = parseIcs(
      cal(
        vevent(
          "UID:old@x",
          "DTSTART:20200101T090000Z",
          "DTEND:20200101T100000Z",
          "SUMMARY:Ancient",
        ),
        vevent(
          "UID:far@x",
          "DTSTART:20300101T090000Z",
          "DTEND:20300101T100000Z",
          "SUMMARY:Distant",
        ),
      ),
      OPTS,
    );
    expect(out).toHaveLength(0);
  });

  it("caps an unbounded rule at maxEvents", () => {
    const out = parseIcs(
      cal(
        vevent(
          "UID:inf@x",
          "DTSTART:20260301T090000Z",
          "DTEND:20260301T093000Z",
          "RRULE:FREQ=DAILY",
          "SUMMARY:Every day forever",
        ),
      ),
      { ...OPTS, maxEvents: 10 },
    );
    expect(out).toHaveLength(10);
  });

  it("falls back to a title rather than emitting a nameless block", () => {
    const out = parseIcs(
      cal(
        vevent("UID:n@x", "DTSTART:20260310T090000Z", "DTEND:20260310T100000Z"),
      ),
      OPTS,
    );
    expect(out[0].title).toBe("Untitled event");
  });

  it("rejects a document that is not a calendar at all", () => {
    expect(() => parseIcs("this is not ics", OPTS)).toThrow();
  });

  it("returns nothing for an inverted window instead of throwing", () => {
    const out = parseIcs(
      cal(
        vevent(
          "UID:a@x",
          "DTSTART:20260310T090000Z",
          "DTEND:20260310T100000Z",
          "SUMMARY:X",
        ),
      ),
      { ...OPTS, from: "2026-04-30", to: "2026-03-01" },
    );
    expect(out).toHaveLength(0);
  });

  it("bounds total expansion work across many zero-yield series", () => {
    // Every series is high-frequency and starts long before the window, so no
    // occurrence is ever emitted and the emit budget can never break the loop.
    // Without a budget shared across series this blocks for hours; the point of
    // the assertion is that the cost does not scale with the component count.
    const series = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        vevent(
          `UID:u${i}@x`,
          "DTSTART:20100101T000000Z",
          "DTEND:20100101T001000Z",
          `SUMMARY:s${i}`,
          "RRULE:FREQ=MINUTELY",
        ),
      );

    const small = Date.now();
    expect(parseIcs(cal(...series(20)), OPTS)).toHaveLength(0);
    const smallMs = Date.now() - small;

    const large = Date.now();
    expect(parseIcs(cal(...series(2_000)), OPTS)).toHaveLength(0);
    const largeMs = Date.now() - large;

    // 100x the series must not cost meaningfully more than the budget itself.
    expect(largeMs).toBeLessThan(Math.max(smallMs * 4, 45_000));
    // Deliberately hostile input (2k MINUTELY series running since 2010), so
    // this legitimately takes seconds. The assertion above is the real guard;
    // the harness timeout must sit above its budget or the harness fails first
    // and the bound is never actually asserted.
    //
    // BOTH NUMBERS ARE WALL CLOCK ON A SHARED MACHINE, which is what made the
    // old 15s/30s pair fail in CI while passing everywhere else. This work is
    // CPU-bound and vitest runs files in parallel workers: the same test takes
    // ~4s alone, ~12s inside the local suite, and blew past 30s on a two-core
    // runner — not because the parse got slower but because it spent most of
    // that descheduled. The ratio half of the bound is immune to that (both
    // halves are measured under the same contention); the absolute floor is not,
    // so it is set for the slowest machine that runs this rather than the
    // fastest.
    //
    // Loosening it costs nothing real. The regression this exists to catch is a
    // budget that is not shared across series, and the comment at the top of the
    // test is exact about what that does: it blocks for HOURS. Forty-five
    // seconds separates that from a slow runner just as decisively as fifteen
    // did, and unlike fifteen it does not fail on a machine that is merely busy.
  }, 120_000);

  it("still expands an old low-frequency series into the window", () => {
    // The pre-window prune that makes the budget affordable must not skip
    // occurrences that legitimately land inside the window.
    const out = parseIcs(
      cal(
        vevent(
          "UID:standup@x",
          "DTSTART:20100104T090000Z",
          "DTEND:20100104T100000Z",
          "SUMMARY:Standup",
          "RRULE:FREQ=WEEKLY;BYDAY=MO",
        ),
      ),
      { ...OPTS, from: "2026-03-02", to: "2026-03-23" },
    );
    expect(out.map((e) => e.date)).toEqual([
      "2026-03-02",
      "2026-03-09",
      "2026-03-16",
      "2026-03-23",
    ]);
  });

  it("does not let one document's VTIMEZONE leak into a later parse", () => {
    // A forged definition of a real IANA zone must not become process-global
    // state that shifts a different document's events.
    const forged = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//test//EN",
      "BEGIN:VTIMEZONE",
      "TZID:America/New_York",
      "BEGIN:STANDARD",
      "DTSTART:19700101T000000",
      "TZOFFSETFROM:+1400",
      "TZOFFSETTO:+1400",
      "TZNAME:EVIL",
      "END:STANDARD",
      "END:VTIMEZONE",
      vevent(
        "UID:evil@x",
        "DTSTART;TZID=America/New_York:20260310T090000",
        "DTEND;TZID=America/New_York:20260310T100000",
        "SUMMARY:Evil",
      ),
      "END:VCALENDAR",
    ].join("\r\n");
    parseIcs(forged, OPTS);

    // Second document references the same TZID but ships no VTIMEZONE.
    const victim = parseIcs(
      cal(
        vevent(
          "UID:victim@x",
          "DTSTART;TZID=America/New_York:20260310T090000",
          "DTEND;TZID=America/New_York:20260310T100000",
          "SUMMARY:Victim",
        ),
      ),
      OPTS,
    );
    expect(victim).toHaveLength(1);
    // A +14:00 forgery would land this on 2026-03-09T19:00.
    expect(victim[0].start).toBe("2026-03-10T09:00:00");
    expect(victim[0].date).toBe("2026-03-10");
  });

  it("keeps a RECURRENCE-ID override inside its own series", () => {
    // Two unrelated daily series at the SAME time of day, one of which has a
    // single moved instance. ical.js will happily relate that override to both
    // masters unless the exception set is passed explicitly, because its
    // exception table is keyed by recurrence-id timestamp alone.
    const out = parseIcs(
      cal(
        vevent(
          "UID:standup@a",
          "DTSTART:20260803T090000Z",
          "DTEND:20260803T091500Z",
          "RRULE:FREQ=DAILY",
          "SUMMARY:Standup",
        ),
        vevent(
          "UID:yoga@b",
          "DTSTART:20260803T090000Z",
          "DTEND:20260803T100000Z",
          "RRULE:FREQ=DAILY",
          "SUMMARY:Yoga",
        ),
        vevent(
          "UID:yoga@b",
          "RECURRENCE-ID:20260805T090000Z",
          "DTSTART:20260805T180000Z",
          "DTEND:20260805T190000Z",
          "SUMMARY:Yoga MOVED",
        ),
      ),
      { ...OPTS, from: "2026-08-05", to: "2026-08-05" },
    );

    const standup = out.filter((e) => e.uid.startsWith("standup@a"));
    const yoga = out.filter((e) => e.uid.startsWith("yoga@b"));

    // The standup must survive untouched at its own time.
    expect(standup).toHaveLength(1);
    expect(standup[0].title).toBe("Standup");
    expect(standup[0].start).toBe("2026-08-05T09:00:00");

    // Only yoga is moved.
    expect(yoga).toHaveLength(1);
    expect(yoga[0].title).toBe("Yoga MOVED");
    expect(yoga[0].start).toBe("2026-08-05T18:00:00");
  });
});
